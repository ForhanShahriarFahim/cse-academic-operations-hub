# BUG-GOV-01B-FIXTURE — Repair date-sensitive GOV-01B safety fixture & full 94-group sweep

Combined specification, sole checklist, verification record, and handoff for a bounded test-hygiene bug fix.

Status: **Approved (D-1–D-2 approved as recommended on 18 December 2026; T-02–T-04 authorized)**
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
- [ ] **T-03c:** Update `scripts/safety/performance.check.ts` per D-3 (retire the stale `d6e3cdb` output-snapshot diff while keeping all live bounded-read and 2-vs-20-term parity assertions intact; stop overwriting tracked `output/perf-01/verified-*.json`), verify `npm run test:safety -- PERF-01` on both adapters, and re-verify `tsc --noEmit` & `npm run lint`. Depends on T-03b.
- [ ] **T-04:** Run `tsc --noEmit`, `npm run lint`, all 43 `npm run test:domain` scripts, default `npm run build`, and the unbroken full **94-group** `npm run test:safety` sweep with `SAFE01_PG_BIN`, verifying institutional `.data/` invariance and recording complete evidence below. Covers AC-03, AC-04. Depends on T-03c.
- [ ] **T-05:** Present verified delivery for owner acceptance, record actual acceptance, and merge `codex/bug-gov-01b-fixture` into local `main` (`--no-ff`, branch retained; no remote push or institutional `.data/` operation unless explicitly requested). Depends on T-04 and owner acceptance.

## Verification and exact handoff

- **Planning checks (T-01):** Verified relative markdown links/anchors, `git diff --check docs/`, and reproduced the exact failure on disposable `.tmp/safe-01` (`GOV-01B` PGlite failed at `extra-load-gov-scenarios.ts:234`; institutional `.data/` never opened). Zero application or test files edited in T-01.
- **Current status:** T-03 (`797fb5a`) passed `GOV-01B` on both adapters, plus `tsc --noEmit`, `npm run lint`, all 43 `npm run test:domain` scripts, default `npm run build`, and Groups 1–8 of the 94-group sweep before stopping at Group 9 (`PERF-01 reads (PGlite)`) per D-2. Owner approved scope amendment **D-3** (T-03b); executing T-03c and completing T-04.
- **Next action:** Apply D-1 to `scripts/safety/children/extra-load-gov-scenarios.ts` (T-03), run required checks and the unbroken 94-group both-adapter safety sweep (T-04), and present verified delivery for owner acceptance (T-05). Nothing is merged, pushed, or migrated on institutional `.data/`.
