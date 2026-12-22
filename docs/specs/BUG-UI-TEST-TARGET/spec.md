# BUG-UI-TEST-TARGET — `npm run test:ui` must not open the institutional database

Combined specification, sole checklist, verification record and handoff for a small bug.

Status: **Accepted ("Accept and merge", 22 December 2026) and merged into local `main` (`--no-ff`, branch kept); nothing pushed.**
Updated: 22 December 2026 (Asia/Dhaka)
Branch / base: `codex/bug-ui-test-target` from local `main` (`cbe83fa`); one checkout/writer, no additional worktrees.
Origin: [INST-MIG-01](../INST-MIG-01/spec.md) finding F-4, kept as a follow-up by [BUG-AUTO-MIGRATE](../BUG-AUTO-MIGRATE/spec.md) D-8; also F-20 in the [11 November review](../../reviews/CODE_AND_PLAN_REVIEW_2026-11-11.md). Local bug identifier; no GitHub issue exists and none is created.

## Authorization

On 22 December 2026 the owner said "Go for the next task". The handoff suggested this item, for inspection and specification only.

Later the same day the owner replied **"Approve as written"** to the specification committed at `db74046` (D-1–D-7, AC-01–AC-09, T-01–T-07). This authorizes T-03–T-06 on this branch for unchanged scope. Merging into local `main` (T-07) still needs the owner's acceptance after delivery.

## Problem

`npm run test:ui` runs `playwright test` with `playwright.config.ts`, which starts `npm run dev` on port 3000. Three things follow:

1. **It opens real data.** With `DATABASE_URL` and `PGLITE_DATA_DIR` unset, as they are in `.env.local` today, the server opens `.data/pglite-summer-2026`. BUG-AUTO-MIGRATE stops it from migrating that folder, but the folder is at `0037`, so the server starts and opens it.
2. **It kills that server hard.** On Windows, Playwright stops its server with `taskkill /T /F`. The process gets no signal and never closes the database. Embedded PGlite is not crash-safe (`scripts/ux-review.ts` already warns about this), so each run risks damaging the institutional folder.
3. **It can test whatever is already running.** `reuseExistingServer: true` accepts any server that answers on port 3000, including one the owner is using on institutional data.

As a result every issue since SAFE-01 has skipped `test:ui`, and its three tests are not part of regular verification.

## Inspected behavior (22 December 2026; `.data` not opened)

All probes used throwaway databases under `.tmp`, a temporary config and port 3200. They have been removed.

- **The hard kill is confirmed.** A stub server started by Playwright logged neither a signal nor a clean exit. After a real run the database folder still held `postmaster.pid`. That one copy reopened with its data intact (183 meetings, 38 journal rows); this does not show that every kill is safe.
- **The tests still pass.** `tests/routine-view.spec.ts` passed 3/3 with nothing published and 3/3 with a published routine.
- **Each run covers only half of the file.** Every test branches on whether a routine is published and accepts either state, so one database never exercises both, and a wrong state would go unnoticed.
- **Only one `next dev` can run per checkout.** Next.js 16 locks `.next/dev`. A second start exits and suggests `taskkill /PID <pid> /F`, which is dangerous advice if that server has institutional data open.
- **`npx playwright test` and editor extensions use the same config**, so a change to the npm script alone would leave the gap open.
- **Reusable parts exist.** `scripts/ux-review.ts` has `resolveReviewTarget` (only inside `.tmp/ux-review`; refuses `.data`, the configured `PGLITE_DATA_DIR` and `DATABASE_URL`) and `reviewEnvironment` (pins every database and auth variable, but fixes the address to port 3100). `src/db/review-publishable.ts` publishes review data and accepts only targets inside `.tmp/ux-review`.
- **Measured times:** building a database 27 s; publishing a copy 8 s; tests 70 s on a cold compile and 27 s warm.

## Decisions for the owner

| ID | Status | Rule |
|---|---|---|
| **D-1** | **Approved** | **Own disposable database.** `test:ui` always uses its own folders in `.tmp/ux-review/ui-test/`, rebuilt from the source fixture on every run. It never uses or deletes the `ux:review` database. It refuses to run if `DATABASE_URL` is set, and pins the database and auth variables so `.env` files cannot redirect it. |
| **D-2** | **Approved** | **Own server, never a reused one.** Port 3200, `reuseExistingServer: false`. If another dev server is running from this checkout, or port 3200 is taken, it stops before building anything, names the address and says to stop that server with Ctrl+C. It never kills a server it did not start. *Consequence:* `test:ui` and `ux:review` cannot run at the same time. |
| **D-3** | **Approved** | **Test both publication states in one command:** once with nothing published, then once with a published routine. Each pass states which one it expects, and fails if the page shows the other. Estimated 1.5–2.5 minutes in total. *Alternative:* the unpublished state only, about 35 s shorter, but the export, print and Week-view checks for a published routine stay unexercised. |
| **D-4** | **Approved** | **Close the side doors.** `playwright.config.ts` no longer contains `npm run dev`. Started without the launcher (`npx playwright test`, an editor extension), it stops with "Run `npm run test:ui`" and starts no server. |
| **D-5** | **Approved** | **Accept the hard kill for this server.** It only ever holds disposable data that the next run rebuilds. No custom shutdown is added. |
| **D-6** | **Approved** | **A regression check in `test:safety`:** a new group, `BUG-UI-TEST-TARGET`, proves the refusals, the pinned environment and D-4 without starting a browser or a server. |
| **D-7** | **Approved** | **Out of scope:** new browser tests or changes to what the existing ones check, other than the expected state in D-3; `test:ux`, which starts no server; adding `test:ui` to the required checks; CI; `npm run dev` and `npm start`; any change under `src/` or `drizzle/`; any operation on `.data`. |

## Scope

**Expected files:** `scripts/ui-test.ts` (new launcher), `playwright.config.ts`, `package.json` (`test:ui`), `scripts/ux-review.ts` (address parameter for `reviewEnvironment`; the default stays 3100), `tests/routine-view.spec.ts` (expected state), one check in `scripts/safety/` registered in `scripts/verify-safety.ts`, README, the brief and this record.

No change to product screens, permissions, schema or stored data.

## Acceptance criteria

| ID | Criterion | Evidence |
|---|---|---|
| AC-01 | `npm run test:ui` passes 3/3 in each publication state on databases inside `.tmp/ux-review/ui-test/`. | Command output |
| AC-02 | The file-metadata fingerprint of `.data/pglite-summer-2026` is the same before and after AC-01, and so is that of an existing `ux:review` database. | Fingerprints |
| AC-03 | `DATABASE_URL` set, or `PGLITE_DATA_DIR` overlapping the test folder: refused before any folder is created or removed. A hostile `.env.local` in a synthetic root does not change the target. | Safety group |
| AC-04 | With another dev server running from this checkout, or port 3200 taken: exit 1 with the D-2 message, nothing built, and the other server still answers. | Command output |
| AC-05 | `npx playwright test` without the launcher exits non-zero, names `npm run test:ui` and starts no server. | Safety group |
| AC-06 | A pass whose page shows the wrong publication state fails. | Deliberate mismatch run |
| AC-07 | After a pass, a failed test or a refusal, no process started by the command is left and port 3200 is free. | Process and port check |
| AC-08 | `ux:review` still starts on 3100 with its own database. `npm run typecheck`, `lint`, `test:domain`, `build`, and the `BUG-24`, `BUG-AUTO-MIGRATE` and new safety groups pass. | Command output |
| AC-09 | README and the brief no longer say that `test:ui` prepares the configured database. | Diff review |

The full safety sweep takes over an hour and is not proposed: no application or migration code changes.

## Checklist

- [x] **T-01** Inspect and specify (this document).
- [x] **T-02** Owner approval of D-1–D-7 ("Approve as written", 22 December 2026); recorded and committed.
- [x] **T-03** Launcher, config guard and pinned environment (AC-01–AC-05, AC-07).
- [x] **T-04** Both publication states with an expected state (AC-01, AC-06).
- [x] **T-05** Safety group and standard checks (AC-03, AC-05, AC-08).
- [x] **T-06** README, brief and this record (AC-09); present for acceptance.
- [x] **T-07** Owner accepted ("Accept and merge", 22 December 2026); merged into local `main` (`--no-ff`, branch kept).

## Verification (22 December 2026)

Implementation: `86a0056`, `ee7b7f9`. The institutional folder was never opened; its metadata fingerprint (1,442 files) is the same as before the work started.

| AC | Result | Evidence |
|---|---|---|
| AC-01 | Pass | `npm run test:ui`: 3/3 with nothing published and 3/3 with a published routine, exit 0. Run twice in full; the second run was on the final code. The first took 2 min 42 s, including a cold compile and with other checks running. |
| AC-02 | Pass | After the first full run, the fingerprints of `.data/pglite-summer-2026` and `.tmp/ux-review/pglite` matched those taken before it. |
| AC-03 | Pass | Safety group: `DATABASE_URL` and an overlapping `PGLITE_DATA_DIR` exit 1 with the test folders untouched; hostile `.env` files do not move the target. |
| AC-04 | Pass | Tried beside a running `test:ui` server (3200) and a running `ux:review` server (3100): exit 1, the address named, and the other server still returned 200. Folder times were compared in the first case and were unchanged. The busy-port case is in the safety group. |
| AC-05 | Pass | `npx playwright test` exits 1 with "Run `npm run test:ui`" and nothing listens on 3000 or 3200. |
| AC-06 | Pass | With the unpublished database in the published folder, all three tests fail on the expected state. |
| AC-07 | Pass | Port 3200 was free after a passing run, the failing run and the direct Playwright refusal; no dev-server lock was left. |
| AC-08 | Pass | `ux:review` with `--fresh` served on 3100. Typecheck, lint, `test:domain` and the default Turbopack `build` pass; so do the `BUG-UI-TEST-TARGET`, `BUG-24` (94 cases) and `BUG-AUTO-MIGRATE` safety groups. The full safety sweep was not run, as planned. |
| AC-09 | Pass | README and the brief describe the new behavior. |

Notes:

- **Added during verification: generated types are removed.** The first `build` after the browser tests failed because `.next/dev/types/routes.d.ts` did not parse. The file held one complete version followed by the tail of another, which points to overlapping writes by Next.js while a dev server starts. One of four sampled starts left it broken. [BUG-ATT-MARKS](../BUG-ATT-MARKS/spec.md) records a similar failure, and `npm run dev` and `ux:review` can still cause it. `test:ui` now deletes that generated folder after each pass, and the build passes straight after it. If a build fails this way after another dev server, delete `.next/dev/types`.
- **The existing `ux:review` database does not open.** `.tmp/ux-review/pglite` was already unreadable; its data files date from 28 November. It was put back as found, apart from its `postmaster.pid` marker. Rebuild it with `npm run ux:review '--' --fresh`.
- **Two `test:ui` runs started at the same moment** are not kept apart until the first one's server is up.

## Risks

- **Deleting the wrong folder.** The launcher rebuilds its folders on every run. Every removal goes through the `resolveReviewTarget` guard and is limited to `ui-test`.
- **Slow first compile.** The first page took 32 s of a 60 s test limit on this machine. The launcher should open the tested pages once before the tests start, rather than raise the limit.

## Handoff

Delivered and merged. The owner replied "Accept and merge" on 22 December 2026, covering `86a0056`, `ee7b7f9` and `24d95bf`. Next: the owner chooses the next bounded item from local `main` (candidates: `DEP-01A` / #19 local deployment-readiness preparation; `RUT-03` / #3 once D-05 is answered; `AUTH-01B` / #1 once live credentials exist), inspection and specification only. Nothing is pushed.
