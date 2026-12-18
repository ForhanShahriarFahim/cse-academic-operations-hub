/**
 * SET-01C (#14) pure domain verification: Institution Profile validation,
 * provisional acronym rules, PNG/JPEG logo sniffing/dimensions/500 KB cap,
 * and strict snapshot institutionHeader validation (AC-01).
 */
import assert from "node:assert/strict";
import {
  DEFAULT_INSTITUTION_HEADER,
  INSTITUTION_LOGO_MAX_BYTES,
  acronymDisplay,
  checkInstitutionLogo,
  fromPublishedInstitutionHeader,
  institutionLogoUrl,
  profileHasChanges,
  toPublishedInstitutionHeader,
  universityWithLocation,
  validateInstitutionProfileInput,
  validatePublishedInstitutionHeader,
} from "../src/lib/institution-profile";

function makePng(width: number, height: number, extraBytes = 0): Uint8Array {
  const buf = new Uint8Array(24 + extraBytes);
  buf.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], 0);
  buf.set([0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52], 8);
  const view = new DataView(buf.buffer);
  view.setUint32(16, width, false);
  view.setUint32(20, height, false);
  return buf;
}

function makeJpeg(width: number, height: number): Uint8Array {
  const buf = new Uint8Array([
    0xff, 0xd8, // SOI
    0xff, 0xc0, 0x00, 0x0b, 0x08, // SOF0, length 11, precision 8
    (height >> 8) & 0xff, height & 0xff,
    (width >> 8) & 0xff, width & 0xff,
    0x01, 0x01, 0x11, 0x00,
    0xff, 0xd9, // EOI
  ]);
  return buf;
}

// Defaults & formatting
assert.equal(universityWithLocation(DEFAULT_INSTITUTION_HEADER), "Pundra University of Science & Technology, Bogura.");
assert.equal(universityWithLocation({ universityName: "Example Univ", campusLocation: null }), "Example Univ");
assert.equal(universityWithLocation({ universityName: "Example Univ", campusLocation: "Dhaka." }), "Example Univ, Dhaka.");
assert.equal(acronymDisplay({ acronym: "PUST", acronymConfirmed: false }), "PUST (provisional)");
assert.equal(acronymDisplay({ acronym: "PUST", acronymConfirmed: true }), "PUST");
assert.equal(acronymDisplay({ acronym: null, acronymConfirmed: false }), "Not set");
assert.equal(institutionLogoUrl(7), "/api/institution/logo/7");
assert.equal(institutionLogoUrl(null), null);
assert.equal(institutionLogoUrl(0), null);

// Profile validation
const valid = validateInstitutionProfileInput({
  universityName: "  Pundra University of Science & Technology  ",
  departmentName: "Department of Computer Science & Engineering",
  departmentShortName: "Department of CSE",
  programmeName: "B.Sc. in CSE",
  campusLocation: "Bogura",
  acronym: "PUST",
  acronymConfirmed: false,
  portalTitle: "Pundra Academic Operations",
  expectedRevision: "1",
});
assert.equal(valid.ok, true);
if (valid.ok) {
  assert.equal(valid.value.universityName, "Pundra University of Science & Technology");
  assert.equal(valid.value.expectedRevision, 1);
  assert.equal(profileHasChanges(DEFAULT_INSTITUTION_HEADER, valid.value), false, "identical values are a no-op");
  assert.equal(profileHasChanges(DEFAULT_INSTITUTION_HEADER, { ...valid.value, acronymConfirmed: true }), true);
}

// Blank acronym forces acronymConfirmed=false
const noAcronym = validateInstitutionProfileInput({
  universityName: "Example University",
  departmentName: "Department of CSE",
  departmentShortName: "CSE",
  programmeName: "B.Sc. in CSE",
  acronym: "   ",
  acronymConfirmed: true,
  portalTitle: "Portal",
  expectedRevision: 2,
});
assert.equal(noAcronym.ok, true);
if (noAcronym.ok) {
  assert.equal(noAcronym.value.acronym, null);
  assert.equal(noAcronym.value.acronymConfirmed, false);
}

// Reject invalid inputs
const bad = validateInstitutionProfileInput({
  universityName: "A",
  departmentName: "",
  departmentShortName: "X",
  programmeName: "B",
  acronym: "<script>",
  portalTitle: "P",
  changeReason: "x".repeat(501),
  expectedRevision: 0,
});
assert.equal(bad.ok, false);
if (!bad.ok) {
  assert.ok(bad.errors.universityName);
  assert.ok(bad.errors.departmentName);
  assert.ok(bad.errors.acronym);
  assert.ok(bad.errors.changeReason);
  assert.ok(bad.errors.form);
}

// Logo image validation (D-2)
const okPng = checkInstitutionLogo("emblem.png", makePng(256, 256));
assert.equal(okPng.ok, true);
if (okPng.ok) {
  assert.equal(okPng.image.contentType, "image/png");
  assert.equal(okPng.image.widthPx, 256);
  assert.equal(okPng.image.heightPx, 256);
}
const okJpg = checkInstitutionLogo("crest.jpg", makeJpeg(512, 512));
assert.equal(okJpg.ok, true);
if (okJpg.ok) assert.equal(okJpg.image.contentType, "image/jpeg");

// Reject SVG (even renamed .png), empty, oversized, too small, too large, corrupt
const svgBytes = new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>');
assert.equal(checkInstitutionLogo("evil.png", svgBytes).ok, false, "SVG renamed .png must be rejected");
assert.equal(checkInstitutionLogo("empty.png", new Uint8Array()).ok, false);
assert.equal(checkInstitutionLogo("huge.png", makePng(256, 256, INSTITUTION_LOGO_MAX_BYTES)).ok, false);
assert.equal(checkInstitutionLogo("tiny.png", makePng(12, 12)).ok, false);
assert.equal(checkInstitutionLogo("giant.png", makePng(2001, 500)).ok, false);
assert.equal(checkInstitutionLogo("corrupt.png", new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0])).ok, false);

// Published snapshot institutionHeader validation & fallback
const pub = toPublishedInstitutionHeader({ ...DEFAULT_INSTITUTION_HEADER, logoAssetId: 42 });
const validated = validatePublishedInstitutionHeader({ ...pub, extraSneakyField: "dropped" });
assert.deepEqual(validated, pub);
assert.equal(fromPublishedInstitutionHeader(validated).logoUrl, "/api/institution/logo/42");
assert.deepEqual(fromPublishedInstitutionHeader(undefined), DEFAULT_INSTITUTION_HEADER);
assert.equal(validatePublishedInstitutionHeader({ ...pub, logoAssetId: -1 }), null);
assert.equal(validatePublishedInstitutionHeader({ ...pub, universityName: "" }), null);
assert.equal(validatePublishedInstitutionHeader("bad"), null);

console.log("SET-01C institution profile domain verification passed: fields, acronym, PNG/JPEG logo bounds, and snapshot header projection.");
