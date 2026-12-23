/**
 * TERM-01: every step of preparing the next term, with the portal's own actions, on a disposable copy only.
 * Started by scripts/rehearse-next-term.ts. Prints totals and course codes, never names or numbers of people.
 */
import assert from "node:assert/strict";
import { eq, sql } from "drizzle-orm";
import type { ActionResult } from "../../../src/lib/action-result";
import type { NextTermFacts } from "../next-term-facts";
import { loadApp, signInAs } from "./controlled-runtime";

const { db } = loadApp<typeof import("../../../src/db")>("src/db/index.ts");
const s = loadApp<typeof import("../../../src/db/schema")>("src/db/schema.ts");
const { requireActor } = loadApp<typeof import("../../../src/lib/auth")>("src/lib/auth/index.ts");
const { captureActiveContext } = loadApp<typeof import("../../../src/lib/term-context")>("src/lib/term-context.ts");
const terms = loadApp<typeof import("../../../src/lib/term-actions")>("src/lib/term-actions.ts");
const termData = loadApp<typeof import("../../../src/lib/term-data")>("src/lib/term-data.ts");
const { prepareRolloverAction } = loadApp<typeof import("../../../src/lib/rollover-actions")>("src/lib/rollover-actions.ts");
const { getRolloverWorkspace } = loadApp<typeof import("../../../src/lib/rollover-data")>("src/lib/rollover-data.ts");
const { saveBatchAction } = loadApp<typeof import("../../../src/lib/batch-actions")>("src/lib/batch-actions.ts");
const { getBatchDetail } = loadApp<typeof import("../../../src/lib/batch-data")>("src/lib/batch-data.ts");
const { changeOfferingsAction } = loadApp<typeof import("../../../src/lib/offering-actions")>("src/lib/offering-actions.ts");
const { termOfferings } = loadApp<typeof import("../../../src/lib/offering-store")>("src/lib/offering-store.ts");
const { startClassGroupsAction } = loadApp<typeof import("../../../src/lib/class-group-actions")>("src/lib/class-group-actions.ts");
const { getClassGroupStartReview } = loadApp<typeof import("../../../src/lib/class-group-start-store")>("src/lib/class-group-start-store.ts");
const { getCarryPage } = loadApp<typeof import("../../../src/lib/routine-carry-store")>("src/lib/routine-carry-store.ts");
const { carryClassTimesAction } = loadApp<typeof import("../../../src/lib/routine-carry-actions")>("src/lib/routine-carry-actions.ts");
const { getSuggestionPage } = loadApp<typeof import("../../../src/lib/routine-suggestion-store")>("src/lib/routine-suggestion-store.ts");
const { placeSuggestionsAction } = loadApp<typeof import("../../../src/lib/routine-suggestion-actions")>("src/lib/routine-suggestion-actions.ts");
const { getPortalData } = loadApp<typeof import("../../../src/lib/data")>("src/lib/data.ts");
const { analyzeSchedule } = loadApp<typeof import("../../../src/lib/conflicts")>("src/lib/conflicts.ts");

const reason = "Rehearsal on a copy";
const say = (step: number, name: string, totals: Record<string, unknown> = {}) => console.log(JSON.stringify({ step, name, ...totals }));
const form = (values: Record<string, unknown>, lists: Record<string, Array<string | number>> = {}) => {
  const data = new FormData();
  for (const [key, value] of Object.entries(values)) data.set(key, String(value));
  for (const [key, items] of Object.entries(lists)) for (const item of items) data.append(key, String(item));
  return data;
};
/** The portal's own answer decides whether a step worked; the first refusal ends the rehearsal. */
function done(step: string, result: ActionResult): number {
  if (!result.ok) throw new Error(`${step}: ${result.message}`);
  return result.outcome?.kind === "success" ? result.outcome.entityId ?? 0 : 0;
}

/** Every stored row as a fingerprint, so any change to what existed before is noticed. */
async function rows(): Promise<Map<string, string[]>> {
  const names = (await db.execute<{ name: string }>(sql`select relname as name from pg_class where relnamespace = 'public'::regnamespace and relkind = 'r' order by 1`)).rows;
  const found = new Map<string, string[]>();
  for (const { name } of names) found.set(name, (await db.execute<{ hash: string }>(sql`select md5(t::text) as hash from ${sql.identifier(name)} t`)).rows.map((row) => row.hash));
  return found;
}
function changedRows(before: Map<string, string[]>, after: Map<string, string[]>): Record<string, number> {
  const changed: Record<string, number> = {};
  for (const [table, hashes] of before) {
    const now = new Set(after.get(table)), gone = hashes.filter((hash) => !now.has(hash)).length;
    if (gone) changed[table] = gone;
  }
  return changed;
}

async function main() {
  const { facts, skipBatches } = JSON.parse(process.argv[2]) as { facts: NextTermFacts; skipBatches: boolean };
  // A temporary administrator that exists only in this copy.
  const email = "rehearsal-administrator@example.invalid";
  const [user] = await db.insert(s.portalUsers).values({ email, displayName: "Rehearsal", status: "active" }).returning();
  await db.insert(s.roleAssignments).values({ userId: user.id, role: "system_administrator", departmentId: null, activeFrom: new Date(Date.now() - 86_400_000) });
  signInAs(email);
  const before = await rows(), { term: source } = await captureActiveContext();

  const target = done("Create the term", await terms.createTermAction(null, form({ name: facts.name, academicYear: facts.academicYear, startDate: facts.startDate, endDate: facts.endDate, effectiveFrom: facts.effectiveFrom ?? "" })));
  say(1, "Term created");
  done("Save the policy", await terms.saveStartingPolicyAction(null, form({ termId: target, revision: 1, ...facts.policy })));
  say(2, "Policy saved");

  const activate = async () => {
    const evidence = (await termData.activationEvidence(target))!;
    done("Activate the term", await terms.activateTermAction(null, form({ termId: target, revision: evidence.target.term.revision, generation: evidence.context.generation, previousActiveId: evidence.active?.term.id ?? "", fingerprint: evidence.fingerprint, reason, acknowledge: "on" })));
    return evidence.target.counts.placements;
  };
  if (skipBatches) await activate();

  const workspace = (await getRolloverWorkspace(target, source.id))!;
  const label = (batch: { stream: string; label: string }) => `${batch.stream}-${batch.label}`;
  const known = new Set(workspace.cohorts.map(label));
  for (const name of Object.keys(facts.batches)) if (!known.has(name)) throw new Error(`Move the batches up: ${name} has no semester in the earlier term.`);
  const graduating = workspace.cohorts.filter((batch) => facts.batches[label(batch)] === "graduate");
  const carried = workspace.commitments.filter((row) => !row.exclusion);
  const plan = {
    sourceId: source.id, targetId: target, cloneGrid: "on", reason,
    commitments: JSON.stringify(carried.map((row) => ({ id: row.id, effectiveFrom: "", effectiveTo: "" }))),
    choices: JSON.stringify(workspace.cohorts.filter((batch) => batch.status === "active").map((batch) => {
      const choice = facts.batches[label(batch)];
      if (!choice && batch.semester === 8) throw new Error(`Move the batches up: ${label(batch)} is in semester 8. The facts must say repeat, hold or graduate.`);
      const disposition = choice === "graduate" ? "hold" : choice ?? "progress";
      return { batchId: batch.id, disposition, carryCount: true, reason: disposition === "hold" ? reason : "", graduateConfirmed: false };
    })),
  };
  const preview = await prepareRolloverAction(null, form({ ...plan, command: "preview" }));
  done("Review the batches", preview);
  const { decisions } = preview.review!;
  done("Move the batches up", await prepareRolloverAction(null, form({ ...plan, command: "commit", fingerprint: preview.review!.fingerprint, confirmation: preview.review!.targetIdentity, acknowledge: "on" })));
  say(3, "Batches moved up", { moved: decisions.filter((row) => row.disposition === "progress").length, repeating: decisions.filter((row) => row.disposition === "repeat").length, held: decisions.filter((row) => row.disposition === "hold").length, reservations: carried.length, reservationsLeftOut: workspace.commitments.length - carried.length });

  say(4, "Term activated", { batches: await activate() });

  for (const name of facts.newBatches) {
    const at = name.indexOf("-"), sortOrder = 1 + Math.max(...(await db.select({ order: s.batches.sortOrder }).from(s.batches)).map((row) => row.order));
    const id = done(`Add ${name}`, await saveBatchAction(null, form({ command: "identity", stream: name.slice(0, at), label: name.slice(at + 1), intake: "", sortOrder, reason })));
    const { term, writeContext } = await captureActiveContext();
    assert.equal(term.id, target);
    done(`Place ${name}`, await saveBatchAction(null, form({ command: "placement", batchId: id, revision: (await getBatchDetail(String(id)))!.record.revision, semester: 1, reason, _activeTermId: term.id, _termGeneration: writeContext.generation })));
  }
  say(5, "New batches added", { added: facts.newBatches.length });
  for (const batch of graduating) {
    const detail = (await getBatchDetail(String(batch.id)))!;
    done(`Graduate ${label(batch)}`, await saveBatchAction(null, form({ command: "graduate", batchId: batch.id, revision: detail.record.revision, generation: detail.generation, fingerprint: detail.lifecycleFingerprints.graduate, confirmation: label(batch), acknowledge: "on", reason })));
  }
  say(6, "Finished batches graduated", { graduated: graduating.length });

  const offerings = (await termOfferings(db, target))!;
  const pick = offerings.cohorts.flatMap((cohort) => cohort.proposal.filter((item) => item.selectable).map((item) => `${cohort.batchId}:${item.courseId}`));
  done("Start the courses", await changeOfferingsAction(null, form({ command: "start", termId: target, sourceId: source.id, fingerprint: offerings.startFingerprint, reason }, { pick })));
  say(7, "Courses started", { offerings: pick.length, batchesWithoutCourses: offerings.cohorts.filter((cohort) => !cohort.proposal.some((item) => item.selectable)).length });

  const groups = (await getClassGroupStartReview(db, target, source.id))!.review!, chosen = groups.rows.filter((row) => row.selectable), outside = chosen.filter((row) => row.outsideAudience !== null);
  done("Start the class groups", await startClassGroupsAction(form({ termId: target, sourceId: source.id, fingerprint: groups.fingerprint, reason }, { group: chosen.map((row) => row.sourceGroupId), outside: outside.map((row) => row.sourceGroupId) })));
  say(8, "Class groups started", { groups: chosen.length, withOutsideStudents: outside.length, leftForYou: groups.rows.filter((row) => !row.selectable).map((row) => row.course.code).sort() });

  const actor = await requireActor(), copy = await getCarryPage(actor, source.id), review = copy.review!;
  if (review.ready.length) done("Copy the class times", await carryClassTimesAction({ sourceTermId: source.id, fingerprint: review.fingerprint, reason, classIds: review.ready }, copy.writeContext));
  say(9, "Class times copied", { earlierClasses: review.rows.length, copied: review.ready.length, clashesToDecide: review.choices.length });

  const suggested = await getSuggestionPage(actor), keys = suggested.plan.suggestions.map((item) => item.key);
  if (keys.length) done("Place the suggestions", await placeSuggestionsAction({ fingerprint: suggested.fingerprint, reason, keys }, suggested.writeContext));
  say(10, "Suggestions placed", { placed: keys.length, notPlaced: suggested.plan.skipped.map((item) => `${item.courseCode}: ${item.count}`) });

  const data = await getPortalData(), issues = analyzeSchedule({ meetings: data.meetings, externals: data.externals, breaks: data.breaks, windows: data.windows, grid: data.timeGrid });
  const blockers = issues.filter((issue) => issue.severity === "blocker").length;
  say(12, "Validation", { batches: (await db.select({ id: s.batchTermPlacements.id }).from(s.batchTermPlacements).where(eq(s.batchTermPlacements.termId, target))).length, classes: data.meetings.length, blockers });
  if (blockers) throw new Error("Validation lists blockers.");

  const changed = changedRows(before, await rows());
  const expected: Record<string, number> = { academic_terms: 1, term_context: 1, ...(graduating.length ? { batches: graduating.length } : {}) };
  say(13, "Records that existed before", { changed });
  // A room or teacher that is used for the first time stops being a deletable draft; nothing else may change.
  for (const [table, count] of Object.entries(changed)) if (table !== "rooms" && table !== "teachers" && expected[table] !== count) throw new Error(`Earlier records changed in ${table}.`);
  await (db as unknown as { $client: { close(): Promise<void> } }).$client.close();
}
main().then(() => process.exit(0)).catch((error) => { console.error(`Stopped at: ${(error as Error).message}`); process.exit(1); });
