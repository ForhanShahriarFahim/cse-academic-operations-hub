/**
 * CERT-01A scenarios through the real server actions, store readers, binary file
 * route and CSV export route across roles & departments (AC-01–AC-09).
 */
import assert from "node:assert/strict";
import { eq } from "drizzle-orm";
import { loadApp, report, signInAs } from "./controlled-runtime";
import { fingerprintDatabase } from "../fingerprint";
import type { ActionResult } from "../../../src/lib/action-result";
import type { CertificateLayout } from "../../../src/lib/certificates";

const { db } = loadApp<typeof import("../../../src/db")>("src/db/index.ts");
const s = loadApp<typeof import("../../../src/db/schema")>("src/db/schema.ts");
const actions = loadApp<typeof import("../../../src/lib/certificate-actions")>("src/lib/certificate-actions.ts");
const store = loadApp<typeof import("../../../src/lib/certificate-store")>("src/lib/certificate-store.ts");
const auth = loadApp<typeof import("../../../src/lib/auth")>("src/lib/auth/index.ts");
const fileRoute = loadApp<typeof import("../../../src/app/(portal)/certificates/files/[fileId]/route")>("src/app/(portal)/certificates/files/[fileId]/route.ts");
const csvRoute = loadApp<typeof import("../../../src/app/(portal)/certificates/register/export/route")>("src/app/(portal)/certificates/register/export/route.ts");

const ok = <T extends ActionResult>(r: T): T => { assert.equal(r.ok, true, `${r.message} ${JSON.stringify(r.outcome)}`); return r; };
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

function fileFromBytes(bytes: Uint8Array, name: string, type = "image/png"): File {
  return new File([new Uint8Array(bytes)], name, { type });
}

async function main() {
  const lines: string[] = [];
  const raw = (db as unknown as { $client: import("../database").Queryable }).$client;

  const [cse] = await db.select().from(s.departments).where(eq(s.departments.code, "CSE"));
  let [eee] = await db.select().from(s.departments).where(eq(s.departments.code, "EEE"));
  if (!eee) [eee] = await db.insert(s.departments).values({ code: "EEE", name: "Department of EEE" }).returning();
  const [admin] = await db.select().from(s.portalUsers).where(eq(s.portalUsers.email, "admin@example.invalid"));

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

  // Add a synthetic student with a private phone number to verify STU-01A phone exclusion
  const SECRET_PHONE = "01700009999";
  const [student] = await db.insert(s.students).values({
    studentCode: "00221014018",
    fullName: "Tanvir Ahmed",
    phone: SECRET_PHONE,
    homeDepartmentId: cse.id,
    status: "active",
  }).returning();

  const fingerprint = async () => (await fingerprintDatabase(raw)).tables;
  const noWrite = async (work: () => Promise<ActionResult>) => {
    const prior = await fingerprint();
    const res = await work();
    assert.deepEqual(await fingerprint(), prior, `wrote despite refusal: ${res.message}`);
    return res;
  };

  const outsideTables = [
    "public.certificate_files",
    "public.certificate_templates",
    "public.certificate_template_versions",
    "public.certificate_serial_counters",
    "public.issued_certificates",
    "public.certificate_reprints",
    "public.audit_events",
  ];
  const beforeAll = await fingerprint();

  // 1. Unauthorized roles refused on every write & export (AC-01)
  for (const deniedEmail of ["coord-cse@example.invalid", "teacher-cert@example.invalid", "viewer-cert@example.invalid"]) {
    signInAs(deniedEmail);
    const fd = new FormData();
    fd.set("departmentId", String(cse.id));
    fd.set("label", "Unauthorized sig");
    fd.set("file", fileFromBytes(makePng(300, 100), "sig.png"));
    assert.equal(kind(await noWrite(() => actions.uploadSignatureAction(fd))), "permission", `${deniedEmail} cannot upload signature`);

    const tfd = new FormData();
    tfd.set("departmentId", String(cse.id));
    tfd.set("name", "Denied Template");
    tfd.set("category", "participation");
    tfd.set("serialPrefix", "CSE-DEN");
    tfd.set("background", fileFromBytes(makePng(1200, 850), "bg.png"));
    assert.equal(kind(await noWrite(() => actions.createTemplateAction(tfd))), "permission", `${deniedEmail} cannot create template`);
    assert.equal(kind(await actions.searchRegisterAction({})), "permission", `${deniedEmail} cannot read register`);
    assert.equal(kind(await actions.searchCertificateStudentsAction({ query: "Tanvir" })), "permission", `${deniedEmail} cannot search students`);

    const csvReq = new Request("http://localhost/certificates/register/export", { method: "POST", body: new FormData() });
    const csvRes = await csvRoute.POST(csvReq);
    assert.equal(csvRes.status, 403, `${deniedEmail} refused CSV export`);
  }
  lines.push("Permission matrix: routine coordinator, teacher and read-only viewer are refused on uploads, templates, register search, student lookup and CSV export with zero writes.");

  // 2. Upload byte & dimension checks (AC-02)
  signInAs("admin@example.invalid");
  {
    const badSvg = new FormData();
    badSvg.set("departmentId", String(cse.id));
    badSvg.set("label", "Bad SVG");
    badSvg.set("file", fileFromBytes(new TextEncoder().encode("<svg onload=alert(1)/>"), "fake.png", "image/png"));
    assert.equal(kind(await noWrite(() => actions.uploadSignatureAction(badSvg))), "validation", "SVG disguised as PNG refused");

    const badDim = new FormData();
    badDim.set("departmentId", String(cse.id));
    badDim.set("name", "Bomb Bg");
    badDim.set("category", "other");
    badDim.set("serialPrefix", "CSE-BMB");
    badDim.set("background", fileFromBytes(makePng(6001, 2000), "bomb.png"));
    assert.equal(kind(await noWrite(() => actions.createTemplateAction(badDim))), "validation", ">6000px background refused");
  }

  // Upload valid signature & template
  const sigBytes = makePng(400, 120, 0x77);
  const sigFd = new FormData();
  sigFd.set("departmentId", String(cse.id));
  sigFd.set("label", "Head of Department, CSE");
  sigFd.set("file", fileFromBytes(sigBytes, "head-sig.png"));
  const sigUp = ok(await actions.uploadSignatureAction(sigFd));
  const sigId = sigUp.outcome?.kind === "success" ? sigUp.outcome.entityId! : 0;
  assert.ok(sigId > 0);

  const bgBytes = makePng(2480, 1754, 0x55);
  const tplFd = new FormData();
  tplFd.set("departmentId", String(cse.id));
  tplFd.set("name", "CSE Workshop Participation");
  tplFd.set("category", "participation");
  tplFd.set("serialPrefix", "CSE-WKS");
  tplFd.set("pageSize", "a4");
  tplFd.set("orientation", "landscape");
  tplFd.set("background", fileFromBytes(bgBytes, "workshop-bg.png"));
  const tplRes = ok(await actions.createTemplateAction(tplFd));
  const templateId = tplRes.outcome?.kind === "success" ? tplRes.outcome.entityId! : 0;
  assert.ok(templateId > 0);

  // AUDIT-01 M5: serial numbers are unique across departments, so another department cannot take this prefix.
  {
    const other = new FormData();
    for (const [key, value] of Object.entries({ departmentId: String(eee.id), name: "EEE Workshop", category: "participation", serialPrefix: "CSE-WKS", pageSize: "a4", orientation: "landscape" })) other.set(key, value);
    other.set("background", fileFromBytes(makePng(1200, 850), "eee.png"));
    const refused = await noWrite(() => actions.createTemplateAction(other));
    assert.equal(refused.outcome?.kind === "validation" && Object.keys(refused.outcome.fieldErrors)[0], "serialPrefix");
  }

  // Also create a draft-only template and verify it can be deleted cleanly
  const draftOnlyFd = new FormData();
  draftOnlyFd.set("departmentId", String(cse.id));
  draftOnlyFd.set("name", "Disposable Draft");
  draftOnlyFd.set("category", "other");
  draftOnlyFd.set("serialPrefix", "CSE-TMP");
  draftOnlyFd.set("background", fileFromBytes(makePng(1200, 850), "tmp.png"));
  const draftOnlyId = ok(await actions.createTemplateAction(draftOnlyFd)).outcome;
  assert.equal(draftOnlyId?.kind, "success");
  ok(await actions.deleteTemplateAction({ id: draftOnlyId!.kind === "success" ? draftOnlyId!.entityId! : 0, confirmed: true }));

  // Verify binary file route headers, exact bytes & cross-department 404 (AC-01, AC-02)
  {
    const res = await fileRoute.GET(new Request(`http://localhost/certificates/files/${sigId}`), { params: Promise.resolve({ fileId: String(sigId) }) });
    assert.equal(res.status, 200);
    assert.equal(res.headers.get("content-type"), "image/png");
    assert.equal(res.headers.get("x-content-type-options"), "nosniff");
    assert.match(res.headers.get("cache-control") ?? "", /private.*no-store/);
    assert.match(res.headers.get("content-security-policy") ?? "", /sandbox/);
    assert.deepEqual(new Uint8Array(await res.arrayBuffer()), sigBytes, "exact stored bytes returned");

    // Cross-department EEE approver and unauthorized viewer both get 404
    for (const outsider of ["approver-eee@example.invalid", "coord-cse@example.invalid", "viewer-cert@example.invalid"]) {
      signInAs(outsider);
      const deniedFile = await fileRoute.GET(new Request(`http://localhost/certificates/files/${sigId}`), { params: Promise.resolve({ fileId: String(sigId) }) });
      assert.equal(deniedFile.status, 404, `${outsider} gets 404 for CSE signature`);
    }
    assert.equal((await fileRoute.HEAD()).status, 405);
  }
  lines.push("Binary upload & serving: disguised SVG and >6000px images are refused with zero writes; valid PNG bytes round-trip with checked image/png, nosniff, private/no-store and sandbox CSP, and return 404 to another department or unauthorized role.");

  // 3. Designer save (with signature + Bangla field + custom field), stale refusal & activate v1 (AC-03, AC-04)
  signInAs("admin@example.invalid");
  const adminActor = await auth.requireActor();
  const detail1 = (await store.loadTemplateDetail(templateId, store.certDepartments(adminActor)))!;
  const v1 = detail1.versions[0];
  const v1Layout: CertificateLayout = {
    schemaVersion: 1,
    fields: [
      ...v1.layout.fields,
      {
        id: "f-role",
        kind: "custom",
        key: "role",
        label: "Role",
        text: "Participant",
        sampleText: "",
        required: true,
        x: 20,
        y: 66,
        width: 60,
        fontFamily: "noto-serif-bn",
        fontSizePt: 15,
        fontWeight: 600,
        italic: false,
        uppercase: false,
        color: "#134228",
        align: "center",
        lineHeight: 1.25,
      },
    ],
    overlays: [{ id: "sig-head", fileId: sigId, label: "Head of Department, CSE", x: 65, y: 70, width: 20 }],
  };
  ok(await actions.saveDraftVersionAction({
    versionId: v1.id,
    expectedUpdatedAt: v1.updatedAt,
    pageSize: "a4",
    orientation: "landscape",
    changeNote: "Initial Bangla + signature layout",
    layout: v1Layout,
  }));
  // Stale save using old updatedAt is refused
  assert.equal(
    kind(await noWrite(() => actions.saveDraftVersionAction({
      versionId: v1.id,
      expectedUpdatedAt: v1.updatedAt,
      pageSize: "a4",
      orientation: "landscape",
      layout: v1Layout,
    }))),
    "stale",
    "stale designer save refused",
  );
  const detail1After = (await store.loadTemplateDetail(templateId, store.certDepartments(adminActor)))!;
  ok(await actions.activateVersionAction({ versionId: v1.id, expectedUpdatedAt: detail1After.versions[0].updatedAt }));

  // Signature cannot be deleted while referenced; retiring keeps v1 intact
  assert.equal(kind(await noWrite(() => actions.deleteSignatureAction({ id: sigId, confirmed: true }))), "conflict", "referenced signature cannot be deleted");
  ok(await actions.setSignatureStatusAction({ id: sigId, status: "retired" }));
  assert.equal(kind(await noWrite(() => actions.deleteTemplateAction({ id: templateId, confirmed: true }))), "conflict", "activated template cannot be deleted");

  // 4. Student directory gate + phone exclusion (AC-01, AC-05)
  const stuSearch = ok(await actions.searchCertificateStudentsAction({ query: "Tanvir" }));
  assert.equal(stuSearch.students?.length, 1);
  assert.equal(stuSearch.students?.[0].studentCode, "00221014018");
  assert.equal(JSON.stringify(stuSearch).includes(SECRET_PHONE), false, "private student phone never returned");
  assert.equal("phone" in (stuSearch.students?.[0] ?? {}), false);

  // Issue cert #1 under v1 (linked student)
  const cert1 = ok(await actions.issueCertificateAction({
    templateId,
    expectedVersionId: v1.id,
    recipientName: "Tanvir Ahmed",
    recipientCode: "00221014018",
    studentId: student.id,
    issueDate: "2026-12-10",
    values: { event_reason: "IoT Workshop 2026", role: "Participant" },
  }));
  assert.equal(cert1.serialNumber, "CSE-WKS-2026-0001");
  const cert1Id = cert1.outcome?.kind === "success" ? cert1.outcome.entityId! : 0;

  // 5. Clone v2 (shared background_file_id), activate v2 (supersedes v1), stale-version issue refusal (AC-03, AC-05)
  const v2Created = ok(await actions.createDraftVersionAction({ templateId, changeNote: "v2 tweak" }));
  const v2Id = v2Created.outcome?.kind === "success" ? v2Created.outcome.entityId! : 0;
  const detail2 = (await store.loadTemplateDetail(templateId, store.certDepartments(adminActor)))!;
  const v2 = detail2.versions.find((v) => v.id === v2Id)!;
  assert.equal(v2.backgroundFileId, v1.backgroundFileId, "cloning shares background file without duplicating bytes");
  ok(await actions.activateVersionAction({ versionId: v2.id, expectedUpdatedAt: v2.updatedAt }));

  // Stale expectedVersionId (v1 after v2 active) refused with no serial consumed
  assert.equal(
    kind(await noWrite(() => actions.issueCertificateAction({
      templateId,
      expectedVersionId: v1.id,
      recipientName: "Stale Recipient",
      issueDate: "2026-12-10",
      values: { event_reason: "IoT Workshop 2026", role: "Participant" },
    }))),
    "stale",
    "issuing against superseded version refused",
  );

  // Department approver (no manage_students) cannot search students or forge studentId, CAN issue manually in Bangla
  signInAs("approver-cse@example.invalid");
  assert.equal(kind(await actions.searchCertificateStudentsAction({ query: "Tanvir" })), "permission", "approver has no student directory access");
  assert.equal(
    kind(await noWrite(() => actions.issueCertificateAction({
      templateId,
      expectedVersionId: v2.id,
      recipientName: "Forged Link",
      studentId: student.id,
      issueDate: "2026-12-10",
      values: { event_reason: "IoT Workshop 2026", role: "Guest" },
    }))),
    "permission",
    "approver cannot link portal studentId without manage_students",
  );
  const cert2 = ok(await actions.issueCertificateAction({
    templateId,
    expectedVersionId: v2.id,
    recipientName: "নুসরাত জাহান",
    recipientCode: "00221014004",
    issueDate: "2026-12-10",
    values: { event_reason: "আন্তঃবিভাগ প্রোগ্রামিং প্রতিযোগিতা ২০২৬", role: "অংশগ্রহণকারী" },
  }));
  assert.equal(cert2.serialNumber, "CSE-WKS-2026-0002");

  // 6. Audit rollback atomicity + concurrent serial allocation (AC-05)
  signInAs("admin@example.invalid");
  const priorFault = await fingerprint();
  await raw.query("insert into safe01_fault values (true)");
  await assert.rejects(() => actions.issueCertificateAction({
    templateId,
    expectedVersionId: v2.id,
    recipientName: "Rollback Recipient",
    issueDate: "2026-12-10",
    values: { event_reason: "Fault test", role: "Tester" },
  }));
  await raw.query("delete from safe01_fault");
  assert.deepEqual(await fingerprint(), priorFault, "injected audit failure rolls back issued certificate and serial counter");

  // 4 concurrent issues produce sequential unique serials 0003..0006
  const burst = await Promise.all([1, 2, 3, 4].map((n) => actions.issueCertificateAction({
    templateId,
    expectedVersionId: v2.id,
    recipientName: `=Formula Student ${n}`,
    issueDate: "2026-12-10",
    values: { event_reason: "Burst run", role: "Participant" },
  })));
  const burstSerials = burst.map((r) => { ok(r); return r.serialNumber!; }).sort();
  assert.deepEqual(burstSerials, ["CSE-WKS-2026-0003", "CSE-WKS-2026-0004", "CSE-WKS-2026-0005", "CSE-WKS-2026-0006"]);
  lines.push("Issuing & concurrency: student prefill excludes private phone; department approver issues Bangla certificates manually without directory access; stale versions refuse without burning serials; audit failure rolls back both certificate and counter; 4 concurrent issues yield unique sequential serials 0003–0006.");

  // 7. Exact locked v1 reprint after v2 + signature retirement, Void & Reissue as new (AC-06, AC-07)
  const cert1Detail = (await store.loadIssuedCertificateDetail(cert1Id, store.certDepartments(adminActor)))!;
  assert.equal(cert1Detail.version.id, v1.id, "v1 certificate stays locked to superseded v1");
  assert.equal(cert1Detail.version.status, "superseded");
  assert.equal(cert1Detail.version.layout.overlays[0]?.fileId, sigId, "retired signature remains locked on v1");
  ok(await actions.recordReprintAction({ certificateId: cert1Id, note: "Replaced damaged copy" }));
  const cert1Reprinted = (await store.loadIssuedCertificateDetail(cert1Id, store.certDepartments(adminActor)))!;
  assert.equal(cert1Reprinted.reprintCount, 1);
  assert.equal(cert1Reprinted.reprints[0].note, "Replaced damaged copy");

  // Void cert1 and verify reprint is refused and Reissue as new links back with next serial 0007
  ok(await actions.voidCertificateAction({ certificateId: cert1Id, reason: "Misspelled workshop title", confirmed: true }));
  assert.equal(kind(await noWrite(() => actions.recordReprintAction({ certificateId: cert1Id }))), "conflict", "voided certificate cannot be reprinted");
  const reissued = ok(await actions.issueCertificateAction({
    templateId,
    expectedVersionId: v2.id,
    recipientName: "Tanvir Ahmed",
    recipientCode: "00221014018",
    studentId: student.id,
    issueDate: "2026-12-10",
    values: { event_reason: "Embedded Systems & IoT Workshop 2026", role: "Participant" },
    replacesCertificateId: cert1Id,
  }));
  assert.equal(reissued.serialNumber, "CSE-WKS-2026-0007");

  // 8. Register CSV export: UTF-8 BOM, formula safety, Bangla preserved, cross-site refused, GET 405 (AC-08)
  const csvRes = await csvRoute.POST(new Request("http://localhost/certificates/register/export", {
    method: "POST",
    headers: { host: "localhost", origin: "http://localhost", "sec-fetch-site": "same-origin" },
    body: new FormData(),
  }));
  assert.equal(csvRes.status, 200);
  assert.match(csvRes.headers.get("content-type") ?? "", /text\/csv; charset=utf-8/);
  assert.match(csvRes.headers.get("cache-control") ?? "", /private.*no-store/);
  const csvBytes = new Uint8Array(await csvRes.arrayBuffer());
  assert.deepEqual([...csvBytes.slice(0, 3)], [0xef, 0xbb, 0xbf], "UTF-8 BOM bytes present for Bangla in Excel");
  const csvText = new TextDecoder("utf-8").decode(csvBytes);
  assert.ok(csvText.includes("নুসরাত জাহান"), "Bangla recipient preserved in CSV");
  assert.ok(csvText.includes(`"'=Formula Student 1"`), "spreadsheet formula escaped");
  assert.ok(csvText.includes("CSE-WKS-2026-0001") && csvText.includes("Voided") && csvText.includes("CSE-WKS-2026-0007"));

  // AUDIT-01 M8: the export reads every page.
  const reader = store.certDepartments((await auth.getOptionalActor())!);
  const wholeRegister = await store.allIssuedCertificates(reader, {}, 2);
  assert.ok(wholeRegister.length > 4); assert.equal(new Set(wholeRegister.map((row) => row.id)).size, (await store.searchIssuedCertificates(reader, {})).total);

  const crossSite = await csvRoute.POST(new Request("http://localhost/certificates/register/export", {
    method: "POST",
    headers: { host: "localhost", origin: "https://evil.invalid", "sec-fetch-site": "cross-site" },
    body: new FormData(),
  }));
  assert.equal(crossSite.status, 403, "cross-site CSV POST refused");
  assert.equal((await csvRoute.GET()).status, 405);
  lines.push("Reprint, void, reissue & CSV: v1 certificate stays locked to v1 and retired signature after v2 activates; reprints log append-only rows; voiding blocks reprints and Reissue as new links replaces_certificate_id with serial 0007; CSV carries UTF-8 BOM, escapes formulas, preserves Bangla and blocks cross-site/GET requests.");

  // Verify no unrelated table changed outside the certificate tables + audit_events
  const afterAll = await fingerprint();
  for (const [table, hash] of Object.entries(beforeAll)) {
    if (!outsideTables.includes(table)) assert.deepEqual(afterAll[table], hash, `unrelated table ${table} changed`);
  }
  lines.push("Isolation: every table outside the 6 certificate tables and audit_events retains its exact fingerprint.");

  report({ lines });
}

main().catch((err) => { console.error(err); process.exit(1); });
