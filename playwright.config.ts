import { randomBytes } from "node:crypto";
import { existsSync } from "node:fs";
import path from "node:path";
import { defineConfig } from "@playwright/test";
import { UI_TEST_ORIGIN, UI_TEST_PORT, requestedState, uiTestEnvironment, uiTestTarget } from "./scripts/ui-test";

/**
 * Started only by `npm run test:ui` (scripts/ui-test.ts), once per publication state. Anything else,
 * such as `npx playwright test` or an editor extension, stops here before a server starts. The
 * server always gets the disposable database of its state, never the configured one.
 */
const state = requestedState();
const target = uiTestTarget(state);
if (!existsSync(path.join(target, "PG_VERSION"))) throw new Error("The browser test database is missing. Run `npm run test:ui`, which builds it.");

export default defineConfig({
  testDir: "./tests",
  testIgnore: "ux/**",
  outputDir: `./test-results/ui-${state}`,
  globalSetup: "./scripts/ui-test-warm-up.ts",
  timeout: 60_000,
  expect: { timeout: 10_000 },
  fullyParallel: false,
  workers: 1,
  reporter: "line",
  use: {
    baseURL: UI_TEST_ORIGIN,
    channel: process.platform === "win32" ? "msedge" : undefined,
    headless: true,
    screenshot: "only-on-failure",
    trace: "retain-on-failure",
  },
  webServer: {
    command: `"${process.execPath}" node_modules/next/dist/bin/next dev -p ${UI_TEST_PORT}`,
    env: uiTestEnvironment(target, randomBytes(32).toString("hex")) as Record<string, string>,
    url: `${UI_TEST_ORIGIN}/api/health`,
    reuseExistingServer: false,
    timeout: 120_000,
  },
});
