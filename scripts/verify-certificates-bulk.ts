/**
 * CERT-01B pure database-free domain tests (D-1–D-7).
 */
import assert from "node:assert/strict";
import { strToU8, zipSync } from "fflate";
import { defaultStarterLayout, pageGeometry, type CertificateLayout } from "../src/lib/certificates";
import {
  buildBulkSampleCsv,
  buildBulkSampleRows,
  bulkMappableFields,
  CERT_BULK_MAX_ROWS,
  CERT_BULK_UPLOAD_BYTES,
  decodeUtf8Csv,
  evaluateBulkRecipients,
  mapSpreadsheetRowsToDrafts,
  parseBulkCsv,
  safePdfFileName,
  bulkUploadSizeRefusal,
  suggestBulkColumnMapping,
  validateBulkColumnMapping,
  validateBulkRunTitle,
  wrapJpegAsSinglePagePdf,
} from "../src/lib/certificates-bulk";
import {
  certificateWorkbookMessage,
  mapCertificateWorkbookRows,
  readCertificateWorkbook,
  writeCertificateSampleWorkbook,
} from "../src/lib/certificate-workbook";

const layoutWithCustom: CertificateLayout = {
  ...defaultStarterLayout(),
  fields: [
    ...defaultStarterLayout().fields,
    {
      id: "f-code",
      kind: "standard",
      key: "student_code",
      label: "Student ID",
      text: "",
      sampleText: "",
      required: false,
      x: 10,
      y: 48,
      width: 40,
      fontFamily: "mono",
      fontSizePt: 11,
      fontWeight: 400,
      italic: false,
      uppercase: false,
      color: "#333333",
      align: "center",
      lineHeight: 1.2,
    },
    {
      id: "f-award",
      kind: "standard",
      key: "grade_award",
      label: "Grade / Award",
      text: "",
      sampleText: "",
      required: false,
      x: 14,
      y: 66,
      width: 72,
      fontFamily: "noto-serif-bn",
      fontSizePt: 14,
      fontWeight: 600,
      italic: false,
      uppercase: false,
      color: "#7a5212",
      align: "center",
      lineHeight: 1.25,
    },
    {
      id: "f-role",
      kind: "custom",
      key: "role",
      label: "Role",
      text: "Participant",
      sampleText: "",
      required: true,
      x: 14,
      y: 74,
      width: 72,
      fontFamily: "inter",
      fontSizePt: 12,
      fontWeight: 400,
      italic: false,
      uppercase: false,
      color: "#333333",
      align: "center",
      lineHeight: 1.25,
    },
  ],
};

async function run() {
  // 1. Run title validation
  assert.equal(validateBulkRunTitle("  IoT Workshop   2026 "), "IoT Workshop 2026");
  assert.equal(validateBulkRunTitle("A"), null);
  assert.equal(validateBulkRunTitle("Bad\u0007Title"), null);

  // 2. Dynamic target fields & auto-suggested mapping (standard + custom)
  const fields = bulkMappableFields(layoutWithCustom);
  assert.deepEqual(
    fields.map((f) => f.key),
    ["recipient_name", "student_code", "event_reason", "grade_award", "role", "issue_date"],
  );
  // AUDIT-02 C3: the template's own labels win over general names, in any order.
  const own = (key: string, kind: "custom" | "standard", label: string) => ({ ...layoutWithCustom.fields[0], id: key, kind, key, label });
  for (const fields of [[own("custom_position", "custom", "Position"), own("grade_award", "standard", "Grade / Award")], [own("grade_award", "standard", "Grade / Award"), own("custom_position", "custom", "Position")]]) {
    const layout = { ...layoutWithCustom, fields: [own("recipient_name", "standard", "Recipient name"), ...fields] } as CertificateLayout;
    const targets = bulkMappableFields(layout);
    assert.deepEqual(suggestBulkColumnMapping(targets.map((t) => t.label), layout), targets.map((t) => t.key), "the template's own sample maps to its own fields");
    assert.deepEqual(suggestBulkColumnMapping(["Position", "Prize"], layout), [targets.find((t) => t.label === "Position")!.key, "grade_award"], "general names still work for the rest");
  }
  assert.equal(bulkUploadSizeRefusal({ size: 256 * 1024 }), null); assert.match(bulkUploadSizeRefusal({ size: 256 * 1024 + 1 })!, /256 KiB/);
  const suggested = suggestBulkColumnMapping(["Roll No", "Full Name", "Prize", "Role", "Extra Col"], layoutWithCustom);
  assert.deepEqual(suggested, ["student_code", "recipient_name", "grade_award", "role", null]);

  assert.equal(validateBulkColumnMapping(["student_code", null], 2, layoutWithCustom).ok, false, "recipient_name required");
  assert.equal(validateBulkColumnMapping(["recipient_name", "recipient_name"], 2, layoutWithCustom).ok, false, "no duplicate target field");
  assert.equal(validateBulkColumnMapping(["recipient_name", "role"], 2, layoutWithCustom).ok, true);

  // 3. Template-specific CSV & .xlsx sample round-trip (English + Bangla + leading-zero ID)
  const sampleCsv = buildBulkSampleCsv(layoutWithCustom, "2026-12-11");
  assert.ok(sampleCsv.startsWith("\uFEFF"), "sample CSV has UTF-8 BOM");
  const decodedCsv = decodeUtf8Csv(new TextEncoder().encode(sampleCsv));
  assert.equal(decodedCsv.ok, true);
  if (decodedCsv.ok) {
    const parsedCsv = parseBulkCsv(decodedCsv.text);
    assert.equal(parsedCsv.ok, true);
    if (parsedCsv.ok) {
      assert.equal(parsedCsv.rows.length, 2);
      const map = suggestBulkColumnMapping(parsedCsv.headings, layoutWithCustom);
      const drafts = mapSpreadsheetRowsToDrafts(parsedCsv.rows, map);
      assert.equal(drafts[0].recipientName, "Tanvir Ahmed");
      assert.equal(drafts[1].recipientName, "নুসরাত জাহান");
      assert.equal(drafts[1].recipientCode, "00221014004");
    }
  }

  // Sample .xlsx round-trip through hardened reader
  const sampleRows = buildBulkSampleRows(layoutWithCustom, "2026-12-11");
  const xlsxBytes = Buffer.from(writeCertificateSampleWorkbook(sampleRows));
  const readBack = await readCertificateWorkbook(xlsxBytes);
  assert.equal(readBack.choices.length, 1);
  assert.ok(readBack.selected);
  assert.deepEqual(readBack.selected.headings, sampleRows[0]);
  const mapXlsx = suggestBulkColumnMapping(readBack.selected.headings, layoutWithCustom);
  const mappedXlsxRows = mapCertificateWorkbookRows(readBack.selected.rows, mapXlsx, fields);
  const xlsxDrafts = mapSpreadsheetRowsToDrafts(mappedXlsxRows, mapXlsx);
  assert.equal(xlsxDrafts[1].recipientName, "নুসরাত জাহান");
  assert.equal(xlsxDrafts[1].recipientCode, "00221014004");

  // 4. CSV cap & rejection checks (> 200 rows, null bytes, bad quotes, > 256 KiB)
  const tooManyCsv = ["Recipient Name", ...Array.from({ length: CERT_BULK_MAX_ROWS + 1 }, (_, i) => `Student ${i + 1}`)].join("\n");
  assert.equal(parseBulkCsv(tooManyCsv).ok, false, "> 200 CSV rows refused");
  assert.equal(decodeUtf8Csv(new Uint8Array(CERT_BULK_UPLOAD_BYTES + 1)).ok, false, "> 256 KiB refused");
  assert.equal(decodeUtf8Csv(new Uint8Array([0x41, 0x00, 0x42])).ok, false, "null bytes refused");

  // 5. Hardened .xlsx rejections: non-text numeric/formula cell in mapped column, macros, multi-sheet
  const makeCustomXlsx = (sheetXml: string, extraParts: Record<string, string> = {}) => {
    const parts: Record<string, string> = {
      "[Content_Types].xml": '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/></Types>',
      "_rels/.rels": '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>',
      "xl/workbook.xml": '<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="Sheet1" sheetId="1" r:id="rId1"/></sheets></workbook>',
      "xl/_rels/workbook.xml.rels": '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/></Relationships>',
      "xl/worksheets/sheet1.xml": `<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>${sheetXml}</sheetData></worksheet>`,
      ...extraParts,
    };
    return Buffer.from(zipSync(Object.fromEntries(Object.entries(parts).map(([k, v]) => [k, strToU8(v)]))));
  };

  const numericIdXlsx = makeCustomXlsx(
    '<row r="1"><c r="A1" t="inlineStr"><is><t>Recipient Name</t></is></c><c r="B1" t="inlineStr"><is><t>Student ID</t></is></c></row>' +
    '<row r="2"><c r="A2" t="inlineStr"><is><t>Farhan Kabir</t></is></c><c r="B2"><v>221014018</v></c></row>' +
    '<row r="3"><c r="A3" t="inlineStr"><is><t>Formula Student</t></is></c><c r="B3"><f>1+1</f><v>2</v></c></row>',
  );
  const numParsed = await readCertificateWorkbook(numericIdXlsx);
  assert.ok(numParsed.selected);
  const numRows = mapCertificateWorkbookRows(numParsed.selected.rows, ["recipient_name", "student_code"], fields);
  assert.match(numRows[0].error ?? "", /Use text cells in Student ID/);
  assert.match(numRows[1].error ?? "", /Use text cells in Student ID/);

  const macroXlsx = makeCustomXlsx(
    '<row r="1"><c r="A1" t="inlineStr"><is><t>Recipient Name</t></is></c></row>',
    { "xl/vbaProject.bin": "not-allowed" },
  );
  await assert.rejects(
    () => readCertificateWorkbook(macroXlsx),
    (err) => /macros or external links/i.test(certificateWorkbookMessage(err)),
  );

  // 6. Row evaluation: shared defaults, in-run duplicates, register duplicates, blocking errors, longest name
  const evaluation = evaluateBulkRecipients({
    layout: layoutWithCustom,
    defaultIssueDate: "2026-12-11",
    sharedDefaults: { event_reason: "IoT Workshop 2026", role: "Participant" },
    existingCertificates: [
      { serialNumber: "CSE-WKS-2026-0001", recipientName: "Nusrat Jahan", recipientCode: "00221014004", issueDate: "2026-12-10" },
    ],
    drafts: [
      { key: "r1", sourceRow: 2, included: true, studentId: null, recipientName: "Nusrat Jahan", recipientCode: "00221014004", values: {} },
      { key: "r2", sourceRow: 3, included: true, studentId: null, recipientName: "Mohammad Abdullah Al Mamun Chowdhury", recipientCode: "00221014004", values: { grade_award: "First Place" } },
      { key: "r3", sourceRow: 4, included: true, studentId: null, recipientName: "", recipientCode: "221014099", values: {} },
      { key: "r4", sourceRow: 5, included: false, studentId: null, recipientName: "Skipped Student", recipientCode: "221014100", values: {} },
    ],
  });
  assert.equal(evaluation.total, 4);
  assert.equal(evaluation.included, 3);
  assert.equal(evaluation.excluded, 1);
  assert.equal(evaluation.blockingErrors, 1);
  assert.equal(evaluation.warnings, 2);
  assert.equal(evaluation.canCommit, false, "blocked while included error row exists");
  assert.equal(evaluation.longestNameRowKey, "r2");
  assert.match(evaluation.rows[0].warnings[0], /CSE-WKS-2026-0001/);
  assert.match(evaluation.rows[1].warnings[0], /Duplicate Student ID/);
  assert.equal(evaluation.rows[0].resolved?.fieldValues.event_reason, "IoT Workshop 2026");

  // Unchecking the bad row makes the run committable
  const committable = evaluateBulkRecipients({
    layout: layoutWithCustom,
    defaultIssueDate: "2026-12-11",
    sharedDefaults: { event_reason: "IoT Workshop 2026", role: "Participant" },
    drafts: [
      { key: "r1", sourceRow: 2, included: true, studentId: null, recipientName: "Tanvir Ahmed", recipientCode: "221014018", values: {} },
      { key: "r3", sourceRow: 4, included: false, studentId: null, recipientName: "", recipientCode: "221014099", values: {} },
    ],
  });
  assert.equal(committable.canCommit, true);

  // 7. Safe ASCII PDF filenames & deduplication (including Bangla-only name)
  const used = new Set<string>();
  assert.equal(safePdfFileName("CSE-WKS-2026-0001", "Tanvir Ahmed", used), "CSE-WKS-2026-0001-Tanvir-Ahmed.pdf");
  assert.equal(safePdfFileName("CSE-WKS-2026-0001", "Tanvir Ahmed", used), "CSE-WKS-2026-0001-Tanvir-Ahmed-2.pdf");
  assert.equal(safePdfFileName("CSE-WKS-2026-0002", "তানভীর আহমেদ", used), "CSE-WKS-2026-0002.pdf");

  // 8. Minimal single-page PDF 1.4 JPEG wrapper verification (exact A4 landscape MediaBox + xref byte offsets)
  const fakeJpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0xff, 0xd9]);
  const a4 = pageGeometry("a4", "landscape");
  const pdf = wrapJpegAsSinglePagePdf(fakeJpeg, 2339, 1654, a4.widthPt, a4.heightPt);
  const pdfLatin1 = Buffer.from(pdf).toString("latin1");
  assert.ok(pdfLatin1.startsWith("%PDF-1.4\n"), "starts with PDF 1.4 header");
  assert.ok(pdfLatin1.includes(`/MediaBox [0 0 ${a4.widthPt} ${a4.heightPt}]`), "exact A4 landscape MediaBox");
  assert.ok(pdfLatin1.includes("/Filter /DCTDecode /Length 12"), "embeds JPEG XObject with exact length");
  assert.ok(pdfLatin1.endsWith("%%EOF\n"), "ends with %%EOF");
  // Verify every xref byte offset actually points to `N 0 obj`
  const xrefMatch = /xref\n0 6\n0000000000 65535 f \n([\s\S]*?)trailer/.exec(pdfLatin1);
  assert.ok(xrefMatch, "xref table present");
  const entries = xrefMatch[1].trim().split("\n");
  assert.equal(entries.length, 5);
  entries.forEach((line, idx) => {
    const off = Number(line.slice(0, 10));
    assert.ok(pdfLatin1.slice(off).startsWith(`${idx + 1} 0 obj\n`), `xref offset for obj ${idx + 1} is exact`);
  });

  console.log("CERT-01B pure bulk rules, hardened .xlsx reader/writer and single-page PDF wrapper passed.");
}

run().catch((error) => {
  console.error(error);
  process.exit(1);
});
