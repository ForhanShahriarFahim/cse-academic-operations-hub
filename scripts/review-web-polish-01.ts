/**
 * WEB-POLISH-01: compiled production review (AC-01 to AC-03, AC-06).
 * Starts the compiled Next.js server against an owned disposable PGlite copy,
 * checks /favicon.ico, /icon.svg, /apple-icon.png, /opengraph-image.png,
 * /robots.txt, absolute OpenGraph/Twitter meta tags, page titles, noindex
 * parity on /public/routine/official, zero /favicon.ico 404s in Edge, and
 * zero WCAG 2.1 A/AA regressions. Never touches .data/.
 *
 *   npx tsx scripts/review-web-polish-01.ts
 */
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { mkdirSync, rmSync } from "node:fs";
import net from "node:net";
import path from "node:path";
import { chromium } from "playwright";
import { overlapsDefaultPglite } from "../src/db/target";
import { populateSummerFixture } from "./safety/fixture";
import { createOwnedRun, migratePgliteDb, openOwnedPglite, removeOwnedRun } from "./safety/pglite";
import { REPO_ROOT } from "./safety/targets";

const AXE = path.join(REPO_ROOT, "node_modules/axe-core/axe.min.js");
const CAPTURES = path.join(REPO_ROOT, ".tmp", "web-polish-01", "browser");

const freePort = () => new Promise<number>((resolve, reject) => {
  const probe = net.createServer();
  probe.once("error", reject);
  probe.listen(0, "127.0.0.1", () => {
    const { port } = probe.address() as net.AddressInfo;
    probe.close(() => resolve(port));
  });
});

function pngSize(buf: Buffer): { width: number; height: number } {
  assert.ok(
    buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])),
    "expected PNG signature",
  );
  return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) };
}

async function main() {
  const run = createOwnedRun("web-polish-01");
  if (overlapsDefaultPglite(run.dataDir)) throw new Error("Refused: cannot open default PGlite directory.");
  const port = await freePort();
  const origin = `http://127.0.0.1:${port}`;
  const secret = randomBytes(32).toString("hex");
  let app: ReturnType<typeof spawn> | undefined;
  let log = "";

  try {
    const handle = await openOwnedPglite(run);
    try {
      await migratePgliteDb(handle.db);
      await populateSummerFixture(handle.db as unknown as Parameters<typeof populateSummerFixture>[0]);
    } finally {
      await handle.close();
    }

    app = spawn(process.execPath, [path.join(REPO_ROOT, "node_modules/next/dist/bin/next"), "start", "-p", String(port), "-H", "127.0.0.1"], {
      cwd: REPO_ROOT,
      stdio: ["ignore", "pipe", "pipe"],
      env: {
        ...process.env,
        DATABASE_URL: "",
        VERCEL: "",
        npm_lifecycle_event: "",
        PGLITE_DATA_DIR: run.dataDir,
        NODE_ENV: "production",
        BETTER_AUTH_SECRET: secret,
        BETTER_AUTH_URL: origin,
      } as NodeJS.ProcessEnv,
    });
    app.stdout!.on("data", (chunk) => { log += chunk; });
    app.stderr!.on("data", (chunk) => { log += chunk; });

    for (const deadline = Date.now() + 60_000; ;) {
      const health = await fetch(`${origin}/api/health`).catch(() => null);
      if (health?.status === 200) break;
      if (Date.now() > deadline) throw new Error(`Server did not start.\n${log.slice(-2000)}`);
      await new Promise((r) => setTimeout(r, 250));
    }

    // AC-01: icons and OpenGraph image served with 200 OK and exact formats/dimensions
    const icoRes = await fetch(`${origin}/favicon.ico`);
    assert.equal(icoRes.status, 200, "/favicon.ico");
    const icoBuf = Buffer.from(await icoRes.arrayBuffer());
    assert.equal(icoBuf.readUInt16LE(2), 1, "/favicon.ico ICO header");
    assert.equal(icoBuf.readUInt16LE(4), 2, "/favicon.ico contains 2 sizes");

    const svgRes = await fetch(`${origin}/icon.svg`);
    assert.equal(svgRes.status, 200, "/icon.svg");
    assert.match(svgRes.headers.get("content-type") ?? "", /image\/svg\+xml/);
    assert.ok((await svgRes.text()).includes("#134228"));

    const appleRes = await fetch(`${origin}/apple-icon.png`);
    assert.equal(appleRes.status, 200, "/apple-icon.png");
    assert.match(appleRes.headers.get("content-type") ?? "", /image\/png/);
    assert.deepEqual(pngSize(Buffer.from(await appleRes.arrayBuffer())), { width: 180, height: 180 });

    const ogRes = await fetch(`${origin}/opengraph-image.png`);
    assert.equal(ogRes.status, 200, "/opengraph-image.png");
    assert.match(ogRes.headers.get("content-type") ?? "", /image\/png/);
    assert.deepEqual(pngSize(Buffer.from(await ogRes.arrayBuffer())), { width: 1200, height: 630 });

    // AC-03: /robots.txt
    const robotsRes = await fetch(`${origin}/robots.txt`);
    assert.equal(robotsRes.status, 200, "/robots.txt");
    assert.match(robotsRes.headers.get("content-type") ?? "", /text\/plain/);
    const robotsText = await robotsRes.text();
    assert.match(robotsText, /User-Agent:\s*\*/i);
    assert.match(robotsText, /Allow:\s*\/\s*$/m);
    assert.match(robotsText, /Allow:\s*\/terms-of-use\s*$/m);
    assert.match(robotsText, /Allow:\s*\/api\/institution\/logo\//m);
    assert.match(robotsText, /Disallow:\s*\/public\/routine\/export/m);
    assert.match(robotsText, /Disallow:\s*\/api\//m);
    assert.match(robotsText, /Disallow:\s*\/login/m);
    assert.match(robotsText, /Disallow:\s*\/students/m);
    assert.doesNotMatch(robotsText, /Disallow:\s*\/public\/routine\/official/m, "D-3: official stays crawlable for noindex");

    // AC-02: HTML metadata, absolute og:image, titles, and noindex parity across public routes
    const routeChecks: Array<{ route: string; expectedTitle: string; noindex: boolean }> = [
      { route: "/", expectedTitle: "Pundra Academic Operations Portal", noindex: false },
      { route: "/about", expectedTitle: "About — Pundra Academic Operations Portal", noindex: false },
      { route: "/privacy", expectedTitle: "Privacy — Pundra Academic Operations Portal", noindex: false },
      { route: "/terms-of-use", expectedTitle: "Terms of use — Pundra Academic Operations Portal", noindex: false },
      { route: "/public/routine", expectedTitle: "Official Class Routine — Pundra Academic Operations Portal", noindex: false },
      { route: "/public/routine/official", expectedTitle: "Official Routine Package — Pundra Academic Operations Portal", noindex: true },
    ];

    const escapedOrigin = origin.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    for (const check of routeChecks) {
      const res = await fetch(`${origin}${check.route}`);
      assert.equal(res.status, 200, check.route);
      assert.equal(res.headers.get("x-robots-tag"), check.noindex ? "noindex" : null, `${check.route}: X-Robots-Tag`);
      const html = await res.text();
      assert.ok(html.includes(`<title>${check.expectedTitle}</title>`), `${check.route}: expected title "${check.expectedTitle}"`);
      const expectedUrl = check.route === "/" ? `${escapedOrigin}\\/?` : `${escapedOrigin}${check.route.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`;
      assert.match(html, new RegExp(`property="og:url" content="${expectedUrl}"`), `${check.route}: runtime og:url matches BETTER_AUTH_URL`);
      assert.match(html, new RegExp(`property="og:image" content="${escapedOrigin}/opengraph-image\\.png`), `${check.route}: runtime absolute og:image`);
      assert.match(html, /property="og:image:width" content="1200"/, `${check.route}: og:image:width`);
      assert.match(html, /property="og:image:height" content="630"/, `${check.route}: og:image:height`);
      assert.match(html, /property="og:image:alt" content="Pundra Academic Operations Portal[^"\n]+"/, `${check.route}: og:image:alt without newline`);
      assert.match(html, /name="twitter:card" content="summary_large_image"/, `${check.route}: twitter:card`);
      assert.match(html, new RegExp(`name="twitter:image" content="${escapedOrigin}/opengraph-image\\.png`), `${check.route}: runtime absolute twitter:image`);
      assert.match(html, /rel="icon"[^>]+href="\/favicon\.ico(?:\?[^"]*)?"/, `${check.route}: favicon link`);
      assert.match(html, /rel="icon"[^>]+href="\/icon\.svg(?:\?[^"]*)?"/, `${check.route}: svg icon link`);
      assert.match(html, /rel="apple-touch-icon"[^>]+href="\/apple-icon\.png(?:\?[^"]*)?"/, `${check.route}: apple-touch-icon link`);
      if (check.noindex) {
        assert.match(html, /name="robots" content="noindex, nofollow"/, `${check.route}: meta robots noindex`);
      } else {
        assert.doesNotMatch(html, /name="robots" content="[^"]*noindex/i, `${check.route}: must not emit noindex`);
      }
    }

    // Browser verification in compiled Edge: 0 network >= 400 (including /favicon.ico!), 0 axe violations, 0 overflow
    mkdirSync(CAPTURES, { recursive: true });
    const browser = await chromium.launch({ channel: "msedge" });
    try {
      const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
      const failedResponses: string[] = [];
      page.on("response", (res) => {
        if (res.status() >= 400) failedResponses.push(`${res.status()} ${res.url()}`);
      });

      for (const route of ["/", "/public/routine", "/public/routine/official", "/login"]) {
        await page.goto(`${origin}${route}`, { waitUntil: "networkidle" });
        await page.addScriptTag({ path: AXE });
        const violations = await page.evaluate(async () => {
          const runAxe = (window as unknown as { axe: { run(doc: Document, opts: object): Promise<{ violations: { id: string }[] }> } }).axe.run;
          return (await runAxe(document, { runOnly: ["wcag2a", "wcag2aa", "wcag21aa"] })).violations.map((v) => v.id);
        });
        assert.deepEqual(violations, [], `${route}: axe violations`);
        const overflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth);
        assert.equal(overflow, false, `${route}: horizontal overflow at 1440px`);
      }

      assert.deepEqual(failedResponses, [], `unexpected HTTP >= 400 responses in browser: ${failedResponses.join(", ")}`);
    } finally {
      await browser.close();
    }

    console.log("WEB-POLISH-01 compiled Edge/HTTP review passed (AC-01..AC-03, AC-06): icons, 1200x630 OG image, robots.txt, absolute meta tags, noindex parity, 0 favicon 404s, 0 axe violations.");
  } finally {
    if (app && app.exitCode === null) {
      const ended = new Promise((resolve) => app!.once("exit", resolve));
      app.kill();
      await ended;
    }
    rmSync(CAPTURES, { recursive: true, force: true });
    removeOwnedRun(run);
  }
}

main().catch((err) => { console.error(err); process.exit(1); });
