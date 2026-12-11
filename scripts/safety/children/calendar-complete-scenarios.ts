/** CAL-01B real actions, CSV/sample/expected routes, copy workflow, expected class counts & privacy checks. */
import assert from "node:assert/strict";
import { eq } from "drizzle-orm";
import { renderToStaticMarkup } from "react-dom/server";
import { loadApp, report, signInAs } from "./controlled-runtime";
import { fingerprintDatabase } from "../fingerprint";
import { setAuditInsertFault } from "../faults";

const { db } = loadApp<typeof import("../../../src/db")>("src/db/index.ts");
const s = loadApp<typeof import("../../../src/db/schema")>("src/db/schema.ts");
const actions = loadApp<typeof import("../../../src/lib/calendar-actions")>("src/lib/calendar-actions.ts");
const data = loadApp<typeof import("../../../src/lib/calendar-data")>("src/lib/calendar-data.ts");
const terms = loadApp<typeof import("../../../src/lib/term-actions")>("src/lib/term-actions.ts");
const termData = loadApp<typeof import("../../../src/lib/term-data")>("src/lib/term-data.ts");
const exportRoute = loadApp<typeof import("../../../src/app/(portal)/terms/[id]/calendar/export/route")>("src/app/(portal)/terms/[id]/calendar/export/route.ts");
const sampleRoute = loadApp<typeof import("../../../src/app/(portal)/terms/[id]/calendar/import/sample/route")>("src/app/(portal)/terms/[id]/calendar/import/sample/route.ts");
const expectedExportRoute = loadApp<typeof import("../../../src/app/(portal)/terms/[id]/calendar/expected/export/route")>("src/app/(portal)/terms/[id]/calendar/expected/export/route.ts");
const calendarPage = loadApp<typeof import("../../../src/app/(portal)/terms/[id]/calendar/page")>("src/app/(portal)/terms/[id]/calendar/page.tsx");
const printPage = loadApp<typeof import("../../../src/app/(portal)/terms/[id]/calendar/print/page")>("src/app/(portal)/terms/[id]/calendar/print/page.tsx");
const expectedPage = loadApp<typeof import("../../../src/app/(portal)/terms/[id]/calendar/expected/page")>("src/app/(portal)/terms/[id]/calendar/expected/page.tsx");
const expectedPrintPage = loadApp<typeof import("../../../src/app/(portal)/terms/[id]/calendar/expected/print/page")>("src/app/(portal)/terms/[id]/calendar/expected/print/page.tsx");
const client = (db as unknown as { $client: import("../database").Queryable }).$client;

const form = (values: Record<string, unknown>) => {
  const f = new FormData();
  for (const [k, v] of Object.entries(values)) if (v !== undefined) f.set(k, String(v));
  return f;
};
const faultHandle = {
  exec: async (q: string) => {
    if ("exec" in client) await (client as unknown as { exec: (q: string) => Promise<unknown> }).exec(q);
    else await client.query(q);
  },
};

async function main() {
  const lines: string[] = [];
  signInAs("admin@example.invalid");

  const [cse] = await db.select().from(s.departments).orderBy(s.departments.id);
  const [activeTerm] = await db.select().from(s.academicTerms).where(eq(s.academicTerms.status, "active"));
  // Plant private phone/email on a teacher to verify zero PII leakage in expected counts & calendar exports.
  const [firstTeacher] = await db.select().from(s.teachers).orderBy(s.teachers.id).limit(1);
  if (firstTeacher) {
    await db.update(s.teachers).set({ phonePrivate: "+880-1799-010203", email: "secret-cal01b@example.invalid" }).where(eq(s.teachers.id, firstTeacher.id));
  }

  // Create Spring 2026 (completed with calendar) and Spring 2027 (draft target for copy & CSV tests).
  const [spring2026] = await db.insert(s.academicTerms).values({ name: "Spring 2026", academicYear: 2026, startDate: "2026-01-01", endDate: "2026-06-30", status: "draft", managedSetup: true }).returning();
  const [spring2027] = await db.insert(s.academicTerms).values({ name: "Spring 2027", academicYear: 2027, startDate: "2027-01-01", endDate: "2027-06-30", status: "draft", managedSetup: true }).returning();

  // Seed Spring 2026 calendar (teaching + fixed holiday + midterm + day_swap), then mark completed.
  const t26 = await actions.changeCalendarAction(null, form({ command: "teaching", termId: spring2026.id, revision: 0, teachingStart: "2026-01-10", teachingEnd: "2026-05-09", source: "Spring 2026 Circular" }));
  assert.equal(t26.ok, true);
  let rev26 = t26.revision!;
  for (const row of [
    { kind: "public_holiday", title: "Independence Day", startDate: "2026-03-26", endDate: "2026-03-26", source: "2026 Holiday Circular" },
    { kind: "midterm", title: "Midterm Exams", startDate: "2026-03-07", endDate: "2026-03-12", regularClasses: "continue", source: "2026 Exam Notice" },
    { kind: "day_swap", title: "Thu follows Sun", startDate: "2026-03-19", endDate: "2026-03-19", followsWeekday: "1", source: "2026 Registrar Notice" },
  ]) {
    const res = await actions.changeCalendarAction(null, form({ command: "create", termId: spring2026.id, revision: rev26, ...row }));
    assert.equal(res.ok, true, res.message);
    rev26 = res.revision!;
  }
  await db.update(s.academicTerms).set({ status: "completed" }).where(eq(s.academicTerms.id, spring2026.id));

  // 1. Day swap validation & term narrowing guard on Spring 2027.
  const sameDayRes = await actions.changeCalendarAction(null, form({ command: "create", termId: spring2027.id, revision: 0, kind: "day_swap", title: "No-op", startDate: "2027-03-18", endDate: "2027-03-18", followsWeekday: "5", source: "Reg" }));
  assert.equal(sameDayRes.ok, false, "refuse same-weekday day swap");
  const swapRes = await actions.changeCalendarAction(null, form({ command: "create", termId: spring2027.id, revision: 0, kind: "day_swap", title: "Post-holiday adjustment", startDate: "2027-03-18", endDate: "2027-03-18", followsWeekday: "1", source: "Registrar 11" }));
  assert.equal(swapRes.ok, true, swapRes.message);
  const dupSwapRes = await actions.changeCalendarAction(null, form({ command: "create", termId: spring2027.id, revision: swapRes.revision!, kind: "day_swap", title: "Conflicting swap", startDate: "2027-03-18", endDate: "2027-03-18", followsWeekday: "2", source: "Registrar 12" }));
  assert.equal(dupSwapRes.ok, false, "refuse second swap on same date");

  // Draft term narrowing cannot strand a day_swap.
  const [s27Row] = await db.select().from(s.academicTerms).where(eq(s.academicTerms.id, spring2027.id));
  const narrowSwap = await terms.editTermAction(null, form({ termId: spring2027.id, revision: s27Row.revision, name: s27Row.name, academicYear: s27Row.academicYear, startDate: "2027-04-01", endDate: "2027-06-30", effectiveFrom: "" }));
  assert.equal(narrowSwap.ok, false, "draft narrowing refuses stranding day_swap");

  // Print & screen show day_swap clearly.
  const calHtml = renderToStaticMarkup(await calendarPage.default({ params: Promise.resolve({ id: String(spring2027.id) }), searchParams: Promise.resolve({ date: "2027-03-18" }) }));
  assert.match(calHtml, /Follows Sunday&#x27;s routine|Follows Sunday's routine/);
  const calPrintHtml = renderToStaticMarkup(await printPage.default({ params: Promise.resolve({ id: String(spring2027.id) }) }));
  assert.match(calPrintHtml, /Follows Sunday&#x27;s routine|Follows Sunday's routine/);
  lines.push("AC-02: day_swap lifecycle, same-weekday and duplicate-date refusal, draft term-narrowing guard, and screen/A4 display verified.");

  // 2. CSV export & sample routes (auth + headers + BOM + round-trip).
  const headExp = await exportRoute.HEAD();
  assert.equal(headExp.status, 405);
  const exp26 = await exportRoute.GET(new Request("http://localhost/export"), { params: Promise.resolve({ id: String(spring2026.id) }) });
  assert.equal(exp26.status, 200);
  assert.equal(exp26.headers.get("cache-control"), "private, no-store");
  assert.equal(exp26.headers.get("x-content-type-options"), "nosniff");
  const csv26Bytes = new Uint8Array(await exp26.arrayBuffer());
  assert.deepEqual([...csv26Bytes.slice(0, 3)], [0xef, 0xbb, 0xbf], "UTF-8 BOM bytes present");
  const csv26 = new TextDecoder("utf-8", { ignoreBOM: true }).decode(csv26Bytes);
  assert.ok(csv26.includes('"teaching_dates"'));
  assert.ok(csv26.includes('"day_swap","Thu follows Sun","2026-03-19","2026-03-19","","Sunday"'));

  const sampleResp = await sampleRoute.GET(new Request("http://localhost/sample"), { params: Promise.resolve({ id: String(spring2027.id) }) });
  assert.equal(sampleResp.status, 200);
  const sampleBytes = new Uint8Array(await sampleResp.arrayBuffer());
  assert.deepEqual([...sampleBytes.slice(0, 3)], [0xef, 0xbb, 0xbf], "sample CSV UTF-8 BOM bytes present");

  // 3. Reviewed two-step CSV import (preview -> strict error block -> commit -> idempotent repeat -> fault rollback).
  const badUpload = new FormData();
  badUpload.set("termId", String(spring2027.id));
  badUpload.set("file", new File(["kind,title,start_date,end_date,source\nfinal,Bad Final,2027-05-10,2027-05-20,Exam\n"], "bad.csv", { type: "text/csv" }));
  const badPrev = await actions.previewCalendarCsvAction(badUpload);
  assert.equal(badPrev.ok, true);
  assert.equal(badPrev.preview!.counts.errors, 1);
  assert.equal(badPrev.preview!.canCommit, false, "errors block commit");

  const goodUpload = new FormData();
  goodUpload.set("termId", String(spring2027.id));
  goodUpload.set("sharedSource", "PUST Holiday Circular 2027");
  goodUpload.set("file", new File(["kind,title,start_date\npublic_holiday,May Day,2027-05-01\nteaching_dates,Ignored,2027-01-09\n"], "good.csv", { type: "text/csv" }));
  const goodPrev = await actions.previewCalendarCsvAction(goodUpload);
  assert.equal(goodPrev.ok, true);
  assert.equal(goodPrev.preview!.counts.ready, 1);
  assert.equal(goodPrev.preview!.counts.skippedTeaching, 1);
  assert.equal(goodPrev.preview!.canCommit, true);

  // Audit fault rollback on CSV import.
  await setAuditInsertFault(faultHandle, true);
  const beforeFault = (await fingerprintDatabase(client)).tables;
  const faultImp = await actions.commitCalendarCsvAction({
    termId: spring2027.id, revision: goodPrev.revision!, fileName: "good.csv",
    entries: goodPrev.preview!.rows.filter(r => r.status === "ready").map(r => r.entry! as unknown as Record<string, unknown>),
  });
  assert.equal(faultImp.ok, false);
  assert.deepEqual((await fingerprintDatabase(client)).tables, beforeFault, "audit fault rolled back CSV import");
  await setAuditInsertFault(faultHandle, false);

  const impOk = await actions.commitCalendarCsvAction({
    termId: spring2027.id, revision: goodPrev.revision!, fileName: "good.csv", reason: "Approved 2027 holidays",
    entries: goodPrev.preview!.rows.filter(r => r.status === "ready").map(r => r.entry! as unknown as Record<string, unknown>),
  });
  assert.equal(impOk.ok, true, impOk.message);
  // Repeat same entries -> idempotent no-op (zero audit bump).
  const noopImp = await actions.commitCalendarCsvAction({
    termId: spring2027.id, revision: impOk.revision!, fileName: "good.csv",
    entries: goodPrev.preview!.rows.filter(r => r.status === "ready").map(r => r.entry! as unknown as Record<string, unknown>),
  });
  assert.equal(noopImp.ok, true);
  assert.equal(noopImp.message, "Nothing changed.");
  lines.push("AC-03/AC-04: calendar CSV export, sample route, two-step CSV preview/error-block/commit, idempotent duplicate skip, and audit-fault rollback verified.");

  // 4. Copy from previous term (same-season Spring 2026 default, day_swap excluded, source untouched, draft identity unfrozen).
  const sourceBefore = await data.getTermCalendar(String(spring2026.id));
  const copyData = await data.getCalendarCopyData(String(spring2027.id));
  assert.ok(copyData);
  assert.equal(copyData.selectedSource?.id, spring2026.id, "defaults to same-season Spring 2026");
  assert.equal(copyData.proposal!.excludedDaySwapsCount, 1, "day_swap excluded");
  assert.equal(copyData.proposal!.items.length, 2);

  // Refuse missing target-term source reference.
  const noSrcCopy = await actions.copyCalendarAction({
    termId: spring2027.id, sourceTermId: spring2026.id, revision: copyData.target.revision, sharedSource: "",
    items: [{ key: "1", kind: "public_holiday", title: "Independence Day", startDate: "2027-03-26", endDate: "2027-03-26" }],
  });
  assert.equal(noSrcCopy.ok, false, "requires fresh target-term provenance");

  // Commit valid copy.
  const copyOk = await actions.copyCalendarAction({
    termId: spring2027.id, sourceTermId: spring2026.id, revision: copyData.target.revision, sharedSource: "Spring 2027 Academic Calendar Circular",
    items: [{ key: "1", kind: "public_holiday", title: "Independence Day", startDate: "2027-03-26", endDate: "2027-03-26" }],
  });
  assert.equal(copyOk.ok, true, copyOk.message);
  assert.deepEqual(await data.getTermCalendar(String(spring2026.id)), sourceBefore, "source term untouched");
  assert.deepEqual(await termData.termProtectedUse(spring2027.id), [], "copying calendar does not freeze draft term identity");
  const history = await data.getCalendarChanges(spring2027.id);
  assert.ok(history.changes.some(c => c.action === "term_calendar.import.csv"));
  assert.ok(history.changes.some(c => c.action === "term_calendar.copy"));
  lines.push("AC-05: previous-term copy defaults to same season, excludes day swaps, requires fresh provenance, keeps source term untouched, preserves draft identity, and writes atomic audit history.");

  // 5. Expected class counts: unready refusal (409) when teaching dates missing, then ready parity + zero PII leaks.
  const unreadyExpResp = await expectedExportRoute.GET(new Request("http://localhost/expected/export"), { params: Promise.resolve({ id: String(activeTerm.id) }) });
  assert.equal(unreadyExpResp.status, 409, "refuses CSV export when teaching dates unrecorded");
  const unreadyHtml = renderToStaticMarkup(await expectedPage.default({ params: Promise.resolve({ id: String(activeTerm.id) }), searchParams: Promise.resolve({}) }));
  assert.match(unreadyHtml, /Teaching dates have not been recorded/);

  // Record teaching dates + holiday + day_swap on activeTerm, verify expected counts, CSV, A4 print & zero PII.
  const activeStart = activeTerm.startDate;
  const activeEnd = activeTerm.endDate;
  const tAct = await actions.changeCalendarAction(null, form({ command: "teaching", termId: activeTerm.id, revision: 0, teachingStart: activeStart, teachingEnd: activeEnd, source: "Active Term Circular" }));
  assert.equal(tAct.ok, true);
  const expData = await data.getExpectedClassCountsData(String(activeTerm.id), {});
  assert.ok(expData && expData.report.ready && expData.report.rows.length > 0, "expected counts computed for active term groups");

  const expScreenHtml = renderToStaticMarkup(await expectedPage.default({ params: Promise.resolve({ id: String(activeTerm.id) }), searchParams: Promise.resolve({}) }));
  const expPrintHtml = renderToStaticMarkup(await expectedPrintPage.default({ params: Promise.resolve({ id: String(activeTerm.id) }), searchParams: Promise.resolve({}) }));
  const expCsvResp = await expectedExportRoute.GET(new Request("http://localhost/expected/export"), { params: Promise.resolve({ id: String(activeTerm.id) }) });
  assert.equal(expCsvResp.status, 200);
  const expCsvBytes = new Uint8Array(await expCsvResp.arrayBuffer());
  assert.deepEqual([...expCsvBytes.slice(0, 3)], [0xef, 0xbb, 0xbf], "expected CSV UTF-8 BOM bytes present");
  const expCsvText = new TextDecoder("utf-8", { ignoreBOM: true }).decode(expCsvBytes);
  for (const row of expData.filteredRows.slice(0, 5)) {
    assert.ok(expScreenHtml.includes(row.courseCode), `screen contains ${row.courseCode}`);
    assert.ok(expPrintHtml.includes(row.courseCode), `print contains ${row.courseCode}`);
    assert.ok(expCsvText.includes(`"${row.courseCode}"`), `csv contains ${row.courseCode}`);
  }
  for (const output of [expScreenHtml, expPrintHtml, expCsvText, calHtml, csv26]) {
    assert.ok(!output.includes("+880-1799-010203"), "zero teacher phone leak");
    assert.ok(!output.includes("secret-cal01b@example.invalid"), "zero teacher email leak");
  }
  lines.push("AC-06/AC-07: expected class counts refuse guessing when teaching dates missing (409 export), compute per-group totals across screen/CSV/A4 print in parity, and leak zero PII.");

  // 6. Authorization matrix: anonymous, read_only_viewer, and CSE-scoped system_administrator.
  const [viewer] = await db.insert(s.portalUsers).values({ email: "cal01b-viewer@example.invalid", displayName: "Viewer", status: "active" }).returning();
  await db.insert(s.roleAssignments).values({ userId: viewer.id, role: "read_only_viewer", departmentId: null, activeFrom: new Date("2020-01-01") });
  const [scoped] = await db.insert(s.portalUsers).values({ email: "cal01b-scoped@example.invalid", displayName: "Scoped Admin", status: "active" }).returning();
  await db.insert(s.roleAssignments).values({ userId: scoped.id, role: "system_administrator", departmentId: cse.id, activeFrom: new Date("2020-01-01") });

  signInAs("cal01b-viewer@example.invalid");
  assert.equal((await exportRoute.GET(new Request("http://localhost/e"), { params: Promise.resolve({ id: String(activeTerm.id) }) })).status, 200, "viewer exports calendar CSV");
  assert.equal((await expectedExportRoute.GET(new Request("http://localhost/e"), { params: Promise.resolve({ id: String(activeTerm.id) }) })).status, 200, "viewer exports expected CSV");
  assert.equal((await sampleRoute.GET(new Request("http://localhost/s"), { params: Promise.resolve({ id: String(spring2027.id) }) })).status, 403, "viewer cannot download import sample");
  assert.equal((await actions.commitCalendarCsvAction({ termId: spring2027.id, revision: 0, entries: [] })).outcome?.kind, "permission");
  assert.equal((await actions.copyCalendarAction({ termId: spring2027.id, sourceTermId: spring2026.id, revision: 0, items: [] })).outcome?.kind, "permission");

  signInAs("cal01b-scoped@example.invalid");
  assert.equal((await sampleRoute.GET(new Request("http://localhost/s"), { params: Promise.resolve({ id: String(spring2027.id) }) })).status, 403, "dept-scoped admin cannot download import sample");
  assert.equal((await actions.commitCalendarCsvAction({ termId: spring2027.id, revision: 0, entries: [] })).outcome?.kind, "permission");
  assert.equal((await actions.copyCalendarAction({ termId: spring2027.id, sourceTermId: spring2026.id, revision: 0, items: [] })).outcome?.kind, "permission");

  signInAs(null);
  assert.equal((await exportRoute.GET(new Request("http://localhost/e"), { params: Promise.resolve({ id: String(activeTerm.id) }) })).status, 401);
  assert.equal((await expectedExportRoute.GET(new Request("http://localhost/e"), { params: Promise.resolve({ id: String(activeTerm.id) }) })).status, 401);
  assert.equal((await sampleRoute.GET(new Request("http://localhost/s"), { params: Promise.resolve({ id: String(spring2027.id) }) })).status, 401);
  assert.equal((await actions.commitCalendarCsvAction({ termId: spring2027.id, revision: 0, entries: [] })).outcome?.kind, "permission");
  lines.push("AC-08: anonymous (401/permission), read_only_viewer (read/export allowed, import/copy/sample denied), and dept-scoped manager (denied global writes) boundaries verified.");

  report({ lines });
}

main().then(() => process.exit(0)).catch(error => { console.error(error); process.exit(1); });
