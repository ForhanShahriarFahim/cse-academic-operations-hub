# BUG-UI-TEST-TARGET — `npm run test:ui` must not open the institutional database

Combined specification, sole checklist, verification record and handoff for a small bug.

Status: **Approved ("Approve as written", 22 December 2026); implementation in progress.**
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
- [ ] **T-03** Launcher, config guard and pinned environment (AC-01–AC-05, AC-07).
- [ ] **T-04** Both publication states with an expected state (AC-01, AC-06).
- [ ] **T-05** Safety group and standard checks (AC-03, AC-05, AC-08).
- [ ] **T-06** README, brief and this record (AC-09); present for acceptance.
- [ ] **T-07** After owner acceptance, merge into local `main` (`--no-ff`).

## Risks

- **Deleting the wrong folder.** The launcher rebuilds its folders on every run. Every removal goes through the `resolveReviewTarget` guard and is limited to `ui-test`.
- **Slow first compile.** The first page took 32 s of a 60 s test limit on this machine. The launcher should open the tested pages once before the tests start, rather than raise the limit.

## Handoff

Next action: T-03 on this branch. Nothing is pushed.
