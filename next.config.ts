import type { NextConfig } from "next";

import { UNSERVED_FILES } from "./src/db/build-files";

const nextConfig: NextConfig = {
  poweredByHeader: false,
  serverExternalPackages: ["@electric-sql/pglite"],
  // DEP-01A D-2: the database modules build paths from the project folder, so Next.js would list the
  // whole folder, private data included, as files the app needs. scripts/check-build-files.ts fails
  // `npm run build` if any of these still appears.
  outputFileTracingExcludes: { "/**": UNSERVED_FILES },
  // In development Next.js logs every Server Function call with its arguments, which would
  // print one-time link tokens and passwords to the terminal (#49, AUTH-02 AC-13).
  logging: { serverFunctions: false },
  // Deliberately above the app's own limits (4 MB backgrounds, 4 MB of leave files at once; DEP-01A D-5),
  // so that a file a little too large gets the app's explanation instead of a framework error.
  // Server actions keep Next.js's own origin check.
  experimental: { serverActions: { bodySizeLimit: "6mb" } },
  // AUTH-02: the set-password page carries a one-time token in its URL fragment.
  // Browsers never send fragments, but no page link should carry a referrer from it either.
  async headers() {
    return [
      // DEP-01A D-7: every response. Later entries win, so the stricter private rules below still apply.
      { source: "/:path*", headers: [
        { key: "X-Content-Type-Options", value: "nosniff" },
        { key: "X-Frame-Options", value: "DENY" },
        { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
      ] },
      // Only over HTTPS, so a local http:// server is unaffected. Subdomains are the university's to decide.
      { source: "/:path*", has: [{ type: "header", key: "x-forwarded-proto", value: "https" }], headers: [
        { key: "Strict-Transport-Security", value: "max-age=31536000" },
      ] },
      // DEP-01C D-6: this page lists approved phone numbers and emails. Search engines are asked not to list it;
      // it stays public to anyone with the link. Vercel also serves the page's data at official.rsc, so that is covered too.
      { source: "/public/routine/official:data(\\..*)?", headers: [{ key: "X-Robots-Tag", value: "noindex" }] },
      { source: "/set-password", headers: [{ key: "Referrer-Policy", value: "no-referrer" }, { key: "Cache-Control", value: "no-store" }] },
      { source: "/attendance/roster/print", headers: [{ key: "Cache-Control", value: "private, no-store, max-age=0" }] },
      // LEAVE-01B D-4: the printed application carries the private reason.
      { source: "/leave/:id/print", headers: [{ key: "Cache-Control", value: "private, no-store, max-age=0" }] },
      // CERT-01A D-7 & CERT-01B D-6: issued certificate prints carry private recipient identity and signature overlays.
      { source: "/certificates/issued/:id/print", headers: [{ key: "Cache-Control", value: "private, no-store, max-age=0" }] },
      { source: "/certificates/bulk/:runId/print", headers: [{ key: "Cache-Control", value: "private, no-store, max-age=0" }] },
      // GOV-01B D-5: honorarium sheets and top sheets carry teacher payment details.
      { source: "/extra-load/top-sheet/print", headers: [{ key: "Cache-Control", value: "private, no-store, max-age=0" }] },
      { source: "/extra-load/teacher/:id/print", headers: [{ key: "Cache-Control", value: "private, no-store, max-age=0" }] },
      { source: "/extra-load/claims/:id/print", headers: [{ key: "Cache-Control", value: "private, no-store, max-age=0" }] },
      { source: "/extra-load/batches/:id/print", headers: [{ key: "Cache-Control", value: "private, no-store, max-age=0" }] },
    ];
  },
};

export default nextConfig;
