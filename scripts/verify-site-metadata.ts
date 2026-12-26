/**
 * WEB-POLISH-01: Pure, database-free verification for site metadata, crawler
 * rules, static icon/OpenGraph assets, and Google id_token email extraction.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import {
  buildPublicPageMetadata,
  buildRobotsRules,
  OG_IMAGE_ALT,
  resolveMetadataBase,
  SITE_NAME,
} from "../src/lib/site-metadata";
import { googleIdTokenEmail } from "../src/lib/auth/account-policy";

const REPO_ROOT = path.resolve(__dirname, "..");

// 1. resolveMetadataBase precedence and fallback safety
assert.equal(
  resolveMetadataBase({
    BETTER_AUTH_URL: "https://cse-academic-ops.vercel.app/login?foo=1",
    VERCEL_PROJECT_PRODUCTION_URL: "other.vercel.app",
    VERCEL_URL: "preview.vercel.app",
  }).href,
  "https://cse-academic-ops.vercel.app/",
  "BETTER_AUTH_URL takes precedence and strips path/query to origin",
);
assert.equal(
  resolveMetadataBase({
    VERCEL_PROJECT_PRODUCTION_URL: "cse-academic-ops.vercel.app",
    VERCEL_URL: "preview-123.vercel.app",
  }).href,
  "https://cse-academic-ops.vercel.app/",
  "VERCEL_PROJECT_PRODUCTION_URL adds https:// when scheme omitted",
);
assert.equal(
  resolveMetadataBase({ VERCEL_URL: "preview-123.vercel.app" }).href,
  "https://preview-123.vercel.app/",
  "VERCEL_URL falls back cleanly",
);
assert.equal(
  resolveMetadataBase({ BETTER_AUTH_URL: "ftp://bad.invalid", VERCEL_URL: "not a url" }).href,
  "http://localhost:3000/",
  "non-http schemes and invalid values fall back safely to localhost",
);
assert.equal(resolveMetadataBase({}).href, "http://localhost:3000/");

// 2. buildPublicPageMetadata preserves OG siteName/type/locale, Twitter card, and optional noindex
const routineMeta = buildPublicPageMetadata({
  title: "Official Class Routine",
  description: "Published routine.",
  path: "/public/routine",
});
assert.equal(routineMeta.title, "Official Class Routine");
assert.equal((routineMeta.openGraph as { title?: string })?.title, `Official Class Routine — ${SITE_NAME}`);
assert.equal((routineMeta.openGraph as { siteName?: string })?.siteName, SITE_NAME);
assert.equal((routineMeta.openGraph as { url?: string })?.url, "/public/routine");
assert.equal((routineMeta.openGraph as { images?: Array<{ url: string }> })?.images?.[0]?.url, "/opengraph-image.png");
assert.equal((routineMeta.twitter as { card?: string })?.card, "summary_large_image");
assert.equal((routineMeta.twitter as { images?: Array<{ url: string }> })?.images?.[0]?.url, "/opengraph-image.png");
assert.equal(routineMeta.robots, undefined);

const officialMeta = buildPublicPageMetadata({
  title: "Official Routine Package",
  description: "Official routine sheets.",
  path: "/public/routine/official",
  noindex: true,
});
assert.deepEqual(officialMeta.robots, { index: false, follow: false });

// 3. buildRobotsRules matches D-3 under RFC 9309 longest-prefix precedence
const robots = buildRobotsRules();
const rule = Array.isArray(robots.rules) ? robots.rules[0] : robots.rules;
assert.equal(rule.userAgent, "*");
const allow = (Array.isArray(rule.allow) ? rule.allow : [rule.allow]).filter((v): v is string => typeof v === "string");
const disallow = (Array.isArray(rule.disallow) ? rule.disallow : [rule.disallow]).filter((v): v is string => typeof v === "string");
const rfc9309Allowed = (pathname: string): boolean => {
  const matches: Array<{ allow: boolean; len: number }> = [
    ...allow.filter((p) => pathname.startsWith(p)).map((p) => ({ allow: true, len: p.length })),
    ...disallow.filter((p) => pathname.startsWith(p)).map((p) => ({ allow: false, len: p.length })),
  ];
  if (!matches.length) return true;
  matches.sort((a, b) => b.len - a.len || Number(b.allow) - Number(a.allow));
  return matches[0].allow;
};
for (const allowedPath of ["/", "/about", "/privacy", "/terms-of-use", "/public/routine", "/public/routine/official", "/api/institution/logo/1"]) {
  assert.equal(rfc9309Allowed(allowedPath), true, `RFC 9309 must allow ${allowedPath}`);
}
for (const blockedPath of ["/public/routine/export", "/api/auth/session", "/api/health", "/login", "/set-password", "/forbidden", "/terms", "/terms/1", "/students", "/access"]) {
  assert.equal(rfc9309Allowed(blockedPath), false, `RFC 9309 must disallow ${blockedPath}`);
}
assert.equal(
  disallow.includes("/public/routine/official"),
  false,
  "D-3: /public/routine/official stays crawlable so search engines read X-Robots-Tag: noindex",
);

// 4. Static icon and OpenGraph files exist with exact expected formats and dimensions
const appDir = path.join(REPO_ROOT, "src", "app");
const svg = readFileSync(path.join(appDir, "icon.svg"), "utf8");
assert.ok(svg.includes("<svg") && svg.includes("#134228") && svg.includes("#f0c98a"), "icon.svg uses portal palette");

const ico = readFileSync(path.join(appDir, "favicon.ico"));
assert.equal(ico.readUInt16LE(0), 0, "favicon.ico reserved header");
assert.equal(ico.readUInt16LE(2), 1, "favicon.ico icon type");
assert.equal(ico.readUInt16LE(4), 2, "favicon.ico packs 16x16 and 32x32");
assert.deepEqual([ico.readUInt8(6), ico.readUInt8(22)], [16, 32], "favicon.ico sizes");

function pngDimensions(filePath: string): { width: number; height: number } {
  const buf = readFileSync(filePath);
  assert.ok(buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])), `${filePath}: PNG signature`);
  return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) };
}
assert.deepEqual(pngDimensions(path.join(appDir, "apple-icon.png")), { width: 180, height: 180 });
assert.deepEqual(pngDimensions(path.join(appDir, "opengraph-image.png")), { width: 1200, height: 630 });
const ogAltRaw = readFileSync(path.join(appDir, "opengraph-image.alt.txt"), "utf8");
assert.equal(ogAltRaw, OG_IMAGE_ALT, "opengraph-image.alt.txt matches OG_IMAGE_ALT with no trailing newline");

// 5. googleIdTokenEmail strictness (D-5)
const encodeJwt = (payload: unknown) =>
  `${Buffer.from(JSON.stringify({ alg: "RS256" })).toString("base64url")}.${Buffer.from(JSON.stringify(payload)).toString("base64url")}.sig`;
assert.equal(googleIdTokenEmail(encodeJwt({ email: "  Admin@Example.Invalid ", email_verified: true })), "admin@example.invalid");
assert.equal(googleIdTokenEmail(encodeJwt({ email: "admin@example.invalid", email_verified: false })), null);
assert.equal(googleIdTokenEmail(encodeJwt({ email: "admin@example.invalid", email_verified: "true" })), null);
assert.equal(googleIdTokenEmail(encodeJwt({ email: "", email_verified: true })), null);
assert.equal(googleIdTokenEmail("not-a-jwt"), null);
assert.equal(googleIdTokenEmail(null), null);

console.log("WEB-POLISH-01 metadata, robots, static icon/OG dimensions, and Google id_token email checks passed.");
