/** LEAVE-01B: attachments through the real server actions and download route — limits, permissions, lifecycle, concurrency, privacy and audit without content. */
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { asc, eq } from "drizzle-orm";
import { loadApp, report, signInAs } from "./controlled-runtime";
import { fingerprintDatabase } from "../fingerprint";
import type { ActionResult } from "../../../src/lib/action-result";

const { db } = loadApp<typeof import("../../../src/db")>("src/db/index.ts");
const s = loadApp<typeof import("../../../src/db/schema")>("src/db/schema.ts");
const leave = loadApp<typeof import("../../../src/lib/leave-actions")>("src/lib/leave-actions.ts");
const store = loadApp<typeof import("../../../src/lib/leave-store")>("src/lib/leave-store.ts");
type Route = { GET(request: Request, context: { params: Promise<{ id: string; attachmentId: string }> }): Promise<Response> };
const download = loadApp<Route>("src/app/(portal)/leave/[id]/attachments/[attachmentId]/route.ts");

const ok = (r: ActionResult) => { assert.equal(r.ok, true, `${r.message} ${JSON.stringify(r.outcome)}`); return r; };
const kind = (r: ActionResult) => r.outcome?.kind;
const CHANGING = new Set(["public.leave_types", "public.leave_allowances", "public.leave_requests", "public.leave_attachments", "public.audit_events", "public.portal_users", "public.role_assignments"]);
const PDF = (size = 64) => { const b = new Uint8Array(size); b.set([0x25, 0x50, 0x44, 0x46, 0x2d]); for (let i = 5; i < size; i++) b[i] = i % 251; return b; };
const PNG = () => new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 7, 7, 7]);
const sha = (b: Uint8Array) => createHash("sha256").update(b).digest("hex");
const file = (bytes: Uint8Array, name: string, type = "application/octet-stream") => new File([new Uint8Array(bytes)], name, { type });

async function main() {
  const lines: string[] = [];
  const raw = (db as unknown as { $client: import("../database").Queryable }).$client;
  const before = await fingerprintDatabase(raw);
  const [cse] = await db.select().from(s.departments).where(eq(s.departments.code, "CSE"));
  const [, syb] = await db.select().from(s.teachers).orderBy(asc(s.teachers.id));
  const [admin] = await db.select().from(s.portalUsers).where(eq(s.portalUsers.email, "admin@example.invalid"));
  const account = async (email: string, role: string, teacherId: number | null = null) => {
    const [u] = await db.insert(s.portalUsers).values({ email, displayName: email.split("@")[0], teacherId, status: "active" }).returning();
    await db.insert(s.roleAssignments).values({ userId: u.id, role: role as never, departmentId: role === "teacher" ? null : cse.id, grantedByUserId: admin.id, activeFrom: new Date("2026-05-02T00:00:00Z") });
    return u;
  };
  const teacherB = await account("teacher-b@example.invalid", "teacher", syb.id);
  await account("approver@example.invalid", "department_approver");
  const manager = await account("manager@example.invalid", "academic_administrator");
  await account("viewer@example.invalid", "read_only_viewer");
  await account("coordinator@example.invalid", "routine_coordinator");

  const snapshot = async () => JSON.stringify([await db.select().from(s.leaveRequests).orderBy(asc(s.leaveRequests.id)),
    (await db.select().from(s.leaveAttachments).orderBy(asc(s.leaveAttachments.id))).map(a => ({ ...a, content: Buffer.from(a.content).toString("hex") })),
    await db.select().from(s.auditEvents).orderBy(asc(s.auditEvents.id))]);
  const noWrite = async (work: () => Promise<ActionResult>) => { const prior = await snapshot(); const result = await work(); assert.equal(await snapshot(), prior, `wrote despite ${result.message}`); return result; };
  const stamp = async (id: number) => (await db.select().from(s.leaveRequests).where(eq(s.leaveRequests.id, id)))[0].updatedAt.toISOString();
  const latest = async () => (await db.select().from(s.leaveRequests).orderBy(asc(s.leaveRequests.id))).at(-1)!;
  const files = async (requestId: number) => (await store.loadAttachments([requestId])).filter(a => a.removedAt == null);
  const form = (fields: Record<string, string>, list: File[]) => { const f = new FormData(); for (const [k, v] of Object.entries(fields)) f.append(k, v); for (const x of list) f.append("files", x); return f; };
  const get = (requestId: number, attachmentId: number) => download.GET(new Request(`http://safe01.invalid/leave/${requestId}/attachments/${attachmentId}`),
    { params: Promise.resolve({ id: String(requestId), attachmentId: String(attachmentId) }) });

  signInAs("manager@example.invalid");
  ok(await leave.saveLeaveTypeAction({ departmentId: cse.id, name: "Medical leave", unlimited: "on", year: "2026" }));
  const [medical] = await db.select().from(s.leaveTypes);
  const apply = (dates: [string, string], list: File[]) => leave.applyLeaveAction(form({ typeId: String(medical.id), firstDate: dates[0], lastDate: dates[1], reason: "Private medical matter" }, list));

  // --- AC-01: files are checked before anything is written.
  signInAs("teacher-b@example.invalid");
  const big = PDF(2 * 1024 * 1024 + 1);
  assert.equal(kind(await noWrite(() => apply(["2026-07-01", "2026-07-02"], [file(big, "scan.pdf")]))), "validation", "over 2 MB");
  assert.equal(kind(await noWrite(() => apply(["2026-07-01", "2026-07-02"], [file(new Uint8Array([0, 0, 0, 0x18, 0x66]), "photo.heic")]))), "validation", "not PDF/JPEG/PNG");
  assert.equal(kind(await noWrite(() => apply(["2026-07-01", "2026-07-02"], [file(new Uint8Array([1, 2, 3]), "fake.pdf", "application/pdf")]))), "validation", "the browser type is not trusted");
  assert.equal(kind(await noWrite(() => apply(["2026-07-01", "2026-07-02"], [1, 2, 3, 4].map(i => file(PDF(), `f${i}.pdf`))))), "validation", "at most 3");
  const exact = PDF(2 * 1024 * 1024), png = PNG();
  const together = await noWrite(() => apply(["2026-07-01", "2026-07-02"], [file(exact, "a.pdf"), file(exact, "b.pdf"), file(png, "c.png")]));
  assert.equal(kind(together), "validation", "over 4 MB together (DEP-01A D-5)");
  assert.match(together.message, /4\.0 MB together\. Send up to 4 MB at a time and add the rest afterwards\. Nothing was saved\./);
  ok(await apply(["2026-07-01", "2026-07-02"], [file(exact, "C:\\fakepath\\doctor letter.pdf"), file(png, "x-ray.png")]));
  const app = await latest();
  let stored = await files(app.id);
  assert.deepEqual(stored.map(a => [a.fileName, a.contentType, a.byteSize, a.sha256]), [["doctor letter.pdf", "application/pdf", exact.length, sha(exact)], ["x-ray.png", "image/png", png.length, sha(png)]]);
  const attachEvents = await db.select().from(s.auditEvents).where(eq(s.auditEvents.action, "leave.attach"));
  assert.equal(attachEvents.length, 2, "one audit event per file, in the same transaction");
  assert.ok(attachEvents.every(e => e.entity === "leave_request" && e.entityId === app.id && !JSON.stringify([e.before, e.after, e.detail]).includes('"content"') && JSON.stringify([e.before, e.after, e.detail]).length < 2000), "audit has name, size, type and checksum, never the content");
  lines.push("Apply refuses a file over 2 MB, a file that is not a PDF, JPEG or PNG by content (whatever its name or browser type) a fourth file, and more than 4 MB together, with no write; exactly 2 MB is accepted; the application and its files are saved together with cleaned names, the true type, size and SHA-256, and one audit event per file without content.");

  // --- AC-02: add and remove.
  assert.equal(kind(await noWrite(async () => leave.addLeaveAttachmentsAction(form({ requestId: String(app.id), expectedUpdatedAt: "2000-01-01T00:00:00.000Z" }, [file(PDF(), "late.pdf")])))), "stale");
  signInAs("approver@example.invalid");
  assert.equal(kind(await noWrite(async () => leave.addLeaveAttachmentsAction(form({ requestId: String(app.id), expectedUpdatedAt: await stamp(app.id) }, [file(PDF(), "a.pdf")])))), "permission", "approvers only read");
  signInAs("coordinator@example.invalid");
  assert.equal(kind(await noWrite(async () => leave.addLeaveAttachmentsAction(form({ requestId: String(app.id), expectedUpdatedAt: await stamp(app.id) }, [file(PDF(), "a.pdf")])))), "permission");
  signInAs("teacher-b@example.invalid");
  assert.equal(kind(await noWrite(async () => leave.addLeaveAttachmentsAction(form({ requestId: String(app.id), expectedUpdatedAt: await stamp(app.id) }, [file(PDF(), "a.pdf"), file(PDF(), "b.pdf")])))), "permission", "only one more fits");
  // Two concurrent adds from the same page: the lock and the stamp leave at most 3 files.
  const seen = await stamp(app.id);
  const [r1, r2] = await Promise.all([1, 2].map(i => leave.addLeaveAttachmentsAction(form({ requestId: String(app.id), expectedUpdatedAt: seen }, [file(PDF(), `race-${i}.pdf`)]))));
  assert.deepEqual([r1.ok, r2.ok].filter(Boolean).length, 1, "exactly one concurrent add succeeds");
  assert.equal((await files(app.id)).length, 3, "never more than 3");
  signInAs("manager@example.invalid");
  stored = await files(app.id);
  assert.equal(kind(await noWrite(async () => leave.removeLeaveAttachmentAction(stored[0].id, await stamp(app.id)))), "permission", "only the uploader or the applicant removes");
  signInAs("viewer@example.invalid");
  assert.equal(kind(await noWrite(async () => leave.removeLeaveAttachmentAction(stored[0].id, await stamp(app.id)))), "permission");
  signInAs("teacher-b@example.invalid");
  assert.equal(kind(await noWrite(async () => leave.removeLeaveAttachmentAction(stored[0].id, "2000-01-01T00:00:00.000Z"))), "stale");
  ok(await leave.removeLeaveAttachmentAction(stored[0].id, await stamp(app.id)));
  const removed = (await raw.query(`select octet_length(content)::int as n, removed_at is not null as gone, file_name, sha256 from leave_attachments where id=${stored[0].id}`)).rows[0];
  assert.deepEqual(removed, { n: 0, gone: true, file_name: "doctor letter.pdf", sha256: sha(exact) }, "content cleared; name and checksum kept");
  assert.equal((await db.select().from(s.auditEvents).where(eq(s.auditEvents.action, "leave.detach"))).length, 1);
  assert.equal(kind(await noWrite(async () => leave.removeLeaveAttachmentAction(stored[0].id, await stamp(app.id)))), "permission", "already removed");
  // A manager can add for the teacher; after approval files can be added but not removed.
  signInAs("manager@example.invalid");
  ok(await leave.addLeaveAttachmentsAction(form({ requestId: String(app.id), expectedUpdatedAt: await stamp(app.id) }, [file(PNG(), "manager.png")])));
  signInAs("approver@example.invalid");
  ok(await leave.decideLeaveAction(app.id, "approve", "", await stamp(app.id)));
  signInAs("teacher-b@example.invalid");
  const afterApproval = await files(app.id);
  assert.equal(kind(await noWrite(async () => leave.removeLeaveAttachmentAction(afterApproval.find(a => a.fileName === "x-ray.png")!.id, await stamp(app.id)))), "permission", "evidence after a decision");

  // FIX-02 D-4 (AUDIT-02 D8): departed teacher's historical approved leave stays on Leave calendar (screen & print) while preserving D-6 privacy.
  const leaveData = loadApp<typeof import("../../../src/lib/leave-data")>("src/lib/leave-data.ts");
  const { leaveCalendar } = loadApp<typeof import("../../../src/lib/leave-calendar")>("src/lib/leave-calendar.ts");
  const originalTeacher = (await db.select().from(s.teachers).where(eq(s.teachers.id, syb.id)))[0];
  try {
    await db.update(s.teachers).set({ status: "inactive" }).where(eq(s.teachers.id, syb.id));
    for (const [email, expectType] of [["viewer@example.invalid", false], ["approver@example.invalid", true]] as const) {
      signInAs(email);
      const ctx = await leaveData.leavePageContext();
      assert.equal(ctx.teachers.some((t) => t.id === syb.id), false, "inactive teacher is excluded from active ctx.teachers");
      assert.equal(ctx.people.some((t) => t.id === syb.id), true, "inactive teacher stays in ctx.people");
      const reqs = await store.loadLeaveRequests({ statuses: ["pending", "approved"], from: "2026-06-27", to: "2026-07-31" });
      const views = await leaveData.visibleViews(ctx, reqs);
      const appView = views.find((v) => v.id === app.id);
      assert.ok(appView, `${email}: sees approved leave of departed teacher`);
      assert.equal(appView.typeName != null, expectType, `${email}: D-6 leave type privacy preserved`);
      const visible = views.map((v) => ({ id: v.id, teacherId: v.teacherId, firstDate: v.firstDate, lastDate: v.lastDate, half: v.half, status: v.status, typeName: v.typeName }));
      const screenMarks = leaveCalendar("2026-07", visible, ctx.people, []).flat().find((c) => c.date === "2026-07-01")?.marks ?? [];
      const printMarks = leaveCalendar("2026-07", visible, ctx.people, [], { approvedOnly: true, limit: 99 }).flat().find((c) => c.date === "2026-07-01")?.marks ?? [];
      assert.ok(screenMarks.some((m) => m.requestId === app.id && m.code === syb.shortCode), `${email}: departed teacher shown on calendar screen`);
      assert.ok(printMarks.some((m) => m.requestId === app.id && m.code === syb.shortCode), `${email}: departed teacher shown on calendar print`);
    }
  } finally {
    await db.update(s.teachers).set({ status: originalTeacher.status, updatedAt: originalTeacher.updatedAt }).where(eq(s.teachers.id, syb.id));
  }
  signInAs("teacher-b@example.invalid");
  ok(await apply(["2026-08-03", "2026-08-03"], []));
  const rejected = await latest();
  signInAs("approver@example.invalid");
  ok(await leave.decideLeaveAction(rejected.id, "reject", "Not this week", await stamp(rejected.id)));
  signInAs("teacher-b@example.invalid");
  assert.equal(kind(await noWrite(async () => leave.addLeaveAttachmentsAction(form({ requestId: String(rejected.id), expectedUpdatedAt: await stamp(rejected.id) }, [file(PDF(), "late.pdf")])))), "permission", "rejected takes no files");
  lines.push("Adding refuses a stale page, approvers, coordinators and more than 3 files with no write; of two concurrent adds from one page exactly one succeeds and the count stays at 3; removal is refused to managers who did not add the file, viewers, stale pages, a removed file and any decided application, and succeeds for the applicant while pending, clearing the bytes but keeping the name and checksum, with one audit event; managers can add for the teacher; rejected applications take no files.");

  // --- AC-03: the download route.
  const target = afterApproval.find(a => a.fileName === "x-ray.png")!;
  signInAs(null);
  assert.equal((await get(app.id, target.id)).status, 401);
  for (const who of ["viewer@example.invalid", "coordinator@example.invalid"]) { signInAs(who); assert.equal((await get(app.id, target.id)).status, 404, `${who} gets not found`); }
  for (const who of ["approver@example.invalid", "manager@example.invalid", "teacher-b@example.invalid"]) {
    signInAs(who);
    const res = await get(app.id, target.id);
    assert.equal(res.status, 200, who);
    assert.deepEqual([res.headers.get("content-type"), res.headers.get("x-content-type-options"), res.headers.get("cache-control")], ["image/png", "nosniff", "private, no-store, max-age=0"]);
    assert.match(res.headers.get("content-disposition")!, /^attachment; filename="x-ray.png"; filename\*=UTF-8''x-ray\.png$/);
    assert.equal(sha(new Uint8Array(await res.arrayBuffer())), sha(png), "exact bytes");
  }
  signInAs("teacher-b@example.invalid");
  assert.equal((await get(app.id, stored[0].id)).status, 404, "a removed file is gone");
  assert.equal((await get(rejected.id, target.id)).status, 404, "a file is only served under its own application");
  assert.equal((await get(app.id, 999999)).status, 404);
  lines.push("The download route refuses anonymous callers (401) and gives viewers and coordinators “not found”; the applicant, approver and manager get the exact stored bytes with the checked type, attachment disposition, nosniff and private no-store; removed files, a file under another application and unknown ids are not found.");

  // --- Database constraints.
  const u = teacherB.id;
  const insert = (type: string, size: number, hex: string) => raw.query(`insert into leave_attachments (request_id, file_name, content_type, byte_size, sha256, content, uploaded_by_user_id)
    values (${app.id}, 'x', '${type}', ${size}, '${"a".repeat(64)}', decode('${hex}', 'hex'), ${u})`);
  await assert.rejects(insert("text/html", 3, "010203"), Error, "type");
  await assert.rejects(insert("image/png", 4, "010203"), Error, "size equals content");
  await assert.rejects(insert("image/png", 0, ""), Error, "empty");
  await assert.rejects(raw.query(`update leave_attachments set removed_at=now(), removed_by_user_id=${u} where id=${target.id}`), Error, "removed files carry no content");
  await assert.rejects(raw.query(`update leave_attachments set removed_at=now() where id=${target.id}`), Error, "who removed it");
  await assert.rejects(raw.query("delete from leave_requests"), Error, "applications with files cannot be deleted");
  lines.push("The database refuses another content type, a size that differs from the content, an empty file, a removed file that keeps its bytes or lacks who removed it, and deleting an application that has files.");

  const after = await fingerprintDatabase(raw);
  for (const [name, value] of Object.entries(before.tables)) if (!CHANGING.has(name)) assert.deepEqual(after.tables[name], value, `${name} unchanged`);
  void manager;
  lines.push("Every table outside leave, attachments, audit and the synthetic accounts is byte-identical before and after.");
  report({ lines });
}

main().then(() => process.exit(0), (error) => { console.error(error); process.exit(1); });
