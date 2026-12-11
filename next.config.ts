import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  serverExternalPackages: ["@electric-sql/pglite"],
  // In development Next.js logs every Server Function call with its arguments, which would
  // print one-time link tokens and passwords to the terminal (#49, AUTH-02 AC-13).
  logging: { serverFunctions: false },
  // CERT-01A D-2: one 5 MB certificate background plus its fields fits; application enforces 5 MB backgrounds,
  // 500 KB signatures, and leaves LEAVE-01B attachments enforced at 2 MB (3 per application).
  // Server actions keep Next.js's own origin check.
  experimental: { serverActions: { bodySizeLimit: "6mb" } },
  // AUTH-02: the set-password page carries a one-time token in its URL fragment.
  // Browsers never send fragments, but no page link should carry a referrer from it either.
  async headers() {
    return [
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
