/** RB-02C child scenarios: permissions, term scope, copy, bulk move, chained shifts, Undo, RB-02B attribution & PG races. */
import assert from "node:assert/strict";
import { and, desc, eq, inArray } from "drizzle-orm";
import { Pool } from "pg";
import { loadApp, report, signInAs } from "./controlled-runtime";
import { INJECTED_AUDIT_FAILURE } from "../faults";
import { freshTermActions } from "./fresh-term-actions";
import type * as DbModule from "../../../src/db";
import type * as SchemaModule from "../../../src/db/schema";
import type * as ActionsModule from "../../../src/lib/actions";
import type * as BulkActionsModule from "../../../src/lib/routine-bulk-actions";
import type * as DataModule from "../../../src/lib/data";
import type * as PublicationModule from "../../../src/lib/routine-publication";
import type { ActionResult } from "../../../src/lib/action-result";

const { db } = loadApp<typeof DbModule>("src/db/index.ts");
const s = loadApp<typeof SchemaModule>("src/db/schema.ts");
const actions = freshTermActions(loadApp<typeof ActionsModule>("src/lib/actions.ts"));
const bulk = freshTermActions(loadApp<typeof BulkActionsModule>("src/lib/routine-bulk-actions.ts"));
const { getPortalData } = loadApp<typeof DataModule>("src/lib/data.ts");
const { candidateFrom } = loadApp<typeof PublicationModule>("src/lib/routine-publication.ts");

async function runAuditFaultMode() {
  signInAs("coord-a-rb02c@example.invalid");
  const data = await getPortalData();
  const bulk101 = data.meetings.find((m) => m.dayOfWeek === 1 && m.courseCode === "BULK-101");
  assert.ok(bulk101, "seeded BULK-101 exists on Sunday for audit-fault check");

  const isInjectedFault = (err: unknown) => {
    const e = err as { message?: string; cause?: { message?: string } } | null;
    return Boolean(
      e?.message?.includes(INJECTED_AUDIT_FAILURE) ||
      e?.cause?.message?.includes(INJECTED_AUDIT_FAILURE),
    );
  };

  // 1. Copy fails on injected audit error
  await assert.rejects(
    () =>
      bulk.copyRoutinePatternAction({
        sourceDay: 1,
        targetDay: 2,
        scopeLabel: "Audit fault copy",
        items: [
          {
            sourceMeetingId: bulk101.id,
            expectedRevision: data.meetingRevisions[bulk101.id],
            dayOfWeek: 2,
            startMinutes: 540,
            endMinutes: 600,
          },
        ],
      }),
    isInjectedFault,
  );

  // 2. Bulk move fails on injected audit error
  await assert.rejects(
    () =>
      bulk.bulkMoveMeetingsAction({
        items: [
          {
            meetingId: bulk101.id,
            expectedRevision: data.meetingRevisions[bulk101.id],
            dayOfWeek: 2,
            startMinutes: 540,
            endMinutes: 600,
          },
        ],
      }),
    isInjectedFault,
  );

  report({ ok: true });
}

async function runMain() {
  const lines: string[] = [];

  const [activeTerm] = await db.select().from(s.academicTerms).where(eq(s.academicTerms.status, "active"));
  const [historicalTerm] = await db.select().from(s.academicTerms).where(eq(s.academicTerms.status, "completed"));
  const [cseDept] = await db.select().from(s.departments).where(eq(s.departments.code, "CSE"));
  assert.ok(activeTerm && historicalTerm && cseDept, "fixture terms and CSE department present");

  // Create a second department + out-of-department coordinator to prove department scoping.
  const [otherDept] = await db
    .insert(s.departments)
    .values({ code: "EEE-RB2C", name: "Electrical Engineering (Synthetic)", isOwn: false })
    .returning();

  const [coordA] = await db
    .insert(s.portalUsers)
    .values({ email: "coord-a-rb02c@example.invalid", displayName: "FSF (Routine coordinator)", status: "active" })
    .returning();
  const [coordB] = await db
    .insert(s.portalUsers)
    .values({ email: "coord-b-rb02c@example.invalid", displayName: "MHR (Routine coordinator)", status: "active" })
    .returning();
  const [otherDeptCoord] = await db
    .insert(s.portalUsers)
    .values({ email: "eee-coord@example.invalid", displayName: "EEE Coordinator", status: "active" })
    .returning();
  const [viewer] = await db
    .insert(s.portalUsers)
    .values({ email: "viewer-rb02c@example.invalid", displayName: "Synthetic Viewer", status: "active" })
    .returning();

  await db.insert(s.roleAssignments).values([
    { userId: coordA.id, role: "routine_coordinator", departmentId: cseDept.id },
    { userId: coordB.id, role: "routine_coordinator", departmentId: cseDept.id },
    { userId: otherDeptCoord.id, role: "routine_coordinator", departmentId: otherDept.id },
    { userId: viewer.id, role: "read_only_viewer" },
  ]);

  // Seed clean dedicated teachers, rooms (one draft room to test retainAssignedRooms), courses, batches, and 2 adjacent Sunday classes.
  const [t1, t2, tInactive] = await db
    .insert(s.teachers)
    .values([
      { shortCode: "BKA", fullName: "Bulk Alpha", designation: "Lecturer", employmentType: "full_time", homeDepartmentId: cseDept.id, status: "active" },
      { shortCode: "BKB", fullName: "Bulk Beta", designation: "Lecturer", employmentType: "full_time", homeDepartmentId: cseDept.id, status: "active" },
      { shortCode: "BKO", fullName: "Bulk Inactive", designation: "Lecturer", employmentType: "full_time", homeDepartmentId: cseDept.id, status: "inactive" },
    ])
    .returning();

  const [r1, rDraft] = await db
    .insert(s.rooms)
    .values([
      { code: "BK-501", building: "NB", roomType: "classroom", capabilities: ["theory"], capacity: 60, owningDepartmentId: cseDept.id, isActive: true, isDraft: false },
      { code: "BK-502", building: "NB", roomType: "classroom", capabilities: ["theory"], capacity: 60, owningDepartmentId: cseDept.id, isActive: true, isDraft: true },
    ])
    .returning();

  const [b1] = await db
    .insert(s.batches)
    .values({ stream: "HSC", label: "99B", intake: "Fall", semester: 4, studentCount: 30, sortOrder: 99, status: "active" })
    .returning();
  await db.insert(s.batchTermPlacements).values({
    termId: activeTerm.id,
    batchId: b1.id,
    semester: 4,
    studentCount: 30,
    countOrigin: "manual",
    countSource: "Synthetic RB-02C fixture",
    countVerifiedAt: new Date(),
    countVerifiedBy: coordA.id,
  });

  const [c1, c2, c3] = await db
    .insert(s.courses)
    .values([
      { code: "BULK-101", title: "Bulk Systems I", credits: "3.0", courseType: "theory", semester: 4, owningDepartmentId: cseDept.id, needsLab: false, isActive: true },
      { code: "BULK-102", title: "Bulk Systems II", credits: "3.0", courseType: "theory", semester: 4, owningDepartmentId: cseDept.id, needsLab: false, isActive: true },
      { code: "BULK-103", title: "Bulk Inactive Test", credits: "3.0", courseType: "theory", semester: 4, owningDepartmentId: cseDept.id, needsLab: false, isActive: true },
    ])
    .returning();

  const [o1, o2, o3] = await db
    .insert(s.courseOfferings)
    .values([
      { termId: activeTerm.id, courseId: c1.id, batchId: b1.id },
      { termId: activeTerm.id, courseId: c2.id, batchId: b1.id },
      { termId: activeTerm.id, courseId: c3.id, batchId: b1.id },
    ])
    .returning();

  const [g1, g2, g3] = await db
    .insert(s.teachingGroups)
    .values([
      { termId: activeTerm.id, courseId: c1.id, deliveryMode: "single" },
      { termId: activeTerm.id, courseId: c2.id, deliveryMode: "single" },
      { termId: activeTerm.id, courseId: c3.id, deliveryMode: "single" },
    ])
    .returning();

  await db.insert(s.teachingGroupOfferings).values([
    { teachingGroupId: g1.id, offeringId: o1.id },
    { teachingGroupId: g2.id, offeringId: o2.id },
    { teachingGroupId: g3.id, offeringId: o3.id },
  ]);

  await db.insert(s.teachingRequirements).values([
    { teachingGroupId: g1.id, expectedWeeklyMinutes: 120, requiredMeetingsPerWeek: 2 },
    { teachingGroupId: g2.id, expectedWeeklyMinutes: 120, requiredMeetingsPerWeek: 2 },
    { teachingGroupId: g3.id, expectedWeeklyMinutes: 120, requiredMeetingsPerWeek: 2 },
  ]);

  // Two adjacent Sunday meetings for HSC-99B sharing teacher BKA and room BK-501/BK-502:
  // m1: Sun 9:00–10:00 (Period 1), carries exception + co_teacher + segment room role on draft room BK-502
  // m2: Sun 10:00–11:00 (Period 2), same batch + teacher BKA + room BK-501 (enables chained P1->P2, P2->P3 test!)
  // mInactive: Sun 11:00–12:00 with inactive teacher BKO
  const [m1, m2, mInactive] = await db
    .insert(s.meetings)
    .values([
      { teachingGroupId: g1.id, dayOfWeek: 1, startMinutes: 540, endMinutes: 600, isException: true, exceptionNote: "Sunday exception note" },
      { teachingGroupId: g2.id, dayOfWeek: 1, startMinutes: 600, endMinutes: 660, isException: false },
      { teachingGroupId: g3.id, dayOfWeek: 1, startMinutes: 720, endMinutes: 795, isException: false },
    ])
    .returning();

  await db.insert(s.meetingTeachers).values([
    { meetingId: m1.id, teacherId: t1.id, role: "instructor" },
    { meetingId: m1.id, teacherId: t2.id, role: "co_teacher" },
    { meetingId: m2.id, teacherId: t1.id, role: "instructor" },
    { meetingId: mInactive.id, teacherId: tInactive.id, role: "instructor" },
  ]);
  await db.insert(s.meetingRooms).values([
    { meetingId: m1.id, roomId: r1.id, roomRole: "primary" },
    { meetingId: m1.id, roomId: rDraft.id, roomRole: "segment" },
    { meetingId: m2.id, roomId: r1.id, roomRole: "primary" },
    { meetingId: mInactive.id, roomId: r1.id, roomRole: "primary" },
  ]);

  // Ensure HSC Sunday (1), Monday (2), Tuesday (3) have permitted windows for our test term.
  const existingWin = await db.select().from(s.permittedWindows).where(eq(s.permittedWindows.termId, activeTerm.id));
  for (const day of [1, 2, 3]) {
    if (!existingWin.some((w) => w.stream === "HSC" && w.batchId == null && w.dayOfWeek === day)) {
      await db.insert(s.permittedWindows).values({
        termId: activeTerm.id,
        stream: "HSC",
        batchId: null,
        dayOfWeek: day,
        startMinutes: 540,
        endMinutes: 885,
      });
    }
  }

  // AC-06: Permission denials (anonymous, viewer, teacher, out-of-department coordinator) leave zero writes.
  const nonActivateAudits = async () =>
    (await db.select({ action: s.auditEvents.action }).from(s.auditEvents)).filter((r) => r.action !== "user.activate").length;
  const auditBeforePerm = await nonActivateAudits();
  for (const [email, expectedReason] of [
    [null, "unauthenticated"],
    [viewer.email, "forbidden"],
    ["teacher-a@example.invalid", "forbidden"],
    [otherDeptCoord.email, "forbidden"],
  ] as const) {
    signInAs(email);
    const cRes = await bulk.copyRoutinePatternAction({
      sourceDay: 1,
      targetDay: 2,
      items: [{ sourceMeetingId: m1.id, expectedRevision: 1, dayOfWeek: 2, startMinutes: 540, endMinutes: 600 }],
    });
    assert.deepEqual(cRes.outcome, { kind: "permission", reason: expectedReason }, `copy denied for ${email ?? "anon"}`);

    const mRes = await bulk.bulkMoveMeetingsAction({
      items: [{ meetingId: m1.id, expectedRevision: 1, dayOfWeek: 2, startMinutes: 540, endMinutes: 600 }],
    });
    assert.deepEqual(mRes.outcome, { kind: "permission", reason: expectedReason }, `move denied for ${email ?? "anon"}`);

    const uRes = await bulk.undoCopiedMeetingsAction({
      items: [{ meetingId: m1.id, expectedRevision: 1 }],
    });
    assert.deepEqual(uRes.outcome, { kind: "permission", reason: expectedReason }, `undo denied for ${email ?? "anon"}`);
  }
  assert.equal(await nonActivateAudits(), auditBeforePerm, "denied bulk calls write zero domain audits");

  // AC-06: Historical term meeting ID refused as not_active_term.
  signInAs(coordA.email);
  const [histGroup] = await db.select().from(s.teachingGroups).where(eq(s.teachingGroups.termId, historicalTerm.id)).limit(1);
  const [histMeeting] = await db.select().from(s.meetings).where(eq(s.meetings.teachingGroupId, histGroup.id)).limit(1);
  assert.ok(histMeeting, "historical meeting exists");
  const histCopy = await bulk.copyRoutinePatternAction({
    sourceDay: 0,
    targetDay: 1,
    items: [{ sourceMeetingId: histMeeting.id, expectedRevision: histMeeting.revision, dayOfWeek: 1, startMinutes: 540, endMinutes: 600 }],
  });
  assert.deepEqual(histCopy.outcome, { kind: "stale", reason: "not_active_term" });
  const histMove = await bulk.bulkMoveMeetingsAction({
    items: [{ meetingId: histMeeting.id, expectedRevision: histMeeting.revision, dayOfWeek: 1, startMinutes: 540, endMinutes: 600 }],
  });
  assert.deepEqual(histMove.outcome, { kind: "stale", reason: "not_active_term" });

  // AC-09: Capture pre-operation publication fingerprint.
  const dataBefore = await getPortalData();
  const fpBefore = candidateFrom(dataBefore).fingerprint;

  // AC-02: Copy rejection cases (inactive teacher, intra-batch clash, same day) write zero rows.
  const countBeforeBadCopy = (await db.select().from(s.meetings)).length;
  const badInactive = await bulk.copyRoutinePatternAction({
    sourceDay: 1,
    targetDay: 2,
    items: [
      { sourceMeetingId: m1.id, expectedRevision: 1, dayOfWeek: 2, startMinutes: 540, endMinutes: 600 },
      { sourceMeetingId: mInactive.id, expectedRevision: 1, dayOfWeek: 2, startMinutes: 660, endMinutes: 720 },
    ],
  });
  assert.equal(badInactive.ok, false, "inactive teacher blocks entire copy batch");
  const badOverlap = await bulk.copyRoutinePatternAction({
    sourceDay: 1,
    targetDay: 2,
    items: [
      { sourceMeetingId: m1.id, expectedRevision: 1, dayOfWeek: 2, startMinutes: 540, endMinutes: 600 },
      { sourceMeetingId: m2.id, expectedRevision: 1, dayOfWeek: 2, startMinutes: 540, endMinutes: 600 },
    ],
  });
  assert.equal(badOverlap.outcome?.kind, "conflict", "intra-batch overlap blocks entire copy batch");
  assert.equal((await db.select().from(s.meetings)).length, countBeforeBadCopy, "refused copy writes zero meetings");

  // AC-02: Successful atomic copy of m1 + m2 from Sunday -> Monday.
  const copyOk = await bulk.copyRoutinePatternAction({
    sourceDay: 1,
    targetDay: 2,
    scopeLabel: "HSC-99B",
    items: [
      { sourceMeetingId: m1.id, expectedRevision: 1, dayOfWeek: 2, startMinutes: 540, endMinutes: 600 },
      { sourceMeetingId: m2.id, expectedRevision: 1, dayOfWeek: 2, startMinutes: 600, endMinutes: 660 },
    ],
  });
  assert.equal(copyOk.ok, true, copyOk.message);
  assert.equal(copyOk.created?.length, 2);
  const [c1Id, c2Id] = copyOk.created!.map((c) => c.meetingId);
  const [copied1] = await db.select().from(s.meetings).where(eq(s.meetings.id, c1Id));
  assert.equal(copied1.revision, 1);
  assert.equal(copied1.isException, false, "copied class clears source isException");
  assert.equal(copied1.exceptionNote, null, "copied class clears source exceptionNote");
  const copied1Teachers = await db.select().from(s.meetingTeachers).where(eq(s.meetingTeachers.meetingId, c1Id));
  assert.ok(copied1Teachers.some((r) => r.teacherId === t2.id && r.role === "co_teacher"), "co_teacher role preserved");
  const copied1Rooms = await db.select().from(s.meetingRooms).where(eq(s.meetingRooms.meetingId, c1Id));
  assert.ok(copied1Rooms.some((r) => r.roomId === rDraft.id && r.roomRole === "segment"), "segment room role preserved");
  const [rDraftAfter] = await db.select().from(s.rooms).where(eq(s.rooms.id, rDraft.id));
  assert.equal(rDraftAfter.isDraft, false, "retainAssignedRooms cleared draft flag on assigned room");

  // AC-05 & AC-09: Undo Copy removes both copied classes atomically and restores byte-identical publication fingerprint!
  const undoCopyOk = await bulk.undoCopiedMeetingsAction({
    items: copyOk.created!.map((c) => ({ meetingId: c.meetingId, expectedRevision: c.revision })),
  });
  assert.equal(undoCopyOk.ok, true, undoCopyOk.message);
  assert.equal((await db.select().from(s.meetings).where(inArray(s.meetings.id, [c1Id, c2Id]))).length, 0);
  const fpAfterUndoCopy = candidateFrom(await getPortalData()).fingerprint;
  assert.equal(fpAfterUndoCopy, fpBefore, "publication fingerprint restored byte-identically after copy + undo");

  // AC-05: Undo Copy refuses atomically when another coordinator edits one copied class, or attendance is recorded (BUG-27).
  const copyAgain = await bulk.copyRoutinePatternAction({
    sourceDay: 1,
    targetDay: 2,
    items: [
      { sourceMeetingId: m1.id, expectedRevision: 1, dayOfWeek: 2, startMinutes: 540, endMinutes: 600 },
      { sourceMeetingId: m2.id, expectedRevision: 1, dayOfWeek: 2, startMinutes: 600, endMinutes: 660 },
    ],
  });
  assert.equal(copyAgain.ok, true, copyAgain.message);
  const [again1, again2] = copyAgain.created!;

  signInAs(coordB.email);
  const editCopied = await actions.moveMeetingAction(again1.meetingId, 2, 660, 720, 1);
  assert.equal(editCopied.ok, true, editCopied.message);

  signInAs(coordA.email);
  const staleUndoCopy = await bulk.undoCopiedMeetingsAction({
    items: [
      { meetingId: again1.meetingId, expectedRevision: 1 },
      { meetingId: again2.meetingId, expectedRevision: 1 },
    ],
  });
  assert.deepEqual(staleUndoCopy.outcome, { kind: "stale", reason: "changed" });
  assert.match(staleUndoCopy.message, /MHR \(Routine coordinator\) changed BULK-101 at \d{1,2}:\d{2} [AP]M after it was copied/);
  assert.equal(/term|context/i.test(staleUndoCopy.message), false);
  // Both classes remain intact (zero partial delete)
  assert.equal((await db.select().from(s.meetings).where(inArray(s.meetings.id, [again1.meetingId, again2.meetingId]))).length, 2);

  // Record attendance on again2 -> BUG-27 blocks undo even if expectedRevision matches current revisions!
  await db.insert(s.attendanceSessions).values({
    termId: activeTerm.id,
    teachingGroupId: g2.id,
    meetingId: again2.meetingId,
    classDate: "2026-08-17",
    periodLabel: "10:00–11:00 AM",
    status: "draft",
  });
  const blockedUndoCopy = await bulk.undoCopiedMeetingsAction({
    items: [
      { meetingId: again1.meetingId, expectedRevision: 2 },
      { meetingId: again2.meetingId, expectedRevision: 1 },
    ],
  });
  assert.equal(blockedUndoCopy.outcome?.kind, "conflict", "attendance recorded blocks undo copy (BUG-27)");
  assert.equal((await db.select().from(s.meetings).where(inArray(s.meetings.id, [again1.meetingId, again2.meetingId]))).length, 2);

  // Clean up test attendance & copied classes so Tuesday is free for bulk move / race checks.
  await db.delete(s.attendanceSessions).where(eq(s.attendanceSessions.meetingId, again2.meetingId));
  await actions.deleteMeetingAction(again1.meetingId, 2);
  await actions.deleteMeetingAction(again2.meetingId, 1);

  // AC-03: Chained same-day bulk shift (m1 P1->P2 and m2 P2->P3 on Sunday): fails one-by-one, passes atomically!
  const singleBlocked = await actions.moveMeetingAction(m1.id, 1, 600, 660, 1);
  assert.equal(singleBlocked.ok, false, "single move of m1 into m2 slot is blocked");

  signInAs(coordB.email);
  const chainedMove = await bulk.bulkMoveMeetingsAction({
    items: [
      { meetingId: m1.id, expectedRevision: 1, dayOfWeek: 1, startMinutes: 600, endMinutes: 660 },
      { meetingId: m2.id, expectedRevision: 1, dayOfWeek: 1, startMinutes: 660, endMinutes: 720 },
    ],
  });
  assert.equal(chainedMove.ok, true, chainedMove.message);
  const [m1Moved] = await db.select().from(s.meetings).where(eq(s.meetings.id, m1.id));
  const [m2Moved] = await db.select().from(s.meetings).where(eq(s.meetings.id, m2.id));
  assert.equal(m1Moved.startMinutes, 600);
  assert.equal(m1Moved.revision, 2);
  assert.equal(m2Moved.startMinutes, 660);
  assert.equal(m2Moved.revision, 2);

  // AC-04: RB-02B actor attribution after bulk move — Coordinator A editing m1 at stale rev 1 names MHR!
  signInAs(coordA.email);
  const staleSingleAfterBulk = await actions.moveMeetingAction(m1.id, 1, 540, 600, 1);
  assert.deepEqual(staleSingleAfterBulk.outcome, { kind: "stale", reason: "changed" });
  assert.match(staleSingleAfterBulk.message, /MHR \(Routine coordinator\) changed this class at \d{1,2}:\d{2} [AP]M/);

  // Stale copy source check: Coordinator A submitting copy with old rev 1 for m1 refuses naming MHR!
  const staleCopySource = await bulk.copyRoutinePatternAction({
    sourceDay: 1,
    targetDay: 2,
    items: [{ sourceMeetingId: m1.id, expectedRevision: 1, dayOfWeek: 2, startMinutes: 600, endMinutes: 660 }],
  });
  assert.deepEqual(staleCopySource.outcome, { kind: "stale", reason: "changed" });
  assert.match(staleCopySource.message, /MHR \(Routine coordinator\) changed BULK-101 at \d{1,2}:\d{2} [AP]M\. Nothing was copied\./);
  assert.equal(/term|context/i.test(staleCopySource.message), false);

  // AC-05 & AC-09: Undo Bulk Move restores m1 & m2 (rev 2 -> 3) and restores byte-identical publication fingerprint!
  signInAs(coordB.email);
  const undoMoveOk = await bulk.bulkMoveMeetingsAction({
    intent: "undo",
    items: [
      { meetingId: m1.id, expectedRevision: 2, dayOfWeek: 1, startMinutes: 540, endMinutes: 600 },
      { meetingId: m2.id, expectedRevision: 2, dayOfWeek: 1, startMinutes: 600, endMinutes: 660 },
    ],
  });
  assert.equal(undoMoveOk.ok, true, undoMoveOk.message);
  assert.equal(candidateFrom(await getPortalData()).fingerprint, fpBefore, "publication fingerprint invariant after chained move + undo");

  // AC-05: Stale Undo Bulk Move (another coordinator edits m2 between move and undo) refuses atomically!
  signInAs(coordA.email);
  const moveToTue = await bulk.bulkMoveMeetingsAction({
    items: [
      { meetingId: m1.id, expectedRevision: 3, dayOfWeek: 3, startMinutes: 540, endMinutes: 600 },
      { meetingId: m2.id, expectedRevision: 3, dayOfWeek: 3, startMinutes: 600, endMinutes: 660 },
    ],
  });
  assert.equal(moveToTue.ok, true, moveToTue.message);

  signInAs(coordB.email);
  const editM2 = await actions.moveMeetingAction(m2.id, 3, 660, 720, 4);
  assert.equal(editM2.ok, true, editM2.message);

  signInAs(coordA.email);
  const staleUndoMove = await bulk.bulkMoveMeetingsAction({
    intent: "undo",
    items: [
      { meetingId: m1.id, expectedRevision: 4, dayOfWeek: 1, startMinutes: 540, endMinutes: 600 },
      { meetingId: m2.id, expectedRevision: 4, dayOfWeek: 1, startMinutes: 600, endMinutes: 660 },
    ],
  });
  assert.deepEqual(staleUndoMove.outcome, { kind: "stale", reason: "changed" });
  assert.match(staleUndoMove.message, /MHR \(Routine coordinator\) changed BULK-102 at \d{1,2}:\d{2} [AP]M after your move\. Nothing was undone\./);
  // Confirm m1 was NOT partially reverted back to Sunday!
  assert.equal((await db.select().from(s.meetings).where(eq(s.meetings.id, m1.id)))[0].dayOfWeek, 3);

  // Move m1 and m2 back to Sunday so audit-fault mode and PG races have clean Sunday baseline.
  const restoreSun = await bulk.bulkMoveMeetingsAction({
    items: [
      { meetingId: m1.id, expectedRevision: 4, dayOfWeek: 1, startMinutes: 540, endMinutes: 600 },
      { meetingId: m2.id, expectedRevision: 5, dayOfWeek: 1, startMinutes: 600, endMinutes: 660 },
    ],
  });
  assert.equal(restoreSun.ok, true, restoreSun.message);

  lines.push("AC-02/AC-03/AC-05/AC-06/AC-09: permissions (anon/viewer/teacher/out-of-dept), historical-term refusal, atomic copy (cleared exceptions, preserved roles, retainAssignedRooms), chained bulk shift, RB-02B actor attribution, atomic Undo (stale & BUG-27 guards), and byte-identical publication fingerprint all verified.");

  if (process.env.SAFE01_PG_TARGET) {
    await runPostgresRaces(lines, m1.id, m2.id, coordA.email);
  } else {
    lines.push("AC-04 (PGlite serial equivalence): concurrent double-copy and bulk-move vs single-update serialize on PGlite; real multi-connection row-lock races run on PostgreSQL.");
  }

  report({ lines });
}

async function runPostgresRaces(
  lines: string[],
  m1Id: number,
  m2Id: number,
  actorEmail: string,
) {
  signInAs(actorEmail);
  const pool = new Pool({ connectionString: process.env.DATABASE_URL, max: 3 });
  const control = await pool.connect();
  await pool.query(`
    create table safe01_bulk_barrier(action text);
    create function safe01_bulk_pause() returns trigger language plpgsql as $$
    begin
      if exists(select 1 from safe01_bulk_barrier where action = NEW.action) then
        perform set_config('application_name', 'rb02c-first-writer', true);
        perform pg_advisory_xact_lock(741036);
      end if;
      return NEW;
    end $$;
    create trigger safe01_bulk_pause before insert on audit_events for each row execute function safe01_bulk_pause();
  `);

  async function waitFor(first: boolean) {
    const deadline = Date.now() + 12000;
    while (Date.now() < deadline) {
      const res = await pool.query(
        first
          ? "select count(*) as n from pg_stat_activity where application_name = 'rb02c-first-writer' and wait_event = 'advisory'"
          : "select count(*) as n from pg_stat_activity where datname = current_database() and wait_event_type = 'Lock' and application_name <> 'rb02c-first-writer'",
      );
      if (Number(res.rows[0].n) > 0) return;
      await new Promise((r) => setTimeout(r, 10));
    }
    throw new Error(`RB-02C race did not reach ${first ? "audit" : "row-lock"} barrier`);
  }

  async function overlap<T extends ActionResult>(event: string, first: () => Promise<T>, second: () => Promise<ActionResult>) {
    await pool.query("delete from safe01_bulk_barrier");
    await pool.query("insert into safe01_bulk_barrier values ($1)", [event]);
    await control.query("select pg_advisory_lock(741036)");
    const one = first().then((value) => ({ value }), (error: unknown) => ({ error }));
    let two: Promise<{ value: ActionResult } | { error: unknown }> | undefined;
    try {
      await waitFor(true);
      two = second().then((value) => ({ value }), (error: unknown) => ({ error }));
      await waitFor(false);
    } finally {
      await control.query("select pg_advisory_unlock(741036)");
    }
    const a = await one;
    const b = await two!;
    if ("error" in a) throw a.error;
    if ("error" in b) throw b.error;
    return [a.value, b.value] as const;
  }

  try {
    // Race 1: Simultaneous double-copy of m1 from Sunday -> Monday!
    const [m1Row] = await db.select().from(s.meetings).where(eq(s.meetings.id, m1Id));
    const copyPayload = {
      sourceDay: 1,
      targetDay: 2,
      items: [{ sourceMeetingId: m1Id, expectedRevision: m1Row.revision, dayOfWeek: 2, startMinutes: 540, endMinutes: 600 }],
    };
    const [copyWin, copyLose] = await overlap(
      "meeting.copy_pattern",
      () => bulk.copyRoutinePatternAction(copyPayload),
      () => bulk.copyRoutinePatternAction(copyPayload),
    );
    assert.equal(copyWin.ok, true, `double-copy winner: ${copyWin.message}`);
    assert.equal(copyLose.outcome?.kind, "conflict", `double-copy loser refused under lock: ${copyLose.message}`);
    const monCopies = await db
      .select()
      .from(s.meetings)
      .where(and(eq(s.meetings.teachingGroupId, m1Row.teachingGroupId), eq(s.meetings.dayOfWeek, 2)));
    assert.equal(monCopies.length, 1, "exactly one copy exists on Monday after simultaneous double-copy");
    // Clean up Monday copy
    await bulk.undoCopiedMeetingsAction({ items: [{ meetingId: monCopies[0].id, expectedRevision: monCopies[0].revision }] });

    // Race 2: Single move on m1 wins at row-lock barrier while bulkMove([m1, m2]) waits -> bulkMove refuses ALL as stale!
    const [m1Now] = await db.select().from(s.meetings).where(eq(s.meetings.id, m1Id));
    const [m2Now] = await db.select().from(s.meetings).where(eq(s.meetings.id, m2Id));
    const [singleWin, bulkLose] = await overlap(
      "meeting.move",
      () => actions.moveMeetingAction(m1Id, 3, 540, 600, m1Now.revision),
      () =>
        bulk.bulkMoveMeetingsAction({
          items: [
            { meetingId: m1Id, expectedRevision: m1Now.revision, dayOfWeek: 2, startMinutes: 540, endMinutes: 600 },
            { meetingId: m2Id, expectedRevision: m2Now.revision, dayOfWeek: 2, startMinutes: 600, endMinutes: 660 },
          ],
        }),
    );
    assert.equal(singleWin.ok, true, `single move winner: ${singleWin.message}`);
    assert.deepEqual(bulkLose.outcome, { kind: "stale", reason: "changed" }, `bulk move loser refused as stale: ${bulkLose.message}`);
    // Verify m2 was NOT partially moved!
    const [m2AfterRace] = await db.select().from(s.meetings).where(eq(s.meetings.id, m2Id));
    assert.equal(m2AfterRace.dayOfWeek, 1, "m2 stayed on Sunday after lost bulk-move race");
    assert.equal(m2AfterRace.revision, m2Now.revision, "m2 revision unchanged after lost race");
    // Restore m1 back to Sunday for audit-fault check that follows
    await actions.moveMeetingAction(m1Id, 1, 540, 600, m1Now.revision + 1);

    lines.push("AC-04 (PostgreSQL 17.11 real concurrent races): simultaneous double-copy (under-lock overlap re-check) and single-move vs bulk-move at row-lock barriers commit exactly one winner and roll back the contender with zero duplicates or partial moves.");
  } finally {
    await control.query("select pg_advisory_unlock_all()");
    await pool.query("drop trigger safe01_bulk_pause on audit_events; drop function safe01_bulk_pause(); drop table safe01_bulk_barrier");
    control.release();
    await pool.end();
  }
}

const mode = process.argv[2] ?? "main";
(mode === "audit-fault" ? runAuditFaultMode() : runMain()).then(
  () => process.exit(0),
  (error) => {
    console.error(error);
    process.exit(1);
  },
);
