# BUG-GOV-01B-FIXTURE — Repair date-sensitive GOV-01B safety fixture & full 94-group sweep

Combined specification, sole checklist, verification record, and handoff for a bounded test-hygiene bug fix.

Status: **Accepted, merged into `main`, and synchronized to GitHub (18 December 2026)**
Updated: 18 December 2026 (Asia/Dhaka)
Branch / base: `codex/bug-gov-01b-fixture` from `main` (`7f8a432`); one checkout/writer, no additional worktrees.
Parent / origin: Pre-existing date-sensitive test fixture in `scripts/safety/children/extra-load-gov-scenarios.ts` (from [GOV-01B / #15](../GOV-01B/verification.md)), disclosed during `AUTH-01A` and `SET-01C`. No new GitHub issue created.

## Authorization and decisions

On 18 December 2026, the owner selected **`(Recommended) Repair date-sensitive GOV-01B test fixture + full 94-group safety sweep (local, no schema change or external gate)`** for T-01 inspection and specification (`ee8cc0a`), and then replied **`"Approve as recommended"`**, approving D-1–D-2 as recommended and authorizing T-02–T-04 on `codex/bug-gov-01b-fixture`. Delivery acceptance, local merge into `main` (T-05), remote GitHub push, and any institutional `.data/` operation remain separate and unauthorized until delivery review.

| ID | Status | Approved rule |
|---|---|---|
| **D-1** | **Approved** | Replace hardcoded `paidDate: "2026-12-15"` (lines 228, 236, 244) in `scripts/safety/children/extra-load-gov-scenarios.ts` with `const batchPaidDate = b2.minApprovedDate \|\| dhakaToday()` (matching the server's exact `minApprovedDate` on any date, including across midnight Dhaka rollovers), and replace hardcoded `paidDate: "2026-12-20"` (line 298, post-term settlement after Summer 2026 `endDate = "2026-09-30"`) with `const postTermPaidDate = [bCompleted.minApprovedDate \|\| dhakaToday(), "2026-12-20"].sort().at(-1)!` (guaranteed both `>= minApprovedDate` and strictly after Summer 2026's end date in 2026 and all future years). Keep `"2020-01-01"` on line 225 (`paid_date before approval date refused`) unchanged. Zero changes to application code, `validatePaidDate`, schema, or migrations. |
| **D-2** | **Approved** | After applying D-1, run `tsc --noEmit`, `npm run lint`, all 43 `npm run test:domain` scripts, default `npm run build` (Next.js 16.3.4 Turbopack), and an unbroken full **94-group** `npm run test:safety` sweep across both disposable PGlite and disposable PostgreSQL 17.11 (`SAFE01_PG_BIN`), verifying institutional `.data/` metadata invariance. If any unrelated pre-existing safety group fails during the 94-group sweep, stop and report it honestly as a separate finding for owner direction rather than silently expanding scope beyond this test fixture. |
| **D-3** | **Approved (18 December 2026 amendment)** | Retire the stale 18 November 2026 (`d6e3cdb`) output-snapshot diff in `scripts/safety/performance.check.ts` (which broke because later accepted slices `RB-02B`, `AUTH-01A`, and `SET-01C` intentionally added `meetingRevisions`, `publishPhone`/`publishEmail`, and `institution` to `PortalData`), while keeping 100% of live bounded-read assertions and 2-term vs 20-term projection/viewer parity checks in `scripts/safety/children/performance-scenarios.ts` intact. Keep historical `output/perf-01/baseline-*.json` and `verified-*.json` artifacts untouched in Git (stop overwriting tracked `output/perf-01/verified-*.json` during normal safety runs), and complete the unbroken full **94-group** both-adapter sweep (continuing to stop and report honestly if any further unrelated group fails). |

## Inspected baseline and reproduction (18 December 2026)

1. **Root cause in inspected code:**
   - `src/lib/extra-load-claim-actions.ts` (`markPaymentBatchPaidAction`, lines 818–828) checks the batch `paymentFingerprint` first (line 818), then computes `minApprovedDate = approvedDates.at(-1)` using `dhakaToday(c.approvedAt)` (lines 822–823), validates `validatePaidDate(input.paidDate, minApprovedDate)` (lines 824–825), and only then enters `auditedChange("extra_load_payment_batch.mark_paid", ...)` (line 828).
   - `src/lib/extra-load-claims.ts` (`validatePaidDate`, lines 129–133) refuses any `paidDate < minApprovedDate` (`"Payment date (...) cannot be earlier than the latest claim approval date (...)."`).
   - `src/lib/extra-load-claim-store.ts` (`loadPaymentBatchDetail`, lines 544–551) already computes and exposes `minApprovedDate` on every `PaymentBatchDetail` (`b2.minApprovedDate`, `bCompleted.minApprovedDate`).
   - In `scripts/safety/children/extra-load-gov-scenarios.ts`, claims are approved live during the scenario run (`approvedAt = NOW()`), so on 18 December 2026 `minApprovedDate` is `"2026-12-18"`. Lines 228, 236, and 244 hardcode `paidDate: "2026-12-15"`, and line 298 hardcodes `paidDate: "2026-12-20"` (which will also fail starting 21 December 2026).
2. **Disposable reproduction on `main` (`7f8a432`):**
   - Command: `$env:SAFE01_PG_BIN = "F:\AI\tools\pgsql-17.11\pgsql\bin"; npm run test:safety -- GOV-01B` (disposable `.tmp/safe-01` target only; institutional `.data/` untouched).
   - Result: Failed (`exit 1`, 31 s) at `scripts/safety/children/extra-load-gov-scenarios.ts:234` (`AssertionError [ERR_ASSERTION]: Missing expected rejection`). Line 228 only passed because the stale fingerprint check (line 818) ran before `validatePaidDate` (line 824); line 234 passed a valid fingerprint, returned an `invalid` `ActionResult` for `"2026-12-15" < "2026-12-18"`, and never reached `auditedChange` to trigger the injected `"SAFE-01 injected audit failure"`.
3. **Scan of other safety, domain, and review scripts:**
   - Scanned all files in `scripts/`, `scripts/safety/`, and `scripts/safety/children/` for hardcoded `2026-12-`, `2027-01-`, and `paidDate` usage.
   - `scripts/review-extra-load-gov.ts` uses the UI's default date input (`dhakaToday()`), not hardcoded payment dates.
   - `scripts/safety/fixture.ts` intentionally uses fixed historical timestamps (including `2026-12-31T00:00:00Z` on `synthetic-session`) for deterministic recovery checksums and is never evaluated against live session clocks; left untouched.
   - All other `2026-12-*` / `2027-01-*` literals in `scripts/safety/` and `scripts/verify-*.ts` are fixed term/calendar/certificate dates evaluated against fixed fixture boundaries rather than `NOW()`.
4. **Working tree:** Three pre-existing unrelated unstaged working-tree edits (`next-env.d.ts`, `output/perf-01/verified-pglite.json`, `output/perf-01/verified-postgresql.json`) remain untouched and unstaged.

## Outcome and scope

- **Included:**
  - Make `paidDate` values in `scripts/safety/children/extra-load-gov-scenarios.ts` date-invariant using server-computed `minApprovedDate` / `dhakaToday()` while preserving every existing validation, stale-fingerprint, audit-fault rollback, mark-paid, CSV-export, and post-term settlement assertion.
  - Run the full required check set (`tsc --noEmit`, `npm run lint`, all 43 `npm run test:domain` scripts, default `npm run build`) and an unbroken **94-group** `npm run test:safety` sweep across both disposable PGlite and disposable PostgreSQL 17.11.
  - Record complete verification evidence and exact handoff in this document.
- **Excluded:**
  - Any changes to production application code (`src/`), `validatePaidDate`, database schema, or migrations.
  - Any UI/CSS/browser changes (no UI surface is affected; compiled Edge review is not needed).
  - Any institutional `.data/` access, migration, or `db:reset`.
  - Any remote GitHub push, PR, or issue edits (unless explicitly requested at acceptance).

## Acceptance criteria

| ID | Observable condition | Verification |
|---|---|---|
| **AC-01** | `scripts/safety/children/extra-load-gov-scenarios.ts` contains zero date-sensitive hardcoded `paidDate` literals that break as wall-clock time advances (lines 228, 236, 244 use `batchPaidDate = b2.minApprovedDate \|\| dhakaToday()`; line 298 uses `postTermPaidDate` guaranteed both `>= bCompleted.minApprovedDate` and strictly after Summer 2026 `endDate`), while keeping `"2020-01-01"` (line 225) to assert earlier-than-approval refusal. | Diff inspection + `npm run test:safety -- GOV-01B` on both PGlite and PostgreSQL 17.11. |
| **AC-02** | `GOV-01B extra-load claims & payments (PGlite)` and `GOV-01B extra-load claims & payments (PostgreSQL)` both pass cleanly, exercising stale fingerprint refusal, audit-fault rollback, mark-paid, UTF-8 BOM CSV export, and completed-term post-term settlement. | `npm run test:safety -- GOV-01B` with `SAFE01_PG_BIN`. |
| **AC-03** | Full unbroken **94-group** `npm run test:safety` sweep with `SAFE01_PG_BIN` passes across both disposable PGlite and disposable PostgreSQL 17.11 (or stops and reports any unrelated pre-existing failure honestly per D-2), with institutional `.data/` metadata confirmed unchanged before and after. | Full `npm run test:safety` with `SAFE01_PG_BIN` + read-only `.data/` metadata check. |
| **AC-04** | `tsc --noEmit`, `npm run lint`, all 43 `npm run test:domain` scripts, and default Next.js 16.3.4 Turbopack `npm run build` pass with zero errors/warnings, and zero files under `src/` or `drizzle/` are modified. | Required commands + `git diff --stat main`. |

## Sole checklist

- [x] **T-01:** Inspect `scripts/safety/children/extra-load-gov-scenarios.ts`, `src/lib/extra-load-claim-actions.ts`, `src/lib/extra-load-claim-store.ts`, `scripts/review-extra-load-gov.ts`, and all `scripts/` date literals; reproduce the `GOV-01B` failure on disposable targets; create `codex/bug-gov-01b-fixture` from `main` (`7f8a432`) and commit this combined specification/plan. (`ee8cc0a`)
- [x] **T-02:** Record and commit the owner's actual approval of D-1–D-2 (`"Approve as recommended"`, 18 December 2026) before changing any code. Depends on T-01.
- [x] **T-03:** Update `scripts/safety/children/extra-load-gov-scenarios.ts` per D-1 and verify `npm run test:safety -- GOV-01B` on both PGlite and PostgreSQL 17.11. Covers AC-01, AC-02. Depends on T-02. (`797fb5a`)
- [x] **T-03b:** Record and commit owner scope amendment D-3 (18 December 2026) after the 94-group sweep stopped at Group 9 (`PERF-01 reads (PGlite)`) due to the stale `d6e3cdb` baseline diff.
- [x] **T-03c:** Update `scripts/safety/performance.check.ts` per D-3 (retire the stale `d6e3cdb` output-snapshot diff while keeping all live bounded-read and 2-vs-20-term parity assertions intact; stop overwriting tracked `output/perf-01/verified-*.json`), verify `npm run test:safety -- PERF-01` on both adapters, and re-verify `tsc --noEmit` & `npm run lint`. Depends on T-03b. (`fa21761`)
- [x] **T-04:** Run `tsc --noEmit`, `npm run lint`, all 43 `npm run test:domain` scripts, default `npm run build`, and the unbroken full **94-group** `npm run test:safety` sweep with `SAFE01_PG_BIN`, verifying institutional `.data/` invariance and recording complete evidence below. Covers AC-03, AC-04. Depends on T-03c. (`c5893c2`)
- [x] **T-05:** Present verified delivery for owner acceptance, record actual acceptance (`"accept Merge and push into GitHub. Also sync with GitHub."`, 18 December 2026), merge `codex/bug-gov-01b-fixture` into `main` (`--no-ff`, branch retained), push `main` to `origin/main`, and update GitHub index `#16` (zero institutional `.data/` migration). Depends on T-04 and owner acceptance.

## Implementation verification (T-04, 18 December 2026)

All database checks ran exclusively against disposable `.tmp/safe-01` PGlite directories and disposable local PostgreSQL 17.11 clusters (`SAFE01_PG_BIN=F:\AI\tools\pgsql-17.11\pgsql\bin`). Institutional `.data/` was never opened, reset, or migrated.

| Check | Result | Commit / details |
|---|---|---|
| `npm run test:safety -- GOV-01B` (`SAFE01_PG_BIN`) | **Passed** | `797fb5a` — both `GOV-01B extra-load claims & payments (PGlite)` and `(PostgreSQL)` passed cleanly (2m 29s), including stale fingerprint refusal, audit-fault rollback, Mark Paid, UTF-8 BOM CSV export, and completed-term post-term settlement. |
| `npm run test:safety -- PERF-01` (`SAFE01_PG_BIN`) | **Passed** | `fa21761` — both `PERF-01 reads (PGlite)` and `(PostgreSQL)` passed cleanly (58s), verifying 2-vs-20-term complete `PortalData` and viewer parity, bounded query returned-row counts, single create portal load, single rollover snapshot read/hash, and zero empty-term fallback reads; disposable report written to `.tmp/safe-01/perf-01/`. |
| `node node_modules/typescript/bin/tsc --noEmit` | **Passed** | `fa21761` — `0` TypeScript errors after final test-harness edit. |
| `npm run lint` (`eslint .`) | **Passed** | `fa21761` — `0` errors and `0` warnings after final test-harness edit. |
| `npm run test:domain` (all **43** scripts) | **Passed** | `797fb5a` — all 43 DB-free domain scripts passed (`fa21761` only edited `scripts/safety/performance.check.ts`, which is not imported by `src/` or `test:domain`). |
| `npm run build` (default Next.js 16.3.4 Turbopack) | **Passed** | `797fb5a` — `exit 0`, full production build compiled cleanly (`fa21761` only edited `scripts/safety/performance.check.ts`, outside the Next.js app graph). |
| Full unbroken `npm run test:safety` (`SAFE01_PG_BIN`) | **Passed (94 / 94, 0 pending)** | `fa21761` — **all 94 registered safety groups** across disposable PGlite and disposable PostgreSQL 17.11 passed in one unbroken run (1h 15m 12s, `exit 0`), reporting `Default PGlite directory metadata unchanged (present); it was never opened.` |
| Institutional `.data/` invariance | **Passed** | Read-only census before T-03 and after T-04: **`4,653` files, `187,236,732` bytes** (exact match). |
| Diff boundary (`git diff --stat main -- src/ drizzle/ scripts/`) | **Passed** | Only 2 test files changed (`scripts/safety/children/extra-load-gov-scenarios.ts`, `scripts/safety/performance.check.ts`, `+18/-12` lines). Zero changes to `src/`, `drizzle/`, or tracked `output/perf-01/`. Pre-existing unrelated unstaged working-tree edits (`next-env.d.ts`, `output/perf-01/verified-pglite.json`, `output/perf-01/verified-postgresql.json`) remain untouched and unstaged. |

### Acceptance mapping

| ID | Result | Evidence |
|---|---|---|
| **AC-01** | **Passed** | `scripts/safety/children/extra-load-gov-scenarios.ts` derives `batchPaidDate = b2.minApprovedDate \|\| dhakaToday()` (lines 228/236/244) and `postTermPaidDate = [bCompleted.minApprovedDate \|\| dhakaToday(), "2026-12-20"].sort().at(-1)!` (line 298), keeping `"2020-01-01"` on line 225. |
| **AC-02** | **Passed** | Both `GOV-01B` safety groups (PGlite & PostgreSQL 17.11) passed in focused T-03 and in the full 94-group T-04 sweep. |
| **AC-03** | **Passed** | Unbroken 94/94 safety sweep passed (`0` pending, `0` failures) across PGlite and PostgreSQL 17.11 after D-3 retired the stale `d6e3cdb` output-snapshot diff in `performance.check.ts`; institutional `.data/` census unchanged (`4,653` files, `187,236,732` bytes). |
| **AC-04** | **Passed** | `tsc --noEmit`, `npm run lint`, all 43 `npm run test:domain` scripts, and default `npm run build` passed; zero changes under `src/` or `drizzle/`. |

## Verification and exact handoff

- **Branch / base:** `codex/bug-gov-01b-fixture` from `main` (`7f8a432`), retained after `--no-ff` merge into `main`. Commits: T-01 (`ee8cc0a`), T-02 (`817fe17`), T-03 (`797fb5a`), T-03b (`4adbcf1`), T-03c (`fa21761`), T-04 (`c5893c2`), and T-05 (acceptance receipt, merge, push, and `#16` update).
- **Owner acceptance:** Accepted (`"accept Merge and push into GitHub. Also sync with GitHub."`, 18 December 2026, Asia/Dhaka), covering delivery `c5893c2` and authorizing T-05 merge into `main`, push to `origin/main`, and GitHub index `#16` update.
- **Institutional `.data/` storage:** Untouched (`4,653` files, `187,236,732` bytes); migration `0022`–`0037` remains a separate backed-up owner-approved operation.
- **Next action:** The next session starts from `main`; the owner chooses the next bounded item (such as `DEP-01A / #19` local-verifiable deployment readiness prep, `RUT-03 / #3` Summer 2026 source conflict reconciliation with D-05 answers, a separate backed-up owner-approved institutional `.data/` migration `0022`–`0037`, or external-gate `AUTH-01B / #1`), with inspection and specification only. Nothing new is authorized.
