/**
 * AUTH-01A AC-06 fail-closed check: verifies `/api/auth/[...all]` returns 503
 * when `BETTER_AUTH_SECRET` is unset (without importing `auth-runtime.ts`).
 */
import assert from "node:assert/strict";
import { authConfigured, googleAuthConfigured } from "../../../src/lib/auth/provider";
import { GET, POST } from "../../../src/app/api/auth/[...all]/route";

async function run() {
  assert.equal(authConfigured, false, "authConfigured must be false without BETTER_AUTH_SECRET");
  assert.equal(googleAuthConfigured, false, "googleAuthConfigured must be false without Google credentials");
  const getRes = await GET(new Request("http://unconfigured.safe01.invalid/api/auth/get-session"));
  assert.equal(getRes.status, 503, `expected 503 for unconfigured GET /api/auth, got ${getRes.status}`);
  const postRes = await POST(new Request("http://unconfigured.safe01.invalid/api/auth/sign-out", { method: "POST" }));
  assert.equal(postRes.status, 503, `expected 503 for unconfigured POST /api/auth, got ${postRes.status}`);
  console.log(JSON.stringify({ lines: ["Unconfigured fail-closed check: /api/auth/[...all] GET & POST return 503 when BETTER_AUTH_SECRET is unset"] }));
}

run().then(() => process.exit(0)).catch((error) => {
  console.error(error);
  process.exit(1);
});
