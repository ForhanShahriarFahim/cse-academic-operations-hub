/**
 * CERT-01A domain tests (database-free): image magic-byte sniffing & PNG/JPEG
 * dimension parsing, page geometry, English & Bangla date formatting, serial
 * numbering, layout/field validation, issue validation, and UTF-8 BOM CSV export.
 */
import assert from "node:assert/strict";
import {
  CERT_BG_MAX_BYTES,
  CERT_MAX_FIELDS,
  CERT_MAX_OVERLAYS,
  CERT_SIG_MAX_BYTES,
  activationWarnings,
  backgroundNotices,
  certImageSizeRefusal,
  certificateRegisterCsv,
  checkCertificateImage,
  cleanCertFileName,
  defaultStarterLayout,
  formatCertificateDate,
  formatSerialNumber,
  issueFieldDefault,
  pickStudentFields,
  issueFormFields,
  pageGeometry,
  parseIsoDate,
  resolveFieldDisplayText,
  toBanglaDigits,
  validateIssueInput,
  validateLayout,
  validateTemplateDetails,
  type CertificateField,
  type CertificateLayout,
} from "../src/lib/certificates";

/** Build a minimal valid PNG header with IHDR width & height. */
function makePng(width: number, height: number, extraBytes = 0): Uint8Array {
  const out = new Uint8Array(24 + extraBytes);
  out.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], 0);
  const view = new DataView(out.buffer);
  view.setUint32(8, 13, false); // IHDR length
  out.set([0x49, 0x48, 0x44, 0x52], 12); // "IHDR"
  view.setUint32(16, width, false);
  view.setUint32(20, height, false);
  return out;
}

/** Build a minimal valid JPEG with APP0 + SOF0 width & height. */
function makeJpeg(width: number, height: number): Uint8Array {
  return new Uint8Array([
    0xff, 0xd8, // SOI
    0xff, 0xe0, 0x00, 0x04, 0x00, 0x00, // APP0 (length 4)
    0xff, 0xc0, 0x00, 0x0b, 0x08, // SOF0 (length 11, precision 8)
    (height >> 8) & 0xff, height & 0xff,
    (width >> 8) & 0xff, width & 0xff,
    0x03, 0x01, 0x11, 0x00,
    0xff, 0xd9, // EOI
  ]);
}

// 1. Image sniffing, dimension parsing & size/pixel guards (AC-02)
{
  const okBg = checkCertificateImage("folders/../../workshop-bg.png", makePng(3508, 2480), "background");
  assert.equal(okBg.ok, true);
  if (okBg.ok) {
    assert.equal(okBg.image.contentType, "image/png");
    assert.equal(okBg.image.widthPx, 3508);
    assert.equal(okBg.image.heightPx, 2480);
    assert.equal(okBg.image.suggestedOrientation, "landscape");
    assert.equal(okBg.image.lowResolutionWarning, false);
    assert.equal(okBg.image.fileName, "workshop-bg.png");
  }

  const okJpg = checkCertificateImage("Portrait.JPG", makeJpeg(1600, 2200), "background");
  assert.equal(okJpg.ok, true);
  if (okJpg.ok) {
    assert.equal(okJpg.image.contentType, "image/jpeg");
    assert.equal(okJpg.image.widthPx, 1600);
    assert.equal(okJpg.image.heightPx, 2200);
    assert.equal(okJpg.image.suggestedOrientation, "portrait");
  }

  // Non-blocking warnings for low DPI & orientation mismatch
  const lowDpi = backgroundNotices(800, 600, "portrait");
  assert.equal(lowDpi.length, 2);

  // Refusals: empty, SVG disguised as .png, PDF, oversized bytes, oversized pixels, corrupt bytes
  assert.equal(checkCertificateImage("empty.png", new Uint8Array(), "background").ok, false);
  assert.equal(checkCertificateImage("fake.png", new TextEncoder().encode("<svg onload=alert(1)/>"), "background").ok, false);
  assert.equal(checkCertificateImage("doc.pdf", new TextEncoder().encode("%PDF-1.7\n"), "background").ok, false);
  // DEP-01A D-5: exactly 4 MB is accepted; one byte more is refused by the server check and by the form's own check.
  assert.equal(CERT_BG_MAX_BYTES, 4 * 1024 * 1024);
  assert.equal(checkCertificateImage("exact.png", makePng(1000, 1000, CERT_BG_MAX_BYTES - 24), "background").ok, true);
  const over = checkCertificateImage("huge.png", makePng(1000, 1000, CERT_BG_MAX_BYTES - 23), "background");
  assert.match((over as { message: string }).message, /^huge\.png is 4\.0 MB\. Backgrounds can be up to 4 MB\.$/);
  assert.equal(certImageSizeRefusal({ name: "huge.png", size: CERT_BG_MAX_BYTES + 1 }, "background"), (over as { message: string }).message);
  assert.equal(certImageSizeRefusal({ name: "ok.png", size: CERT_BG_MAX_BYTES }, "background"), null);
  assert.equal(checkCertificateImage("bomb.png", makePng(6001, 2000), "background").ok, false);
  assert.equal(checkCertificateImage("sig-big.png", makePng(400, 100, CERT_SIG_MAX_BYTES), "signature").ok, false);
  assert.equal(checkCertificateImage("sig-wide.png", makePng(2001, 500), "signature").ok, false);
  assert.equal(checkCertificateImage("bad-hdr.png", new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]), "background").ok, false);
  assert.equal(checkCertificateImage("bad.jpg", new Uint8Array([0xff, 0xd8, 0xff, 0xd9]), "signature").ok, false);

  assert.equal(cleanCertFileName("  ..hidden\x07   file.png ", "image/png"), "hidden file.png");
}

// 2. Page geometry & exact pt/mm ratios (D-7)
{
  const a4L = pageGeometry("a4", "landscape");
  assert.equal(a4L.widthMm, 297);
  assert.equal(a4L.heightMm, 210);
  assert.equal(a4L.widthPt, 841.89);
  assert.equal(a4L.heightPt, 595.28);
  const letterP = pageGeometry("letter", "portrait");
  assert.equal(letterP.widthPt, 612);
  assert.equal(letterP.heightPt, 792);
}

// 3. Deterministic English & Bangla date formatting + civil date validation
{
  assert.equal(toBanglaDigits("2026-12-10"), "২০২৬-১২-১০");
  assert.equal(formatCertificateDate("2026-12-10", "long_en"), "10 December 2026");
  assert.equal(formatCertificateDate("2026-12-10", "short_en"), "10 Dec 2026");
  assert.equal(formatCertificateDate("2026-12-10", "dmy_slash"), "10/12/2026");
  assert.equal(formatCertificateDate("2026-12-10", "long_bn"), "১০ ডিসেম্বর ২০২৬");
  assert.equal(parseIsoDate("2026-02-29"), null); // 2026 is not a leap year
  assert.notEqual(parseIsoDate("2028-02-29"), null);
}

// 4. Template details & serial numbers
{
  const ok = validateTemplateDetails({ name: "  CSE Workshop  ", category: "participation", serialPrefix: "cse-wks", description: "Annual workshop" });
  assert.equal(ok.errors, null);
  assert.equal(ok.values?.serialPrefix, "CSE-WKS");

  const bad = validateTemplateDetails({ name: "X", category: "unknown", serialPrefix: "-BAD", description: "a".repeat(501) });
  assert.ok(bad.errors?.name && bad.errors?.category && bad.errors?.serialPrefix && bad.errors?.description);

  assert.equal(formatSerialNumber("cse-cert", 2026, 1), "CSE-CERT-2026-0001");
  assert.equal(formatSerialNumber("CSE-WKS", 2026, 10245), "CSE-WKS-2026-10245");
}

// 5. Layout validation, custom fields, overlays & bounds (AC-04)
{
  const starter = defaultStarterLayout();
  const checked = validateLayout(starter);
  assert.equal(checked.ok, true);
  assert.deepEqual(activationWarnings(starter), []);

  // Custom field + Bangla font + signature overlay
  const withCustom: CertificateLayout = {
    schemaVersion: 1,
    fields: [
      ...starter.fields,
      {
        id: "f-role",
        kind: "custom",
        key: "event_role",
        label: "Role",
        text: "Participant",
        sampleText: "অংশগ্রহণকারী",
        required: true,
        x: 20,
        y: 66,
        width: 60,
        fontFamily: "noto-serif-bn",
        fontSizePt: 16,
        fontWeight: 600,
        italic: false,
        uppercase: false,
        color: "#134228",
        align: "center",
        lineHeight: 1.3,
      },
    ],
    overlays: [{ id: "sig-1", fileId: 10, label: "Head of CSE", x: 64, y: 72, width: 20 }],
  };
  assert.equal(validateLayout(withCustom, new Set([10])).ok, true);
  assert.equal(validateLayout(withCustom, new Set([99])).ok, false); // wrong department / unavailable signature

  // Bounds overflow (x + width > 100) refused
  const overflow = structuredClone(starter);
  overflow.fields[0].x = 60;
  overflow.fields[0].width = 45;
  assert.equal(validateLayout(overflow).ok, false);

  // Too many fields / overlays refused
  const tooManyFields: CertificateLayout = {
    schemaVersion: 1,
    fields: Array.from({ length: CERT_MAX_FIELDS + 1 }, (_, i): CertificateField => ({
      ...starter.fields[0],
      id: `f-${i}`,
    })),
    overlays: [],
  };
  assert.equal(validateLayout(tooManyFields).ok, false);

  const tooManyOverlays: CertificateLayout = {
    schemaVersion: 1,
    fields: starter.fields,
    overlays: Array.from({ length: CERT_MAX_OVERLAYS + 1 }, (_, i) => ({ id: `o-${i}`, fileId: 1, label: `Sig ${i}`, x: 10, y: 70, width: 15 })),
  };
  assert.equal(validateLayout(tooManyOverlays).ok, false);

  // Custom key cannot collide with a standard key
  const collide = structuredClone(withCustom);
  collide.fields[collide.fields.length - 1].key = "recipient_name";
  assert.equal(validateLayout(collide).ok, false);

  // Activation warnings when recipient_name or serial_number is omitted
  const minimal: CertificateLayout = { schemaVersion: 1, fields: [starter.fields[0]], overlays: [] };
  assert.equal(activationWarnings(minimal).length, 2);
}

// 6. Issue input validation & field display resolution (English + Bangla)
{
  const layout = defaultStarterLayout();
  layout.fields.push({
    id: "f-date-bn",
    kind: "standard",
    key: "issue_date",
    label: "Issue date (Bangla)",
    text: "",
    sampleText: "",
    required: false,
    dateFormat: "long_bn",
    x: 56,
    y: 80,
    width: 36,
    fontFamily: "noto-sans-bn",
    fontSizePt: 11,
    fontWeight: 400,
    italic: false,
    uppercase: false,
    color: "#333333",
    align: "right",
    lineHeight: 1.2,
  });
  assert.deepEqual(issueFormFields(layout).map((f) => f.key), ["event_reason"]);

  const invalid = validateIssueInput({ layout, recipientName: " ", recipientCode: "00123", issueDate: "2026-02-30", values: {} });
  assert.equal(invalid.ok, false);
  if (!invalid.ok) {
    assert.ok(invalid.errors.recipientName && invalid.errors.issueDate && invalid.errors.field_event_reason);
  }

  const valid = validateIssueInput({
    layout,
    recipientName: "নুসরাত জাহান",
    recipientCode: "00221014004",
    issueDate: "2026-12-10",
    values: { event_reason: "CSE Fest 2026" },
  });
  assert.equal(valid.ok, true);
  if (valid.ok) {
    assert.equal(valid.resolved.recipientCode, "00221014004"); // leading zeroes preserved
    assert.equal(valid.resolved.issueYear, 2026);
    const snap = { ...valid.resolved.fieldValues, serial_number: "CSE-WKS-2026-0001" };
    assert.equal(resolveFieldDisplayText(layout.fields.find((f) => f.id === "f-date")!, snap), "10 December 2026");
    assert.equal(resolveFieldDisplayText(layout.fields.find((f) => f.id === "f-date-bn")!, snap), "১০ ডিসেম্বর ২০২৬");
    assert.equal(resolveFieldDisplayText(layout.fields.find((f) => f.id === "f-serial")!, snap), "CSE-WKS-2026-0001");
  }
}

// 7. Register CSV export: UTF-8 BOM + formula safety + Bangla preservation (AC-08)
{
  const csv = certificateRegisterCsv([
    {
      serialNumber: "CSE-WKS-2026-0001",
      status: "issued",
      templateName: "Workshop",
      versionNumber: 2,
      category: "participation",
      recipientName: "=cmd|' /C calc'!A0",
      recipientCode: "001234",
      issueDate: "2026-12-10",
      issuedByName: "Academic Admin",
      issuedAtDhaka: "10 Dec 2026, 14:15",
      reprintCount: 1,
      voidReason: null,
      replacesSerial: null,
    },
    {
      serialNumber: "CSE-PC-2026-0002",
      status: "voided",
      templateName: "Contest",
      versionNumber: 1,
      category: "achievement",
      recipientName: "নুসরাত জাহান",
      recipientCode: null,
      issueDate: "2026-12-10",
      issuedByName: "Head of CSE",
      issuedAtDhaka: "10 Dec 2026, 15:00",
      reprintCount: 0,
      voidReason: "Misspelled name",
      replacesSerial: null,
    },
  ]);
  assert.equal(csv.startsWith("\uFEFF"), true);
  assert.ok(csv.includes(`"'=cmd|' /C calc'!A0"`));
  assert.ok(csv.includes(`"নুসরাত জাহান"`));
  assert.ok(csv.includes(`"001234"`));
  assert.ok(csv.includes(`"Voided"`));
}

// AUDIT-01 M3: the two institution fields start from the current profile unless the template has its own text.
{
  const profile = { universityName: "Pundra University", departmentName: "Department of CSE" };
  const start = (key: string, defaultValue = "") => issueFieldDefault({ key, defaultValue }, profile);
  assert.deepEqual([start("institution_name"), start("department_name"), start("course"), start("institution_name", "Own text")],
    [profile.universityName, profile.departmentName, "", "Own text"]);
  assert.equal(issueFieldDefault({ key: "institution_name", defaultValue: "" }), "");
}
// AUDIT-01 M6: a second pick never keeps the first student's batch or course; typed text stays.
{
  const first = pickStudentFields({ batch: "", course: "", event: "Fest" }, {}, { batchLabel: "HSC 25", courses: ["CSE-101"] });
  assert.deepEqual(first.values, { batch: "HSC 25", course: "CSE-101", event: "Fest" });
  assert.deepEqual(pickStudentFields(first.values, first.picked, { batchLabel: null, courses: ["EEE-201"] }).values, { batch: "", course: "EEE-201", event: "Fest" });
  assert.deepEqual(pickStudentFields({ ...first.values, course: "Typed course" }, first.picked, { batchLabel: "HSC 26", courses: [] }).values,
    { batch: "HSC 26", course: "Typed course", event: "Fest" });
  // Picking the same student again, as when a reissue corrects a name, keeps the course; the next student still replaces it.
  const again = pickStudentFields(first.values, first.picked, { batchLabel: "HSC 25", courses: [] }, true);
  assert.deepEqual(again.values, first.values);
  assert.equal(pickStudentFields(again.values, again.picked, { batchLabel: null, courses: [] }).values.course, "");
}

console.log("CERT-01A certificate domain rules verified: PNG/JPEG sniffing & dimensions, page geometry, English/Bangla dates, serials, layouts, issue validation and safe UTF-8 CSV.");
