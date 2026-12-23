/**
 * RUT-06A review data: prepares and activates a new term from the Summer 2026
 * source with the portal's own actions, then reports what the copy page offers.
 * Runs only against the disposable directory that review-routine-carry.ts pins.
 */
import assert from "node:assert/strict";
import { eq } from "drizzle-orm";
import { loadApp, report, signInAs } from "./controlled-runtime";

const { db } = loadApp<typeof import("../../../src/db")>("src/db/index.ts");
const s = loadApp<typeof import("../../../src/db/schema")>("src/db/schema.ts");
const { prepareRolloverAction } = loadApp<typeof import("../../../src/lib/rollover-actions")>("src/lib/rollover-actions.ts");
const { changeOfferingsAction } = loadApp<typeof import("../../../src/lib/offering-actions")>("src/lib/offering-actions.ts");
const { termOfferings } = loadApp<typeof import("../../../src/lib/offering-store")>("src/lib/offering-store.ts");
const { startClassGroupsAction } = loadApp<typeof import("../../../src/lib/class-group-actions")>("src/lib/class-group-actions.ts");
const { getClassGroupStartReview } = loadApp<typeof import("../../../src/lib/class-group-start-store")>("src/lib/class-group-start-store.ts");
const { activateTermAction } = loadApp<typeof import("../../../src/lib/term-actions")>("src/lib/term-actions.ts");
const { activationEvidence } = loadApp<typeof import("../../../src/lib/term-data")>("src/lib/term-data.ts");
const { getCarryPage } = loadApp<typeof import("../../../src/lib/routine-carry-store")>("src/lib/routine-carry-store.ts");
const { requireActor } = loadApp<typeof import("../../../src/lib/auth")>("src/lib/auth/index.ts");

const form = (values: Record<string, unknown>, lists: Record<string, Array<string | number>> = {}) => {
  const data = new FormData();
  for (const [key, value] of Object.entries(values)) data.set(key, String(value));
  for (const [key, items] of Object.entries(lists)) for (const item of items) data.append(key, String(item));
  return data;
};

async function main() {
  const tokens = JSON.parse(process.argv[2]) as Record<string, string>;
  const [cse] = await db.select().from(s.departments).where(eq(s.departments.code, "CSE"));
  const add = async (key: string, name: string, role: string, departmentId: number | null) => {
    const email = `rut06a-${key}@example.invalid`;
    await db.insert(s.authUser).values({ id: `rut06a-${key}`, name, email, emailVerified: true });
    await db.insert(s.authSession).values({ id: `rut06a-session-${key}`, token: tokens[key], userId: `rut06a-${key}`, expiresAt: new Date(Date.now() + 86_400_000 * 7) });
    const [user] = await db.insert(s.portalUsers).values({ email, displayName: name, status: "active" }).returning();
    await db.insert(s.roleAssignments).values({ userId: user.id, role, departmentId, activeFrom: new Date("2026-01-01T00:00:00Z") });
    return email;
  };
  const admin = await add("admin", "Review Administrator", "system_administrator", null);
  await add("viewer", "Review Viewer", "read_only_viewer", cse.id);
  signInAs(admin);

  const [source] = await db.select().from(s.academicTerms);
  const [target] = await db.insert(s.academicTerms).values({ name: "Review Term", academicYear: 2027, startDate: "2027-01-01", endDate: "2027-06-30", status: "draft", managedSetup: true }).returning();
  const [policy] = await db.select().from(s.academicPolicies).where(eq(s.academicPolicies.termId, source.id));
  await db.insert(s.academicPolicies).values({ ...policy, id: undefined, termId: target.id });
  const placements = await db.select().from(s.batchTermPlacements).where(eq(s.batchTermPlacements.termId, source.id));
  const plan = {
    sourceId: source.id, targetId: target.id, cloneGrid: "on", reason: "Review data",
    choices: JSON.stringify(placements.map((row) => ({ batchId: row.batchId, disposition: row.semester === 8 ? "hold" : "progress", carryCount: false, reason: row.semester === 8 ? "Review data" : "", graduateConfirmed: false }))),
  };
  const preview = await prepareRolloverAction(null, form({ ...plan, command: "preview" }));
  assert.ok(preview.review, preview.message);
  const prepared = await prepareRolloverAction(null, form({ ...plan, command: "commit", fingerprint: preview.review.fingerprint, confirmation: "Review Term · 2027", acknowledge: "on" }));
  assert.ok(prepared.ok, prepared.message);
  for (const [stream, label] of [["HSC", "30B"], ["DIPLOMA", "24B"]]) {
    const [batch] = await db.insert(s.batches).values({ stream, label, sortOrder: 101 }).returning();
    await db.insert(s.batchTermPlacements).values({ batchId: batch.id, termId: target.id, semester: 1 });
  }
  const offerings = (await termOfferings(db, target.id))!;
  const pick = offerings.cohorts.flatMap((cohort) => cohort.proposal.filter((item) => item.selectable).map((item) => `${cohort.batchId}:${item.courseId}`));
  const offered = await changeOfferingsAction(null, form({ command: "start", termId: target.id, sourceId: source.id, fingerprint: offerings.startFingerprint, reason: "Review data" }, { pick }));
  assert.ok(offered.ok, offered.message);
  const groups = (await getClassGroupStartReview(db, target.id, source.id))!.review!;
  // "no-groups": the term stays a draft without class groups, for the class-group page (CRS-01E).
  if (process.argv[3] === "no-groups") {
    report({ groups: groups.rows.length, targetTermId: target.id });
    await (db as unknown as { $client: { close(): Promise<void> } }).$client.close();
    return;
  }
  const chosen = groups.rows.filter((row) => row.selectable);
  const started = await startClassGroupsAction(form({ termId: target.id, sourceId: source.id, fingerprint: groups.fingerprint, reason: "Review data" },
    { group: chosen.map((row) => row.sourceGroupId), outside: chosen.filter((row) => row.outsideAudience !== null).map((row) => row.sourceGroupId) }));
  assert.ok(started.ok, started.message);
  const evidence = (await activationEvidence(target.id))!;
  const activated = await activateTermAction(null, form({ termId: target.id, revision: evidence.target.term.revision, generation: evidence.context.generation, previousActiveId: source.id, fingerprint: evidence.fingerprint, reason: "Review data", acknowledge: "on" }));
  assert.ok(activated.ok, activated.message);

  const page = await getCarryPage(await requireActor(), null), review = page.review!;
  const skipped: Record<string, number> = {};
  for (const item of review.skipped) skipped[item.reason] = (skipped[item.reason] ?? 0) + 1;
  report({
    groups: groups.rows.length, started: chosen.length, withOutside: chosen.filter((row) => row.outsideAudience !== null).length,
    classes: review.rows.length, ready: review.ready.length, pairs: review.choices.map((choice) => choice.ids.length), blocked: review.blocked.length, skipped,
    withoutTeacher: review.skipped.filter((item) => item.reason === "teacher").map((item) => { const row = review.rows.find((other) => other.id === item.id)!; return `${row.course} ${row.audience}: ${item.detail}`; }),
    targetTermId: target.id, teachersChanged: review.rows.filter((row) => row.previousTeachers !== null).length,
  });
  await (db as unknown as { $client: { close(): Promise<void> } }).$client.close();
}
main().then(() => process.exit(0)).catch((error) => { console.error(error); process.exit(1); });
