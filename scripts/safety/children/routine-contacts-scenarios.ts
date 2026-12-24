/** CON-01 child scenarios, through the real page and Server Action on a pinned disposable database. Spring 2027 follows Summer 2026. */
import assert from "node:assert/strict";
import { and, desc, eq, gt } from "drizzle-orm";
import { loadApp, RedirectSignal, report, signInAs } from "./controlled-runtime";
import { fingerprintDatabase } from "../fingerprint";
import { INJECTED_AUDIT_FAILURE, setAuditInsertFault } from "../faults";
import type { ActionResult } from "../../../src/lib/action-result";
import type { ContactRows } from "../../../src/lib/routine-contacts";

const { db } = loadApp<typeof import("../../../src/db")>("src/db/index.ts");
const s = loadApp<typeof import("../../../src/db/schema")>("src/db/schema.ts");
const { saveRoutineContactsAction } = loadApp<typeof import("../../../src/lib/routine-contacts-actions")>("src/lib/routine-contacts-actions.ts");
const { getRoutineContactsPage } = loadApp<typeof import("../../../src/lib/routine-contacts-store")>("src/lib/routine-contacts-store.ts");
const { getPublicationData } = loadApp<typeof import("../../../src/lib/data")>("src/lib/data.ts");
const { candidateFrom } = loadApp<typeof import("../../../src/lib/routine-publication")>("src/lib/routine-publication.ts");
const { getPublicationReview } = loadApp<typeof import("../../../src/lib/publication-review-data")>("src/lib/publication-review-data.ts");
const { submitRoutineRequestAction } = loadApp<typeof import("../../../src/lib/publication-review-actions")>("src/lib/publication-review-actions.ts");
const { draftRoutineSource, publishedRoutineSource } = loadApp<typeof import("../../../src/lib/routine-sources")>("src/lib/routine-sources.ts");
const { routineDays } = loadApp<typeof import("../../../src/lib/routine-projection")>("src/lib/routine-projection.ts");
const { getPublicRoutineData } = loadApp<typeof import("../../../src/lib/public-routine")>("src/lib/public-routine.ts");
const { setDayPlanAction, removeExceptionAction } = loadApp<typeof import("../../../src/lib/time-grid-actions")>("src/lib/time-grid-actions.ts");
const page = loadApp<typeof import("../../../src/app/(portal)/routine/contacts/page")>("src/app/(portal)/routine/contacts/page.tsx");
const client = (db as unknown as { $client: import("../database").Queryable }).$client;
const lines: string[] = [];

async function main() {
  signInAs("admin@example.invalid");
  const [spring] = await db.select().from(s.academicTerms).where(eq(s.academicTerms.status, "active"));
  const [summer] = await db.select().from(s.academicTerms).where(eq(s.academicTerms.status, "completed"));
  assert.ok(spring && summer);
  const cse = (await db.select().from(s.departments)).find((row) => row.code === "CSE")!, eee = (await db.select().from(s.departments)).find((row) => row.code === "EEE")!;
  const all = await db.select().from(s.batches), hsc = all.find((row) => row.stream === "HSC" && row.label === "22B")!, diploma = all.find((row) => row.stream === "DIPLOMA")!, left = all.find((row) => row.label === "21B")!;
  const people = await db.insert(s.portalUsers).values(["coordinator", "eee", "viewer", "approver"].map((name) => ({ email: `${name}@example.invalid`, displayName: `Synthetic ${name}`, status: "active" }))).returning();
  const [coordinator, otherDepartment, viewer, approver] = people;
  await db.insert(s.roleAssignments).values([
    { userId: coordinator.id, role: "routine_coordinator", departmentId: cse.id }, { userId: otherDepartment.id, role: "routine_coordinator", departmentId: eee.id },
    { userId: viewer.id, role: "read_only_viewer" }, { userId: approver.id, role: "department_approver", departmentId: cse.id },
  ]);
  const [lastAudit] = await db.select({ id: s.auditEvents.id }).from(s.auditEvents).orderBy(desc(s.auditEvents.id)).limit(1);
  const history = () => db.select().from(s.auditEvents).where(gt(s.auditEvents.id, lastAudit.id)).orderBy(s.auditEvents.id);
  const tables = async () => (await fingerprintDatabase(client)).tables;
  const unchanged = async (work: () => Promise<ActionResult>, kind: string) => {
    const before = await tables(), result = await work();
    assert.equal(result.outcome?.kind, kind, result.message);
    assert.deepEqual(await tables(), before, `${kind}: nothing may be written`);
    return result;
  };
  /** Opens the page's data and saves it with a change, as the form does. */
  const open = async () => { const data = await getRoutineContactsPage(); return { ...data, save: (rows: ContactRows, fingerprint = data.fingerprint) => saveRoutineContactsAction({ ...rows, fingerprint }, data.writeContext) }; };
  const printed = async () => {
    const candidate = candidateFrom(await getPublicationData());
    const { metadata, publicContacts } = candidate.snapshot;
    assert.deepEqual(publicContacts!.classRepresentatives, metadata.classRepresentatives, "the draft and the published page list the same people and numbers");
    assert.deepEqual(publicContacts!.queryContacts.map((row) => [row.fullName, row.phone ?? ""]), [...metadata.queryContacts].sort((a, b) => a.sortOrder - b.sortOrder).map((row) => [row.fullName, row.phone]), "in the order in which the sheet prints them");
    return { candidate, contacts: candidate.snapshot.publicContacts! };
  };

  // Who may use it.
  signInAs(coordinator.email);
  const first = await open();
  assert.deepEqual(first.batches.map((batch) => batch.id), [hsc.id, diploma.id], "only the batches of this term, in print order");
  assert.equal(first.earlier?.termName, "Summer 2026");
  assert.deepEqual(first.earlier.rows.representatives.map((row) => row.batchId), [hsc.id], "only people whose batch is in this term");
  assert.equal(first.earlier.rows.contacts.length, 1);
  assert.equal(first.openRequest, false);
  assert.ok(await page.default());
  const changedRows: ContactRows = { ...first.rows, representatives: first.rows.representatives.map((row) => row.batchId === diploma.id ? { ...row, fullName: "Synthetic Denied", phone: "+000-0000-0999", publishPhone: true } : row) };
  for (const [email, to] of [[null, /^\/login\?next=/], [viewer.email, /^\/forbidden$/], [approver.email, /^\/forbidden$/], [otherDepartment.email, /^\/forbidden$/]] as const) {
    signInAs(email);
    await assert.rejects(() => page.default(), (error: unknown) => error instanceof RedirectSignal && to.test(error.location));
    await unchanged(() => first.save(changedRows), "permission");
  }
  signInAs(coordinator.email);
  lines.push("AC-09: signed-out people, a viewer, an approver and another department's coordinator can neither open the page nor save.");

  // Refusals write nothing.
  await unchanged(() => first.save(first.rows), "success");
  const refused = await unchanged(() => first.save({
    representatives: [{ batchId: hsc.id, fullName: "", phone: "01000-000000", publishPhone: true }, { batchId: diploma.id, fullName: "Synthetic D", phone: "not a number", publishPhone: false }],
    contacts: [{ id: null, fullName: "Synthetic", designation: " ", phone: "", publishPhone: true }],
  }), "validation");
  assert.deepEqual(refused.outcome?.kind === "validation" && Object.keys(refused.outcome.fieldErrors).sort(), ["contact-0-designation", "contact-0-phone", `representative-${diploma.id}-phone`, `representative-${hsc.id}-fullName`].sort());
  const summerContact = (await db.select().from(s.departmentContacts).where(eq(s.departmentContacts.termId, summer.id)))[0];
  await unchanged(() => first.save({ ...first.rows, contacts: [{ ...first.rows.contacts[0], id: summerContact.id }] }), "stale");
  await unchanged(() => first.save({ ...first.rows, representatives: first.rows.representatives.slice(1) }), "stale");
  await unchanged(() => first.save({ ...first.rows, representatives: [...first.rows.representatives, { batchId: left.id, fullName: "Synthetic L", phone: "", publishPhone: false }] }), "stale");
  await unchanged(() => first.save(changedRows, "0".repeat(64)), "stale");
  await unchanged(() => saveRoutineContactsAction({ ...changedRows, fingerprint: first.fingerprint }), "stale");
  await unchanged(() => saveRoutineContactsAction({ ...changedRows, fingerprint: first.fingerprint }, { ...first.writeContext, generation: first.writeContext.generation - 1 || 99 }), "stale");
  for (const junk of [null, {}, { representatives: "x", contacts: [] }, { representatives: [null], contacts: [] }]) await unchanged(() => saveRoutineContactsAction(junk as never, first.writeContext), "validation");
  lines.push("AC-03, AC-09: missing and unsuitable values are named per field; another term's contact, a missing or foreign batch, an old page, an old term and unreadable input are refused. Nothing is written.");

  // A failure in the history undoes the whole save.
  const faultHandle = { exec: async (sql: string) => { if ("exec" in client) await (client as unknown as { exec: (sql: string) => Promise<unknown> }).exec(sql); else await client.query(sql); } };
  await setAuditInsertFault(faultHandle, false);
  const beforeFault = await tables();
  await setAuditInsertFault(faultHandle, true);
  try { await assert.rejects(() => first.save(changedRows), (error: unknown) => `${(error as Error).message} ${((error as { cause?: Error }).cause)?.message}`.includes(INJECTED_AUDIT_FAILURE)); }
  finally { await setAuditInsertFault(faultHandle, false); }
  assert.deepEqual(await tables(), beforeFault);

  // Nobody is entered: every batch prints "Not listed", the submission is warned but accepted.
  const published = await db.select().from(s.scheduleVersions).orderBy(s.scheduleVersions.id);
  assert.ok((await first.save({ representatives: first.rows.representatives.map((row) => ({ ...row, fullName: "", phone: "", publishPhone: false })), contacts: [] })).ok);
  assert.equal((await db.select().from(s.classRepresentatives).where(eq(s.classRepresentatives.termId, spring.id))).length, 0, "no empty entry is kept");
  assert.equal((await db.select().from(s.departmentContacts).where(eq(s.departmentContacts.termId, spring.id))).length, 0);
  // An entry of a batch that has left the term, as an older import could hold it.
  await db.insert(s.classRepresentatives).values({ termId: spring.id, batchId: left.id, fullName: "Synthetic Leaver", phone: "+000-0000-0777" });
  const none = await printed();
  assert.deepEqual(none.contacts.classRepresentatives.map((row) => [row.batchLabel, row.fullName]), [["22B", null], ["22B", null]]);
  assert.equal(JSON.stringify(none.candidate.snapshot).includes("Synthetic Leaver"), false);
  assert.deepEqual(none.candidate.publicContactsSummary.unlistedBatches, ["HSC-22B", "Diploma-22B"]);
  assert.equal(none.candidate.publicContactsSummary.queryContactCount, 0);
  await db.delete(s.classRepresentatives).where(and(eq(s.classRepresentatives.termId, spring.id), eq(s.classRepresentatives.batchId, left.id)));
  lines.push("AC-06: every batch of the term has a line, and an entry of a batch that has left is not printed; the draft and the published page agree.");
  assert.equal(none.candidate.blockers.length, 0, JSON.stringify(none.candidate.blockers));
  const sent = await submitRoutineRequestAction("Synthetic submission without contacts", first.writeContext);
  assert.ok(sent.ok, sent.message);
  signInAs(approver.email);
  const seen = await getPublicationReview();
  assert.equal(seen.open?.changed, false); assert.deepEqual(seen.draft?.publicContactsSummary.unlistedBatches, ["HSC-22B", "Diploma-22B"]);
  signInAs(coordinator.email);

  // Fill in from Summer, add, order: stored and printed as entered.
  const second = await open();
  assert.equal(second.openRequest, true);
  const rows: ContactRows = {
    representatives: second.rows.representatives.map((row) => second.earlier!.rows.representatives.find((old) => old.batchId === row.batchId) ?? { ...row, fullName: "  Synthetic   Diploma ", phone: "+000-0000-0301", publishPhone: false }),
    contacts: [{ id: null, fullName: "Synthetic Second", designation: "Head", phone: "+000-0000-0302", publishPhone: false }, ...second.earlier!.rows.contacts.map((row) => ({ ...row, id: null }))],
  };
  assert.ok((await second.save(rows)).ok);
  const entered = await printed();
  assert.deepEqual(entered.contacts.classRepresentatives.map((row) => [row.stream, row.fullName, row.phone]), [["HSC", "Synthetic Representative", "+000-0000-0101"], ["DIPLOMA", "Synthetic Diploma", null]]);
  assert.equal(/0301|0302/.test(JSON.stringify(entered.candidate.snapshot)), false, "an unticked number is nowhere in the version");
  assert.deepEqual(entered.contacts.queryContacts.map((row) => [row.fullName, row.phone]), [["Synthetic Second", null], ["Synthetic Coordinator", "+000-0000-0201"]]);
  assert.equal((await getPublicationReview()).open?.changed, true, "a change after submission needs a new submission");
  assert.deepEqual(await db.select().from(s.scheduleVersions).orderBy(s.scheduleVersions.id), published, "published versions never change");
  assert.deepEqual((await db.select().from(s.departmentContacts).where(eq(s.departmentContacts.termId, summer.id))), [summerContact], "the earlier term never changes");
  lines.push("AC-05, AC-07: only ticked numbers are public; a submission without contacts is accepted, both sides see which batches lack one, and a later change needs a new submission.");

  // Hidden stays hidden, order and removal, and two people at once.
  await db.update(s.classRepresentatives).set({ publishPhone: false }).where(eq(s.classRepresentatives.termId, summer.id));
  assert.equal((await open()).earlier!.rows.representatives[0].publishPhone, false, "an earlier 'hidden' is carried over");
  const third = await open(), [a, b] = third.rows.contacts;
  assert.ok((await third.save({ ...third.rows, contacts: [b, a] })).ok);
  assert.deepEqual((await printed()).contacts.queryContacts.map((row) => row.fullName), ["Synthetic Coordinator", "Synthetic Second"]);
  await unchanged(() => third.save({ ...third.rows, contacts: [] }), "stale");
  const race = await open(), added = (name: string) => race.save({ ...race.rows, contacts: [...race.rows.contacts, { id: null, fullName: name, designation: "Office", phone: "+000-0000-0401", publishPhone: true }] });
  const outcomes = await Promise.all([added("Synthetic Racer 1"), added("Synthetic Racer 2")]);
  assert.deepEqual(outcomes.map((result) => result.outcome?.kind).sort(), ["stale", "success"]);
  const after = await open();
  assert.equal(after.rows.contacts.length, 3);
  assert.ok((await after.save({ ...after.rows, contacts: after.rows.contacts.slice(1) })).ok);
  assert.equal((await open()).rows.contacts.length, 2);
  lines.push("AC-02, AC-04: contacts are added, ordered and removed; of two people saving at once, one is refused and no entry is lost or doubled.");

  const events = await history(), contactEvents = events.filter((event) => event.action.startsWith("routine_contact."));
  assert.deepEqual([...new Set(contactEvents.map((event) => event.action))].sort(), ["routine_contact.add", "routine_contact.change", "routine_contact.remove"]);
  assert.ok(contactEvents.every((event) => event.actorUserId === coordinator.id));
  assert.equal(/\d{4}-\d{4}/.test(JSON.stringify(contactEvents.map(({ before, after, detail }) => [before, after, detail]))), false, "no number in the history");
  assert.ok(contactEvents.some((event) => (event.detail as { phoneChanged?: boolean }).phoneChanged === true));
  lines.push(`AC-08: ${contactEvents.length} history entries with names and who changed them, and no number.`);

  // RUT-07: the routine and a new version list only the batches of the term; what is published stays as it was.
  const ids = (rows: readonly { id: number }[]) => rows.map((row) => row.id).sort((a, b) => a - b), ofTerm = ids([hsc, diploma]);
  const listed = async (state: string) => {
    const data = await getPublicationData(), snapshot = candidateFrom(data).snapshot;
    assert.deepEqual(ids(draftRoutineSource(data).batches), ofTerm, `${state}: the draft lists the batches of the term`);
    assert.deepEqual(ids(snapshot.batches), ofTerm, `${state}: a new version holds the batches of the term`);
    assert.deepEqual([routineDays(draftRoutineSource(data), "HSC"), routineDays({ timeGrid: snapshot.timeGrid!, meetings: snapshot.meetings }, "HSC")], [[0, 1, 2, 3], [0, 1, 2, 3]], `${state}: no extra day that only a batch outside the term would use`);
    assert.ok(data.timeGrid.dayPlans.some((plan) => plan.id === extraDay.id), `${state}: Days & periods still shows the exception`);
    assert.ok(data.batches.some((batch) => batch.id === left.id), `${state}: other pages still find the name of a batch that has left`);
    return { data, snapshot };
  };
  assert.equal(left.status, "active");
  // FIX-02 D-6: adding a NEW day exception for an active batch outside the active term is refused with zero writes, while existing copied exceptions remain editable/removable.
  const notInTerm = await unchanged(
    () => setDayPlanAction({ stream: "HSC", batchId: left.id, dayOfWeek: 4, patternId: null, hours: null, reason: "Out-of-term exception", expectedUpdatedAt: null, moveClasses: false }, first.writeContext),
    "validation",
  );
  assert.match(notInTerm.message, /not in the active term/);
  // Copying another term's periods brings such exceptions along: an extra Thursday that only the batch that has left would use.
  const [pattern] = await db.select().from(s.periodPatterns).where(eq(s.periodPatterns.termId, spring.id));
  const [extraDay] = await db.insert(s.dayPlans).values({ termId: spring.id, stream: "HSC", batchId: left.id, dayOfWeek: 5, patternId: pattern.id, reason: "Synthetic extra day" }).returning();
  const { data: heldBack, snapshot } = await listed("held back");
  // Existing copied exception for a batch outside the term can still be edited and removed later.
  const editedOld = await setDayPlanAction({
    stream: "HSC", batchId: left.id, dayOfWeek: 5, patternId: pattern.id, hours: { start: 540, end: 810 },
    reason: "Updated copied exception", expectedUpdatedAt: extraDay.updatedAt.toISOString(), moveClasses: false,
  }, first.writeContext);
  assert.equal(editedOld.ok, true, editedOld.message);
  const updatedExtra = (await db.select().from(s.dayPlans).where(eq(s.dayPlans.id, extraDay.id)))[0];
  const older = heldBack.batches.map(({ id, stream, label, semester, studentCount, sortOrder, countStatus }) => ({ id, stream, label, semester, studentCount, sortOrder, countStatus }));
  assert.equal(older.length, 3);
  await db.insert(s.scheduleVersions).values({ termId: spring.id, versionNumber: 1, state: "published", effectiveFrom: spring.effectiveFrom, publishedAt: new Date(), publishedBy: "Synthetic", changeSummary: "Synthetic version from before RUT-07", snapshot: { ...snapshot, versionNumber: 1, batches: older } });
  await db.update(s.batches).set({ status: "graduated" }).where(eq(s.batches.id, left.id));
  const { data: graduated } = await listed("graduated");
  assert.deepEqual(publishedRoutineSource(graduated)!.batches, older, "a published version keeps the batches it was published with");
  assert.deepEqual((await getPublicRoutineData())!.source!.batches, older, "also on the public page");
  assert.equal((await removeExceptionAction(updatedExtra.id, updatedExtra.updatedAt.toISOString(), first.writeContext)).ok, true, "copied exception for departed batch can still be removed");
  lines.push("RUT-07 & FIX-02 D-6: a held-back and a graduated batch are neither in the draft nor in a new version, adding a new day exception for an out-of-term active batch is refused, copied exceptions stay editable/removable without adding routine days, and older published versions keep their batches.");
  report({ lines });
}
main().then(() => process.exit(0), (error) => { console.error(error); process.exit(1); });
