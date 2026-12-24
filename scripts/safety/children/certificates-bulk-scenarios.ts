/**
 * CERT-01B scenarios through the real bulk server actions, store readers,
 * sample route and bulk run CSV export route across roles & departments (AC-01–AC-09).
 */
import assert from "node:assert/strict";
import { and, eq } from "drizzle-orm";
import { strToU8, zipSync } from "fflate";
import { loadApp, report, signInAs } from "./controlled-runtime";
import { fingerprintDatabase } from "../fingerprint";
import type { ActionResult } from "../../../src/lib/action-result";
import type { CertificateLayout } from "../../../src/lib/certificates";

const { db } = loadApp<typeof import("../../../src/db")>("src/db/index.ts");
const s = loadApp<typeof import("../../../src/db/schema")>("src/db/schema.ts");
const certActions = loadApp<typeof import("../../../src/lib/certificate-actions")>("src/lib/certificate-actions.ts");
const bulkActions = loadApp<typeof import("../../../src/lib/certificate-bulk-actions")>("src/lib/certificate-bulk-actions.ts");
const store = loadApp<typeof import("../../../src/lib/certificate-store")>("src/lib/certificate-store.ts");
const workbook = loadApp<typeof import("../../../src/lib/certificate-workbook")>("src/lib/certificate-workbook.ts");
const sampleRoute = loadApp<typeof import("../../../src/app/(portal)/certificates/bulk/sample/route")>("src/app/(portal)/certificates/bulk/sample/route.ts");
const runExportRoute = loadApp<typeof import("../../../src/app/(portal)/certificates/bulk/[runId]/export/route")>("src/app/(portal)/certificates/bulk/[runId]/export/route.ts");

const ok = <T extends ActionResult>(r: T): T => { assert.equal(r.ok, true, `${r.message} ${JSON.stringify(r.outcome)}`); return r; };
const entityIdOf = (r: ActionResult): number => {
  assert.equal(r.outcome?.kind, "success");
  assert.ok(typeof r.outcome.entityId === "number");
  return r.outcome.entityId;
};
const kind = (r: ActionResult) => r.outcome?.kind;

function makePng(width: number, height: number, fillByte = 0x42): Uint8Array {
  const out = new Uint8Array(64);
  out.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], 0);
  const view = new DataView(out.buffer);
  view.setUint32(8, 13, false);
  out.set([0x49, 0x48, 0x44, 0x52], 12);
  view.setUint32(16, width, false);
  view.setUint32(20, height, false);
  out.fill(fillByte, 24);
  return out;
}

function makeFile(bytes: Uint8Array | string, name: string, type: string): File {
  const buf = typeof bytes === "string" ? new TextEncoder().encode(bytes) : new Uint8Array(bytes);
  return new File([buf], name, { type });
}

function makeMultiSheetXlsx(): Uint8Array {
  const parts: Record<string, string> = {
    "[Content_Types].xml": '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/><Override PartName="/xl/worksheets/sheet2.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/></Types>',
    "_rels/.rels": '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>',
    "xl/workbook.xml": '<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="Overview" sheetId="1" r:id="rId1"/><sheet name="Awardees" sheetId="2" r:id="rId2"/></sheets></workbook>',
    "xl/_rels/workbook.xml.rels": '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet2.xml"/></Relationships>',
    "xl/worksheets/sheet1.xml": '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData><row r="1"><c r="A1" t="inlineStr"><is><t>Note</t></is></c></row></sheetData></worksheet>',
    "xl/worksheets/sheet2.xml": '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>' +
      '<row r="1"><c r="A1" t="inlineStr"><is><t>Student ID</t></is></c><c r="B1" t="inlineStr"><is><t>Full Name</t></is></c><c r="C1" t="inlineStr"><is><t>Award</t></is></c></row>' +
      '<row r="2"><c r="A2" t="inlineStr"><is><t>00221014077</t></is></c><c r="B2" t="inlineStr"><is><t>নুসরাত জাহান</t></is></c><c r="C2" t="inlineStr"><is><t>প্রথম স্থান</t></is></c></row>' +
      '<row r="3"><c r="A3" t="inlineStr"><is><t>221014078</t></is></c><c r="B3" t="inlineStr"><is><t>=HYPERLINK("bad")</t></is></c><c r="C3" t="inlineStr"><is><t>Merit</t></is></c></row>' +
      '</sheetData></worksheet>',
  };
  return zipSync(Object.fromEntries(Object.entries(parts).map(([k, v]) => [k, strToU8(v)])));
}

async function main() {
  const raw = (db as unknown as { $client: import("../database").Queryable }).$client;

  if (process.argv.includes("--audit-fault")) {
    await signInAs("admin@example.invalid");
    const [tpl] = await db.select().from(s.certificateTemplates).limit(1);
    const [ver] = await db.select().from(s.certificateTemplateVersions)
      .where(and(eq(s.certificateTemplateVersions.templateId, tpl.id), eq(s.certificateTemplateVersions.status, "active"))).limit(1);
    const drafts = [
      { key: "af1", sourceRow: 2, included: true, studentId: null, recipientName: "Audit Rollback Student", recipientCode: "229999001", values: { event_reason: "Audit Test" } },
    ];
    const preview = ok(await bulkActions.previewBulkCertificatesAction({
      templateId: tpl.id,
      expectedVersionId: ver.id,
      title: "Audit Rollback Run",
      sourceKind: "csv",
      defaultIssueDate: "2026-12-11",
      drafts,
    }));
    assert.ok(preview.reviewToken);
    await assert.rejects(() => bulkActions.commitBulkCertificatesAction({
      templateId: tpl.id,
      expectedVersionId: ver.id,
      title: "Audit Rollback Run",
      sourceKind: "csv",
      defaultIssueDate: "2026-12-11",
      drafts,
      reviewToken: preview.reviewToken!,
    }));
    return;
  }

  const lines: string[] = [];
  const [cse] = await db.select().from(s.departments).where(eq(s.departments.code, "CSE"));
  let [eee] = await db.select().from(s.departments).where(eq(s.departments.code, "EEE"));
  if (!eee) [eee] = await db.insert(s.departments).values({ code: "EEE", name: "Department of EEE" }).returning();
  const [admin] = await db.select().from(s.portalUsers).where(eq(s.portalUsers.email, "admin@example.invalid"));
  const [activeTerm] = await db.select().from(s.academicTerms).where(eq(s.academicTerms.status, "active")).limit(1);
  const [batch] = await db.insert(s.batches).values({ stream: "HSC", label: "26CERTB", status: "active", sortOrder: 999 }).returning();
  const [group] = await db.select().from(s.teachingGroups).where(eq(s.teachingGroups.termId, activeTerm.id)).limit(1);

  const mkAccount = async (email: string, role: string, departmentId: number | null) => {
    const [u] = await db.insert(s.portalUsers).values({ email, displayName: email.split("@")[0], status: "active" }).returning();
    await db.insert(s.roleAssignments).values({
      userId: u.id,
      role: role as never,
      departmentId,
      grantedByUserId: admin.id,
      activeFrom: new Date("2026-05-02T00:00:00Z"),
    });
    return u;
  };
  await mkAccount("approver-cse@example.invalid", "department_approver", cse.id);
  await mkAccount("approver-eee@example.invalid", "department_approver", eee.id);
  await mkAccount("coord-cse@example.invalid", "routine_coordinator", cse.id);
  await mkAccount("teacher-cert@example.invalid", "teacher", null);
  await mkAccount("viewer-cert@example.invalid", "read_only_viewer", cse.id);

  // Synthetic students with private phones & notes (2 active in batch + course, 1 inactive excluded)
  const SECRET_PHONE = "01700008888";
  const SECRET_NOTE = "PRIVATE-DIRECTORY-NOTE-DO-NOT-LEAK";
  const [stu1] = await db.insert(s.students).values({
    studentCode: "00221014018",
    fullName: "Tanvir Ahmed",
    phone: SECRET_PHONE,
    notes: SECRET_NOTE,
    homeDepartmentId: cse.id,
    homeBatchId: batch.id,
    status: "active",
  }).returning();
  const [stu2] = await db.insert(s.students).values({
    studentCode: "00221014019",
    fullName: "Ariful Islam",
    phone: "01700007777",
    homeDepartmentId: cse.id,
    homeBatchId: batch.id,
    status: "active",
  }).returning();
  const [stuInactive] = await db.insert(s.students).values({
    studentCode: "00221014020",
    fullName: "Inactive Student",
    homeDepartmentId: cse.id,
    homeBatchId: batch.id,
    status: "inactive",
  }).returning();

  await db.insert(s.courseEnrollments).values([
    { termId: activeTerm.id, teachingGroupId: group.id, studentId: stu1.id, audienceType: "local", status: "active" },
    { termId: activeTerm.id, teachingGroupId: group.id, studentId: stu2.id, audienceType: "local", status: "inactive" },
    { termId: activeTerm.id, teachingGroupId: group.id, studentId: stuInactive.id, audienceType: "local", status: "active" },
  ]);

  const fingerprint = async () => (await fingerprintDatabase(raw)).tables;
  const noWrite = async <T extends ActionResult>(work: () => Promise<T>): Promise<T> => {
    const prior = await fingerprint();
    const res = await work();
    assert.deepEqual(await fingerprint(), prior, `wrote despite refusal: ${res.message}`);
    return res;
  };

  // Create and activate one CSE certificate template (v1)
  await signInAs("admin@example.invalid");
  const createFd = new FormData();
  createFd.set("departmentId", String(cse.id));
  createFd.set("name", "Bulk Workshop Certificate");
  createFd.set("category", "participation");
  createFd.set("serialPrefix", "CSE-BLK");
  createFd.set("pageSize", "a4");
  createFd.set("orientation", "landscape");
  createFd.set("background", makeFile(makePng(1600, 1130), "bg.png", "image/png"));
  const created = ok(await certActions.createTemplateAction(createFd));
  const templateId = entityIdOf(created);

  const detail = await store.loadTemplateDetail(templateId, "all");
  assert.ok(detail);
  const v1 = detail.versions[0];
  const layout: CertificateLayout = {
    ...v1.layout,
    fields: [
      ...v1.layout.fields,
      {
        id: "f-code", kind: "standard", key: "student_code", label: "Student ID", text: "", sampleText: "", required: false,
        x: 10, y: 48, width: 40, fontFamily: "mono", fontSizePt: 11, fontWeight: 400, italic: false, uppercase: false, color: "#333333", align: "center", lineHeight: 1.2,
      },
      {
        id: "f-award", kind: "standard", key: "grade_award", label: "Grade / Award", text: "", sampleText: "", required: false,
        x: 14, y: 66, width: 72, fontFamily: "noto-serif-bn", fontSizePt: 14, fontWeight: 600, italic: false, uppercase: false, color: "#7a5212", align: "center", lineHeight: 1.25,
      },
    ],
  };
  ok(await certActions.saveDraftVersionAction({
    versionId: v1.id, expectedUpdatedAt: v1.updatedAt, pageSize: "a4", orientation: "landscape", layout,
  }));
  const detailAfterSave = await store.loadTemplateDetail(templateId, "all");
  ok(await certActions.activateVersionAction({ versionId: v1.id, expectedUpdatedAt: detailAfterSave!.versions[0].updatedAt }));

  // AC-02: Template-specific CSV & .xlsx sample downloads
  const csvSampleRes = await sampleRoute.GET(new Request(`http://localhost/certificates/bulk/sample?templateId=${templateId}&format=csv`));
  assert.equal(csvSampleRes.status, 200);
  assert.equal(csvSampleRes.headers.get("cache-control"), "private, no-store, max-age=0");
  const csvSampleBytes = new Uint8Array(await csvSampleRes.arrayBuffer());
  assert.deepEqual([...csvSampleBytes.slice(0, 3)], [0xef, 0xbb, 0xbf], "sample CSV has UTF-8 BOM");
  assert.match(new TextDecoder("utf-8").decode(csvSampleBytes), /নুসরাত জাহান/);

  const xlsxSampleRes = await sampleRoute.GET(new Request(`http://localhost/certificates/bulk/sample?templateId=${templateId}&format=xlsx`));
  assert.equal(xlsxSampleRes.status, 200);
  const xlsxSampleBuf = Buffer.from(await xlsxSampleRes.arrayBuffer());
  const parsedSample = await workbook.readCertificateWorkbook(xlsxSampleBuf);
  assert.ok(parsedSample.selected && parsedSample.selected.rows.length === 2);
  lines.push("Template-specific CSV (UTF-8 BOM) and text-cell .xlsx samples download cleanly with active version headings and English/Bangla rows.");

  // AC-01 & AC-03: Portal batch & course loading + private phone/notes exclusion
  const batchLoaded = ok(await bulkActions.loadPortalBatchRecipientsAction({ batchId: batch.id }));
  assert.equal(batchLoaded.drafts?.length, 2, "only active students loaded from batch (inactive excluded)");
  assert.equal(JSON.stringify(batchLoaded).includes(SECRET_PHONE), false, "private phone never returned");
  assert.equal(JSON.stringify(batchLoaded).includes(SECRET_NOTE), false, "legacy notes never returned");

  const courseLoaded = ok(await bulkActions.loadPortalCourseRecipientsAction({ termId: activeTerm.id, teachingGroupId: group.id }));
  const courseStudentIds = new Set((courseLoaded.drafts ?? []).map((d) => d.studentId));
  assert.equal(courseStudentIds.has(stu1.id), true, "active enrollment + active student loaded");
  assert.equal(courseStudentIds.has(stu2.id), false, "inactive enrollment excluded");
  assert.equal(courseStudentIds.has(stuInactive.id), false, "inactive student excluded");

  // Inline override on stu1's name (Bangla override) must NOT mutate students table
  const portalDrafts = batchLoaded.drafts!.map((d) =>
    d.studentId === stu1.id ? { ...d, recipientName: "তানভীর আহমেদ", values: { ...d.values, grade_award: "প্রথম স্থান" } } : d,
  );
  const portalPreview = ok(await bulkActions.previewBulkCertificatesAction({
    templateId,
    expectedVersionId: v1.id,
    title: "IoT Workshop — Batch Run",
    sourceKind: "batch",
    sourceBatchId: batch.id,
    termId: activeTerm.id,
    defaultIssueDate: "2026-12-11",
    sharedDefaults: { event_reason: "IoT Workshop 2026" },
    drafts: portalDrafts,
  }));
  assert.equal(portalPreview.summary?.canCommit, true);
  assert.ok(portalPreview.reviewToken);

  // AC-05: Tampered payload fails HMAC review proof (zero writes)
  const tampered = await noWrite(() => bulkActions.commitBulkCertificatesAction({
    templateId,
    expectedVersionId: v1.id,
    title: "Tampered Title",
    sourceKind: "batch",
    sourceBatchId: batch.id,
    termId: activeTerm.id,
    defaultIssueDate: "2026-12-11",
    sharedDefaults: { event_reason: "IoT Workshop 2026" },
    drafts: portalDrafts,
    reviewToken: portalPreview.reviewToken!,
  }));
  assert.equal(kind(tampered), "stale");

  // Commit valid Portal batch run atomically
  const batchRun = ok(await bulkActions.commitBulkCertificatesAction({
    templateId,
    expectedVersionId: v1.id,
    title: "IoT Workshop — Batch Run",
    sourceKind: "batch",
    sourceBatchId: batch.id,
    termId: activeTerm.id,
    defaultIssueDate: "2026-12-11",
    sharedDefaults: { event_reason: "IoT Workshop 2026" },
    drafts: portalDrafts,
    reviewToken: portalPreview.reviewToken!,
  }));
  assert.equal(batchRun.issuedCount, 2);
  assert.equal(batchRun.firstSerial, "CSE-BLK-2026-0001");
  assert.equal(batchRun.lastSerial, "CSE-BLK-2026-0002");

  // Verify students directory was untouched by inline Bangla override
  const [stu1After] = await db.select().from(s.students).where(eq(s.students.id, stu1.id));
  assert.equal(stu1After.fullName, "Tanvir Ahmed");

  // AC-05: Double-submit replay of same reviewToken refused with zero writes
  const replayed = await noWrite(() => bulkActions.commitBulkCertificatesAction({
    templateId,
    expectedVersionId: v1.id,
    title: "IoT Workshop — Batch Run",
    sourceKind: "batch",
    sourceBatchId: batch.id,
    termId: activeTerm.id,
    defaultIssueDate: "2026-12-11",
    sharedDefaults: { event_reason: "IoT Workshop 2026" },
    drafts: portalDrafts,
    reviewToken: portalPreview.reviewToken!,
  }));
  assert.equal(kind(replayed), "stale");
  lines.push("Portal batch/course loaders exclude inactive rows and private phones/notes; inline overrides leave students untouched; tampered proof and double-submit replay are refused with zero writes.");

  // AC-04: Re-previewing same batch now flags register duplicate warnings on both rows!
  const dupPreview = ok(await bulkActions.previewBulkCertificatesAction({
    templateId,
    expectedVersionId: v1.id,
    title: "Duplicate Check Run",
    sourceKind: "batch",
    sourceBatchId: batch.id,
    defaultIssueDate: "2026-12-11",
    sharedDefaults: { event_reason: "IoT Workshop 2026" },
    drafts: batchLoaded.drafts!,
  }));
  assert.equal(dupPreview.summary?.warnings, 2);
  assert.match(dupPreview.summary!.rows[0].warnings[0], /CSE-BLK-2026-0001/);

  // AC-01 & AC-02: Department approver (no manage_students) blocked from portal sources & forged studentId, allowed multi-sheet .xlsx upload
  await signInAs("approver-cse@example.invalid");
  assert.equal(kind(await noWrite(() => bulkActions.loadPortalBatchRecipientsAction({ batchId: batch.id }))), "permission");
  assert.equal(kind(await noWrite(() => bulkActions.loadPortalCourseRecipientsAction({ termId: activeTerm.id, teachingGroupId: group.id }))), "permission");
  assert.equal(kind(await noWrite(() => bulkActions.previewBulkCertificatesAction({
    templateId, expectedVersionId: v1.id, title: "Forged Student", sourceKind: "csv", defaultIssueDate: "2026-12-11",
    drafts: [{ key: "f", sourceRow: 2, included: true, studentId: stu1.id, recipientName: "X", recipientCode: "1", values: { event_reason: "E" } }],
  }))), "validation");

  // Multi-sheet .xlsx inspect (step 1: choices; step 2: select "Awardees" rId2)
  const multiXlsx = makeMultiSheetXlsx();
  const inspectFd1 = new FormData();
  inspectFd1.set("templateId", String(templateId));
  inspectFd1.set("file", makeFile(multiXlsx, "awardees.xlsx", workbook.CERT_XLSX_CONTENT_TYPE));
  const inspected1 = ok(await bulkActions.inspectCertificateSpreadsheetAction(inspectFd1));
  assert.equal(inspected1.choices?.length, 2);
  assert.equal(inspected1.selectedSheetId, undefined);

  const inspectFd2 = new FormData();
  inspectFd2.set("templateId", String(templateId));
  inspectFd2.set("file", makeFile(multiXlsx, "awardees.xlsx", workbook.CERT_XLSX_CONTENT_TYPE));
  inspectFd2.set("worksheet", "rId2");
  const inspected2 = ok(await bulkActions.inspectCertificateSpreadsheetAction(inspectFd2));
  assert.deepEqual(inspected2.suggestedMapping, ["student_code", "recipient_name", "grade_award"]);

  const parseFd = new FormData();
  parseFd.set("templateId", String(templateId));
  parseFd.set("file", makeFile(multiXlsx, "awardees.xlsx", workbook.CERT_XLSX_CONTENT_TYPE));
  parseFd.set("worksheet", "rId2");
  parseFd.set("mapping", JSON.stringify(inspected2.suggestedMapping));
  const parsedXlsx = ok(await bulkActions.parseCertificateSpreadsheetAction(parseFd));
  assert.equal(parsedXlsx.drafts?.length, 2);
  assert.equal(parsedXlsx.drafts![0].studentId, null);
  assert.equal(parsedXlsx.drafts![0].recipientCode, "00221014077");

  const xlsxPreview = ok(await bulkActions.previewBulkCertificatesAction({
    templateId,
    expectedVersionId: v1.id,
    title: "Approver Multi-Sheet Run",
    sourceKind: "xlsx",
    defaultIssueDate: "2026-12-11",
    sharedDefaults: { event_reason: "Contest 2026" },
    drafts: parsedXlsx.drafts!,
  }));
  const xlsxRun = ok(await bulkActions.commitBulkCertificatesAction({
    templateId,
    expectedVersionId: v1.id,
    title: "Approver Multi-Sheet Run",
    sourceKind: "xlsx",
    defaultIssueDate: "2026-12-11",
    sharedDefaults: { event_reason: "Contest 2026" },
    drafts: parsedXlsx.drafts!,
    reviewToken: xlsxPreview.reviewToken!,
  }));
  assert.equal(xlsxRun.firstSerial, "CSE-BLK-2026-0003");
  assert.equal(xlsxRun.lastSerial, "CSE-BLK-2026-0004");
  lines.push("Department approver is blocked from portal sources and forged studentIds, while multi-sheet .xlsx upload preserves Bangla and leading-zero Student IDs with student_id = NULL.");

  // AC-01: Cross-department approver (EEE) and unauthorized roles refused everywhere
  for (const email of ["approver-eee@example.invalid", "coord-cse@example.invalid", "teacher-cert@example.invalid", "viewer-cert@example.invalid"]) {
    await signInAs(email);
    const sRes = await sampleRoute.GET(new Request(`http://localhost/certificates/bulk/sample?templateId=${templateId}&format=csv`));
    assert.ok(sRes.status === 403 || sRes.status === 404, `${email} sample refused`);
    const eRes = await runExportRoute.POST(
      new Request(`http://localhost/certificates/bulk/${batchRun.runId}/export`, { method: "POST", headers: { host: "localhost", origin: "http://localhost" } }),
      { params: Promise.resolve({ runId: String(batchRun.runId) }) },
    );
    assert.ok(eRes.status === 403 || eRes.status === 404, `${email} run export refused`);
    assert.equal(kind(await noWrite(() => bulkActions.recordBulkReprintAction({ runId: batchRun.runId! }))), "permission");
    assert.equal(kind(await noWrite(() => bulkActions.prepareBulkZipDownloadAction({ runId: batchRun.runId! }))), "permission");
    assert.equal(kind(await noWrite(() => bulkActions.recordBulkZipDownloadAction({ runId: batchRun.runId! }))), "permission");
    assert.equal(kind(await noWrite(() => bulkActions.voidBulkRunRemainingAction({ runId: batchRun.runId!, reason: "Unauthorized void", confirmed: true }))), "permission");
  }
  lines.push("Cross-department approver, coordinator, teacher and viewer are refused on every bulk action, sample and export route.");

  // AC-05: Concurrent single + bulk issue produce unique, gap-free sequential serials
  await signInAs("admin@example.invalid");
  const concDrafts = [
    { key: "c1", sourceRow: 2, included: true, studentId: null, recipientName: "Concurrent One", recipientCode: null, values: { event_reason: "Race" } },
    { key: "c2", sourceRow: 3, included: true, studentId: null, recipientName: "Concurrent Two", recipientCode: null, values: { event_reason: "Race" } },
  ];
  const concPreview = ok(await bulkActions.previewBulkCertificatesAction({
    templateId, expectedVersionId: v1.id, title: "Concurrent Bulk", sourceKind: "csv", defaultIssueDate: "2026-12-11", drafts: concDrafts,
  }));
  const [singleRes, bulkRes] = await Promise.all([
    certActions.issueCertificateAction({
      templateId, expectedVersionId: v1.id, recipientName: "Concurrent Single", issueDate: "2026-12-11", values: { event_reason: "Race" },
    }),
    bulkActions.commitBulkCertificatesAction({
      templateId, expectedVersionId: v1.id, title: "Concurrent Bulk", sourceKind: "csv", defaultIssueDate: "2026-12-11", drafts: concDrafts, reviewToken: concPreview.reviewToken!,
    }),
  ]);
  assert.equal(singleRes.ok, true);
  assert.equal(bulkRes.ok, true);
  const allSerials = (await db.select({ serial: s.issuedCertificates.serialNumber }).from(s.issuedCertificates))
    .map((r) => r.serial).sort();
  assert.deepEqual(allSerials, [
    "CSE-BLK-2026-0001", "CSE-BLK-2026-0002", "CSE-BLK-2026-0003", "CSE-BLK-2026-0004",
    "CSE-BLK-2026-0005", "CSE-BLK-2026-0006", "CSE-BLK-2026-0007",
  ]);
  lines.push("Concurrent single and bulk issues allocate gap-free, strictly unique sequential serials (0005–0007).");

  // AC-07 & AC-08: Partial individual void, bulk reprint (skips voided), ZIP download, POST CSV export, then Void remaining
  const runDetailBefore = await store.loadBulkRunDetail(xlsxRun.runId!, "all");
  assert.ok(runDetailBefore && runDetailBefore.certificates.length === 2);
  const firstCert = runDetailBefore.certificates[0];
  ok(await certActions.voidCertificateAction({ certificateId: firstCert.id, reason: "Individual typo", confirmed: true }));

  const reprinted = ok(await bulkActions.recordBulkReprintAction({ runId: xlsxRun.runId!, note: "Printer jam" }));
  assert.equal(reprinted.reprintedCount, 1, "bulk reprint skips the individually voided certificate");

  // FIX-02 D-7: prepareBulkZipDownloadAction returns render payload with 0 DB/audit writes; recordBulkZipDownloadAction rejects stale active certificate sets with 0 writes and logs exactly 1 download on match.
  const prepRes = ok(await noWrite(() => bulkActions.prepareBulkZipDownloadAction({ runId: xlsxRun.runId! })));
  assert.equal(prepRes.payload?.certificates.length, 1, "ZIP prepare payload includes only active certificate and writes nothing");
  assert.equal(
    kind(await noWrite(() => bulkActions.recordBulkZipDownloadAction({ runId: xlsxRun.runId!, expectedActiveIds: [firstCert.id, prepRes.payload!.certificates[0].id] }))),
    "stale",
    "mismatched active certificate list during ZIP render is refused with zero audit writes",
  );
  const zipRes = ok(await bulkActions.recordBulkZipDownloadAction({ runId: xlsxRun.runId!, expectedActiveIds: prepRes.payload!.certificates.map((c) => c.id) }));
  assert.equal(zipRes.payload?.certificates.length, 1, "ZIP payload includes only active certificate");
  assert.ok(zipRes.payload!.registerCsv.startsWith("\uFEFF"), "ZIP register.csv has UTF-8 BOM");
  assert.match(zipRes.payload!.registerCsv, /'=HYPERLINK/, "formula cell neutralized in ZIP register.csv");

  // Run CSV export route: GET 405, cross-site Origin 403, valid POST 200 with UTF-8 BOM & formula escaping
  const getExport = await runExportRoute.GET();
  assert.equal(getExport.status, 405);
  const badOriginExport = await runExportRoute.POST(
    new Request(`http://localhost/certificates/bulk/${xlsxRun.runId}/export`, { method: "POST", headers: { host: "localhost", origin: "https://evil.example" } }),
    { params: Promise.resolve({ runId: String(xlsxRun.runId) }) },
  );
  assert.equal(badOriginExport.status, 403);
  const goodExport = await runExportRoute.POST(
    new Request(`http://localhost/certificates/bulk/${xlsxRun.runId}/export`, { method: "POST", headers: { host: "localhost", origin: "http://localhost" } }),
    { params: Promise.resolve({ runId: String(xlsxRun.runId) }) },
  );
  assert.equal(goodExport.status, 200);
  const exportBytes = new Uint8Array(await goodExport.arrayBuffer());
  assert.deepEqual([...exportBytes.slice(0, 3)], [0xef, 0xbb, 0xbf]);
  const exportText = new TextDecoder("utf-8").decode(exportBytes);
  assert.match(exportText, /নুসরাত জাহান/);
  assert.match(exportText, /'=HYPERLINK/);

  // Void remaining in run preserves individual void reason on cert #1 and voids cert #2
  const bulkVoided = ok(await bulkActions.voidBulkRunRemainingAction({ runId: xlsxRun.runId!, reason: "Event rescheduled", confirmed: true }));
  assert.equal(bulkVoided.voidedCount, 1);
  const runDetailAfter = await store.loadBulkRunDetail(xlsxRun.runId!, "all");
  assert.equal(runDetailAfter?.activeCount, 0);
  assert.equal(runDetailAfter?.voidedCount, 2);
  assert.equal(runDetailAfter?.certificates[0].voidReason, "Individual typo", "already-voided cert keeps original reason");
  assert.equal(runDetailAfter?.certificates[1].voidReason, "Event rescheduled");
  assert.equal(kind(await noWrite(() => bulkActions.recordBulkReprintAction({ runId: xlsxRun.runId! }))), "conflict");
  assert.equal(kind(await noWrite(() => bulkActions.prepareBulkZipDownloadAction({ runId: xlsxRun.runId! }))), "conflict");
  assert.equal(kind(await noWrite(() => bulkActions.recordBulkZipDownloadAction({ runId: xlsxRun.runId! }))), "conflict");

  // AC-05: Stale template version refusal after v2 activation
  const staleDrafts = [{ key: "s1", sourceRow: 2, included: true, studentId: null, recipientName: "Stale Check", recipientCode: null, values: { event_reason: "E" } }];
  const stalePrev = ok(await bulkActions.previewBulkCertificatesAction({
    templateId, expectedVersionId: v1.id, title: "Stale Run", sourceKind: "csv", defaultIssueDate: "2026-12-11", drafts: staleDrafts,
  }));
  const v2Created = ok(await certActions.createDraftVersionAction({ templateId, changeNote: "v2 bump" }));
  const detailV2 = await store.loadTemplateDetail(templateId, "all");
  const v2Draft = detailV2!.versions.find((v) => v.id === entityIdOf(v2Created))!;
  ok(await certActions.activateVersionAction({ versionId: v2Draft.id, expectedUpdatedAt: v2Draft.updatedAt }));
  const staleCommit = await noWrite(() => bulkActions.commitBulkCertificatesAction({
    templateId, expectedVersionId: v1.id, title: "Stale Run", sourceKind: "csv", defaultIssueDate: "2026-12-11", drafts: staleDrafts, reviewToken: stalePrev.reviewToken!,
  }));
  assert.equal(kind(staleCommit), "stale");
  lines.push("Bulk reprint, ZIP download, POST CSV export (UTF-8 BOM + formula safety), Void remaining (preserving earlier void reasons) and stale-version refusal all verified.");

  report(lines);
}

main().catch((error) => { console.error(error); process.exit(1); });
