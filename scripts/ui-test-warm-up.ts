/**
 * Playwright global setup for `npm run test:ui`: request the tested routes once, so that a cold
 * Next.js compile does not count against a test's time limit. The tests judge the responses.
 */
import { UI_TEST_ORIGIN } from "./ui-test";

export default async function warmUp() {
  for (const route of ["/public/routine", "/public/routine/export", "/routine/export", "/attendance", "/login"]) {
    await fetch(`${UI_TEST_ORIGIN}${route}`).then((response) => response.arrayBuffer());
  }
}
