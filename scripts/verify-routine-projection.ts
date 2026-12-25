import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { RoutineDocument } from "../src/components/routine-document";
import { RoutineAgenda } from "../src/components/routine-workbench/agenda";
import { RoutineGrid } from "../src/components/routine-workbench/grid";
import {
  batchesOfTerm,
  gridOfTerm,
  parseRoutineSelection,
  projectRoutine,
  routineDays,
  routineDayTabs,
  type RoutineBatch,
  type RoutineSource,
} from "../src/lib/routine-projection";
import { serializeRoutineCsv } from "../src/lib/routine-csv";
import {
  buildSnapshot,
  normalizePublicationSnapshot,
  type MeetingView,
} from "../src/lib/serialize";
import { buildOfficialRoutinePackage } from "../src/lib/official-routine-package";
import { legacyTimeGrid } from "../src/lib/time-grid-legacy";

const batches: RoutineBatch[] = [
  { id: 1, stream: "HSC", label: "29B", semester: 1, studentCount: 30, sortOrder: 20 },
  { id: 2, stream: "HSC", label: "28B", semester: 3, studentCount: null, sortOrder: 10 },
  { id: 3, stream: "DIPLOMA", label: "24B", semester: 3, studentCount: 20, sortOrder: 5 },
];

function meeting(overrides: Partial<MeetingView> & Pick<MeetingView, "id" | "dayOfWeek" | "startMinutes" | "endMinutes">): MeetingView {
  const { id, dayOfWeek, startMinutes, endMinutes, ...rest } = overrides;
  return {
    id,
    teachingGroupId: id,
    dayOfWeek,
    startMinutes,
    endMinutes,
    courseCode: "CSE-1001",
    courseTitle: "Computing Fundamentals",
    courseType: "theory",
    courseCredits: 3,
    requiredRoomCapability: null,
    owningDepartmentCode: "CSE",
    deliveryMode: "fixed",
    isException: false,
    exceptionNote: null,
    customTimeLabel: null,
    highlightColor: null,
    pendingReconciliation: false,
    teachers: [],
    rooms: [],
    audiences: [{ batchId: 1, batchLabel: "29B", stream: "HSC", semester: 1, studentCount: 30 }],
    externalAudienceLabel: null,
    externalStudentCount: null,
    ...rest,
  };
}

const shared = meeting({
  id: 10,
  dayOfWeek: 0,
  startMinutes: 570,
  endMinutes: 645,
  courseCode: "CSE-2201",
  courseTitle: "Systems, \"Advanced\"",
  audiences: [
    { batchId: 1, batchLabel: "29B", stream: "HSC", semester: 1, studentCount: 30 },
    { batchId: 3, batchLabel: "24B", stream: "DIPLOMA", semester: 3, studentCount: 20 },
  ],
});
const custom = meeting({
  id: 11,
  dayOfWeek: 6,
  startMinutes: 1020,
  endMinutes: 1080,
  courseCode: "CSE-4101",
  customTimeLabel: "5:00–6:00 PM",
  isException: true,
});

const source: RoutineSource = {
  kind: "draft",
  termName: "Summer 2026",
  effectiveFrom: "2026-08-14",
  generatedAt: "2026-09-23T00:00:00.000Z",
  versionNumber: null,
  legacyContext: false,
  meetings: [shared, custom],
  batches,
  breaks: [],
  timeGrid: legacyTimeGrid([]),
  externals: [],
  issues: [{
    id: "warn-10",
    severity: "warning",
    type: "capacity_unverified",
    title: "Capacity unverified",
    detail: "Audience size is unknown.",
    dayOfWeek: 0,
    meetingIds: [10],
  }],
};

const parsed = parseRoutineSelection(
  { stream: "HSC", view: "week", batch: "1", day: "6" },
  source,
);
assert.deepEqual(parsed.errors, []);
assert.deepEqual(parsed.selection, { stream: "HSC", view: "week", day: 6, batchId: 1 });

const projection = projectRoutine({ source, selection: parsed.selection });
assert.deepEqual(projection.days.map((day) => day.dayOfWeek), [0, 1, 2, 3, 6]);
assert.deepEqual(projection.days[1].groups[0].slots.map((slot) => [slot.start, slot.end]), [[540, 600], [600, 660], [660, 720], [720, 795]]);
assert.deepEqual(projection.days[3].groups[0].slots.at(-1), { start: 810, end: 885 });
assert.ok(projection.days.every((day) => day.groups.length === 1 && day.exceptionOnly === (day.dayOfWeek === 6)));
assert.deepEqual(projection.exportMeetings.map((item) => item.meeting.id), [10, 11]);
assert.equal(projection.exportMeetings[0].validationStatus, "warning");
assert.deepEqual(projection.exportMeetings[0].warningCodes, ["capacity_unverified"]);
assert.equal(projection.days[0].groups[0].rows.length, 1);
assert.equal(projection.days[0].groups[0].rows[0].batch.id, 1);
assert.equal(projection.days[0].groups[0].rows[0].slots[0].meetings[0].meeting.id, 10);

const diplomaProjection = projectRoutine({
  source,
  selection: { stream: "DIPLOMA", view: "week", day: 6 },
});
assert.deepEqual(diplomaProjection.days.map((day) => day.dayOfWeek), [6, 0]);
assert.deepEqual(diplomaProjection.exportMeetings.map((item) => item.meeting.id), [10]);

const csv = serializeRoutineCsv(projection, { showValidation: true });
assert.equal(csv.filename, "routine-summer-2026-hsc-week-draft.csv");
assert.equal(csv.body.charCodeAt(0), 0xfeff);
assert.equal(csv.body.split("\r\n").filter(Boolean).length, 3);
assert.match(csv.body, /"Systems, ""Advanced"""/);
assert.equal((csv.body.match(/CSE-2201/g) ?? []).length, 1);
assert.match(csv.body, /DRAFT — NOT OFFICIAL/);

// AUDIT-01 R2: the synthetic Friday class (an approved exception; HSC has no Friday periods) is shown everywhere, not dropped.
{
  const batchId = custom.audiences[0].batchId;
  assert.deepEqual([routineDays(source, "HSC"), routineDays({ ...source, meetings: [shared] }, "HSC")], [[0, 1, 2, 3, 6], [0, 1, 2, 3]]);
  assert.deepEqual(routineDayTabs(source).HSC.exceptionOnly, [6]);
  // A batch-only extra Friday plus an exception on Wednesday: neither comes before the ordinary week.
  const plan = source.timeGrid.dayPlans.find((item) => item.stream === "HSC" && item.batchId == null && item.patternId != null)!;
  const extraFriday = { ...source, timeGrid: { ...source.timeGrid, dayPlans: [...source.timeGrid.dayPlans, { ...plan, id: 9_901, batchId: 1, dayOfWeek: 6 }] }, meetings: [shared, { ...custom, dayOfWeek: 4 }] };
  assert.deepEqual(routineDays(extraFriday, "HSC"), [0, 1, 2, 3, 6, 4]);
  assert.equal(parseRoutineSelection({}, extraFriday).selection.day, 0);
  assert.equal(parseRoutineSelection({}, source).selection.day, 0, "a page still opens on the first ordinary day");
  const chosen = parseRoutineSelection({ stream: "HSC", view: "day", day: "6" }, source, { strict: true });
  assert.deepEqual([chosen.errors, chosen.selection.day], [[], 6]);
  const friday = projectRoutine({ source, selection: chosen.selection });
  assert.deepEqual(friday.exportMeetings.map((item) => item.meeting.id), [11]);
  assert.ok(friday.days[0].groups.flatMap((group) => group.rows).some((row) => row.offGrid.some((item) => item.meeting.id === 11)), "drawn on the page");
  assert.match(serializeRoutineCsv(friday, { showValidation: true }).body, /CSE-4101/);
  // AUDIT-02 B1, B2: the builder's grid and phone list show it too, on a day without periods.
  const day = friday.days[0], shown = { meetings: friday.source.meetings.filter((item) => item.dayOfWeek === 6), statusById: new Map(), showWarnings: true, matches: () => true, onSelect: () => {} };
  assert.deepEqual(day.groups.map((group) => group.slots.length), [0]);
  const grid = renderToStaticMarkup(createElement(RoutineGrid, { ...shown, group: day.groups[0], showLabel: false, externals: [], selectedId: null, related: { meetingIds: new Set<number>(), externalIds: new Set<number>() }, fits: new Map(), dropTarget: null, dropPreview: null, onAdd: () => {}, onDragStart: () => {}, onDragEnd: () => {}, onDragOverCell: () => false, onDrop: () => {} } as never));
  assert.match(grid, /Classes at their own times/); assert.match(grid, /CSE-4101/); assert.doesNotMatch(grid, /12:00 AM/, "the stand-in column is no real period");
  const list = renderToStaticMarkup(createElement(RoutineAgenda, { ...shown, day, onAdd: () => {} }));
  assert.match(list, /CSE-4101/); assert.doesNotMatch(list, /Add a class/, "nothing can be added where no period exists");
  assert.ok(projectRoutine({ source, selection: { ...chosen.selection, view: "week", batchId } }).days.some((day) => day.dayOfWeek === 6));
  assert.ok(!projectRoutine({ source, selection: { ...chosen.selection, view: "week", batchId: 2 } }).days.some((day) => day.dayOfWeek === 6), "no empty Friday for another batch");
}

// AUDIT-02 B6: a stream without teaching days exports its headings, with the day that its own page links to.
{
  const bare = { ...source, meetings: [], timeGrid: { ...source.timeGrid, dayPlans: [] } };
  const page = parseRoutineSelection({ stream: "DIPLOMA" }, bare).selection;
  assert.deepEqual(parseRoutineSelection({ stream: "DIPLOMA", view: "day", day: String(page.day) }, bare, { strict: true }).errors, []);
  assert.equal(parseRoutineSelection({ stream: "DIPLOMA", day: "3" }, bare, { strict: true }).errors.length, 1);
}

const invalid = parseRoutineSelection(
  { stream: "UNKNOWN", view: "month", day: "99", batch: "3" },
  source,
  { strict: true },
);
assert.equal(invalid.errors.length, 4);

const metadata = {
  teachers: [], courses: [], classRepresentatives: [], queryContacts: [], sourceReconciliations: [],
};

const snapshot = buildSnapshot({
  meetings: source.meetings,
  term: { id: 1, name: source.termName, academicYear: 2026, effectiveFrom: source.effectiveFrom },
  versionNumber: 2,
  batches,
  breaks: [],
  externals: [
    {
      id: 1,
      kind: "teaching",
      completenessLevel: "D",
      counterpartDepartment: "EEE",
      teacherId: null,
      teacherShortCode: null,
      teacherName: null,
      roomId: null,
      roomCode: null,
      courseLabel: null,
      audienceLabel: null,
      dayOfWeek: 0,
      startMinutes: 570,
      endMinutes: 645,
      credits: null,
      verificationStatus: "verified",
      source: null,
      lastVerifiedAt: null,
      notes: null,
    },
    {
      id: 2,
      kind: "teaching",
      completenessLevel: "D",
      counterpartDepartment: "CE",
      teacherId: null,
      teacherShortCode: null,
      teacherName: null,
      roomId: null,
      roomCode: null,
      courseLabel: null,
      audienceLabel: null,
      dayOfWeek: 0,
      startMinutes: 645,
      endMinutes: 720,
      credits: null,
      verificationStatus: "pending",
      source: null,
      lastVerifiedAt: null,
      notes: null,
    },
  ],
  issues: source.issues,
  metadata,
  timeGrid: source.timeGrid,
  generatedAt: "2026-09-23T00:00:00.000Z",
});
assert.equal(snapshot.schemaVersion, 6);
assert.ok(snapshot.publicContacts && snapshot.publicContacts.policyVersion === "d-02-v1");
assert.deepEqual(snapshot.timeGrid, source.timeGrid);
assert.equal(snapshot.externalCommitments.length, 1);
assert.equal(snapshot.issues.length, 1);

const legacy = normalizePublicationSnapshot({
  generatedAt: "2026-08-14T00:00:00.000Z",
  termName: "Summer 2026",
  effectiveFrom: "2026-08-14",
  versionNumber: 1,
  meetings: [shared],
}, {
  term: { id: 1, name: "Summer 2026", academicYear: 2026, effectiveFrom: "2026-08-14" },
  batches,
  breaks: [],
  externals: [],
  issues: [],
  metadata,
});
assert.equal(legacy?.legacyContext, true);
assert.equal(legacy?.snapshot.schemaVersion, 3);
assert.equal(legacy?.snapshot.versionNumber, 1);

const officialPackage = buildOfficialRoutinePackage({ source, metadata });
assert.equal(officialPackage.routinePages.length, 2);
assert.deepEqual(officialPackage.routinePages.map((page) => page.stream), ["HSC", "DIPLOMA"]);
assert.equal(officialPackage.appendixPages.map((page) => page.kind).join(","), "courses,directory");

// RUT-07: the routine lists the batches of the term, and never loses a class.
const graduated: RoutineBatch = { id: 4, stream: "HSC", label: "22B", semester: null, studentCount: null, sortOrder: 1 };
const recorded = [...batches, graduated];
assert.deepEqual(batchesOfTerm({ batches: recorded, meetings: source.meetings }), batches, "a batch without a semester in the term and without a class is not listed");
const lateClass = meeting({ id: 12, dayOfWeek: 1, startMinutes: 570, endMinutes: 645, audiences: [{ batchId: 4, batchLabel: "22B", stream: "HSC", semester: null, studentCount: null }] });
const withClass = { batches: recorded, meetings: [...source.meetings, lateClass] };
assert.deepEqual(batchesOfTerm(withClass), recorded, "a batch with a class stays listed, in the same order");
const monday = projectRoutine({ source: { ...source, ...withClass, batches: batchesOfTerm(withClass) }, selection: { stream: "HSC", view: "day", day: 1 } });
const mondayRows = monday.days[0].groups.flatMap((group) => group.rows);
assert.ok(mondayRows.find((row) => row.batch.id === 4)!.slots.some((slot) => slot.meetings.some((item) => item.meeting.id === 12)), "its class is drawn");
assert.ok(mondayRows.some((row) => row.batch.id === 2 && row.slots.every((slot) => slot.meetings.length === 0)), "a batch of the term without a class keeps its empty row");
assert.deepEqual(batchesOfTerm({ batches: [], meetings: [] }), []);
const plan = { stream: "HSC" as const, dayOfWeek: 6, patternId: null, reason: null, updatedAt: "2026-09-23T00:00:00.000Z" };
const timeGrid = { ...source.timeGrid, dayPlans: [...source.timeGrid.dayPlans, { ...plan, id: 9001, batchId: 1 }, { ...plan, id: 9004, batchId: 4 }] };
const without = (id: number) => ({ ...timeGrid, dayPlans: timeGrid.dayPlans.filter((item) => item.id !== id) });
assert.deepEqual(gridOfTerm({ batches: recorded, meetings: source.meetings, timeGrid }), without(9004), "only the exception of a batch that is not listed is left out");
assert.deepEqual(gridOfTerm({ ...withClass, timeGrid }), timeGrid, "a listed batch keeps its exception");

// PUB-02: check results are for staff. The public page and CSV leave them out; staff ones keep them.
{
  const checked: RoutineSource = { ...source, kind: "published", versionNumber: 1, issues: [...source.issues, {
    id: "block-11", severity: "blocker", type: "teacher_double_booking", title: "Teacher overlap", detail: "Synthetic.", dayOfWeek: 6, meetingIds: [11],
  }] };
  const view = projectRoutine({ source: checked, selection: { stream: "HSC", view: "week", day: 0 } });
  assert.deepEqual(view.exportMeetings.map((item) => item.validationStatus), ["warning", "blocker"], "one class of each kind is drawn");
  const draw = (showValidation: boolean) => renderToStaticMarkup(createElement(RoutineDocument, { projection: view, showValidation }));
  const marks = (html: string) => (html.match(/lucide-triangle-alert/g) ?? []).length;
  const redCard = /routine-meeting-card[^"]*border-\[var\(--color-clay\)\]/;
  const staffPage = draw(true), publicPage = draw(false);
  assert.equal(marks(staffPage), 2); assert.match(staffPage, redCard);
  assert.match(staffPage, /Validation: 1 blockers · 1 advisories\./);
  assert.equal(marks(publicPage), 0, "no warning mark for students"); assert.doesNotMatch(publicPage, redCard);
  assert.doesNotMatch(publicPage, /Validation|blocker|advisor/i);
  for (const kept of [/CSE-2201/, /CSE-4101/, /lucide-asterisk/, /lucide-clock-3/, /Exact\/custom times/, /Generated /]) assert.match(publicPage, kept);

  const table = (showValidation: boolean) => serializeRoutineCsv(view, { showValidation }).body.slice(1).split("\r\n").filter(Boolean);
  const staffRows = table(true), publicRows = table(false);
  assert.ok(staffRows[0].endsWith(",exception_note,validation_status,warning_codes"));
  assert.equal(staffRows[0].split(",").length, 21);
  assert.ok(staffRows[1].endsWith(",warning,capacity_unverified")); assert.ok(staffRows[2].endsWith(",blocker,teacher_double_booking"));
  assert.deepEqual(publicRows, staffRows.map((row) => row.split(",").slice(0, -2).join(",")), "the public file is the staff file without its last two columns");

  // The public page and route need a database to run, so their choice is read here; review-pub-02.ts runs them compiled.
  const publicSource = (file: string) => readFileSync(`src/app/public/routine/${file}`, "utf8");
  assert.deepEqual(publicSource("page.tsx").match(/showValidation\S*|batches=\{\S*\}/g), ["batches={publicBatches}", "showValidation={false}"]);
  assert.deepEqual(publicSource("export/route.ts").match(/showValidation: \w+/g), ["showValidation: false"]);
}

console.log("Routine projection verification passed.");
