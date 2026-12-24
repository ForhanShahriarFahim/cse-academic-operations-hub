# FIX-02 — Audit Run 2 follow-ups and remaining safety/privacy leftovers

Combined specification, sole checklist, verification record and handoff.

Issue: none on GitHub yet. Follows [AUDIT-02](../../reviews/AUDIT_LOG.md#needs-your-decision) ("Needs your decision", items 1, 2, 3 and 5), [CON-01](../CON-01/spec.md), [RUT-07](../RUT-07/spec.md) and [FIX-01](../FIX-01/spec.md) ("Found while checking").
Status: **Accepted on 24 December 2026 ("Accept, merge, and push"), merged into local `main`, and `main` pushed to `origin/main`.** Real database `.data/` untouched.
Updated: 24 December 2026 (Asia/Dhaka)
Branch / base: `codex/fix-02` from local `main` (`09e4ceb`); one checkout/writer, no additional worktrees.

## Authorization

On 24 December 2026 the owner instructed: after Claude's `codex/audit-03` run finishes, merge it into `main`, push `main` to GitHub (`08a6254..09e4ceb`), then start the next runnable task, write its plan first, and immediately start implementing it without waiting for plan approval. That authorizes T-01 through T-06 on `codex/fix-02` using synthetic/disposable databases only. It does not authorize touching `.data/`, merging `codex/fix-02` into `main` without delivery acceptance, or pushing `codex/fix-02`.

## Problem

After Audit Run 2 (`codex/audit-03`), `TERM-01` still awaits parts 1 to 4 of the owner's [fact sheet](../TERM-01/fact-sheet.html), and external hosting/OAuth items (`AUTH-01B`, `DEP-01B`) await external accounts. Meanwhile, seven concrete, zero-migration correctness, privacy and audit-integrity follow-ups remain open from Audit Run 2 and the three preceding deliveries (`CON-01`, `RUT-07`, `FIX-01`):

1. A payment batch can be marked Paid with a future date and then cannot be changed (`AUDIT-02` Q1).
2. On Publications, "Include approved public contacts (D-02)" always resets to ticked even if the previous submission or published version opted out (`AUDIT-02` Q2).
3. `npm run auth:bootstrap` in Google mode can pick an existing account whose Google sign-in is disabled without enabling Google, yet prints that Google sign-in activates the account (`AUDIT-02` Q3 / E2).
4. Departed teachers' historical approved leave disappears from the Leave calendar and its A4 print (`AUDIT-02` Q5 / D8).
5. The draft official routine sheet hides opted-out class representative and query contact mobiles, but still shows an opted-out teacher's mobile or email (`CON-01` leftover).
6. Days & periods still lets an editor add a new day exception for an active batch that is not in the active term, even though `RUT-07` ignores such batches on the routine (`RUT-07` leftover).
7. A refused or failed bulk certificate ZIP download (for example when fonts fail to load) still records a `certificate.bulk_zip_download` audit event because the audit row is written before the browser creates the ZIP (`FIX-01` leftover).

## Inspected facts (24 December 2026)

From direct code inspection at `main` (`09e4ceb`):

| ID | Finding | Evidence |
|---|---|---|
| **F-1** | **`validatePaidDate` has no upper date bound.** `markPaymentBatchPaidAction` validates `paidDate >= minApprovedDate` only, and `PaymentBatchPanel`'s `<input type="date">` has `min` but no `max`. | `src/lib/extra-load-claims.ts`, `src/lib/extra-load-claim-actions.ts`, `src/components/extra-load/payment-batch-panel.tsx` |
| **F-2** | **Publications resets the public-contacts checkbox to `true`.** `RoutineRequestPanel` initializes `useState(true)` instead of reading the open/previous request or published v6 state. | `src/components/routine-request-panel.tsx`, `src/lib/publication-review-data.ts`, `src/app/(portal)/publications/page.tsx` |
| **F-3** | **`auth:bootstrap` Google mode leaves `googleEnabled: false`.** In `--password` mode it enables `passwordEnabled: true`, but in Google mode it skips setting `googleEnabled: true` on an existing account while still printing `"Google sign-in activates the account."` | `scripts/bootstrap-admin-implementation.ts` |
| **F-4** | **Leave calendar drops departed teachers.** `leave/calendar/page.tsx` passes `ctx.teachers` (active only) to `leaveCalendar` for both screen and A4 print, whereas `visibleViews` (`AUDIT-02` D8) uses `ctx.people`. | `src/app/(portal)/leave/calendar/page.tsx`, `src/lib/leave-data.ts` |
| **F-5** | **Draft official sheet exposes opted-out teacher contacts.** `src/lib/data.ts` masks `classRepresentatives` and `queryContacts` by `publishPhone` inside `publicationMetadata`, but passes `teacher.phonePrivate` and `teacher.email` unconditionally. | `src/lib/data.ts`, `src/app/(portal)/routine/official/page.tsx` |
| **F-6** | **Days & periods permits new exceptions for batches outside the term.** `DaysAndPeriodsPage` computes `inTerm`, but `PlanEditor` only filters by `status === "active"`, and `setDayPlanAction` checks `batch.status === "active"` without verifying the batch is in the active term. | `src/components/days-periods/plan-editor.tsx`, `src/lib/time-grid-actions.ts`, `src/app/(portal)/routine/periods/page.tsx` |
| **F-7** | **Bulk certificate ZIP writes its audit row before rendering.** `BulkRunDetailPanel.onDownloadZip` calls `recordBulkZipDownloadAction` first, then `buildBulkCertificatesZip`; a font or image failure leaves a false `certificate.bulk_zip_download` audit row. | `src/components/certificates/bulk-run-detail-panel.tsx`, `src/lib/certificate-bulk-actions.ts` |
| **F-8** | **Closed-day substitute rule (`AUDIT-02` Q4 / D1) already enforces coordinator make-up.** Keeping that stricter rule requires no code change. | `src/lib/class-changes.ts`, `docs/reviews/AUDIT_LOG.md` |

## Decisions (applied per owner authorization)

| ID | Rule | Rationale / note |
|---|---|---|
| **D-1** | **Refuse payment dates after today (Asia/Dhaka).** `validatePaidDate(paidDate, minApprovedDate, maxDate?)` rejects `paidDate > maxDate`; `markPaymentBatchPaidAction` passes `dhakaToday(now)`; `PaymentBatchPanel` sets `max={defaultPaidDate}` and surfaces field validation errors. Existing paid batches are untouched. | Matches Run 1's accepted "future extra classes" rule; prevents irreversible typos on immutable paid batches. |
| **D-2** | **Remember the last public-contacts choice on Publications.** `getPublicationReview()` computes `defaultIncludePublicContacts` from `openRow.includePublicContacts`, else `history[0].includePublicContacts`, else v6 `publishedSnapshot.publicContacts.enabled`, else `true`. `RoutineRequestPanel` initializes from and syncs to it across request transitions. | Prevents accidentally re-publishing contacts after an opt-out or redacted version; first term publication still defaults to ticked. |
| **D-3** | **`auth:bootstrap` in Google mode enables `googleEnabled: true` for the recovered account**, auditing `before`/`after` (`passwordEnabled`, `googleEnabled`) symmetrically with `--password`. When an existing admin is already unchanged and `googleEnabled` is `false`, the message states plainly that Google sign-in is disabled and points to People & access or `--reset-link`. | Restores recovery symmetry with `--password` and `--reset-link` and eliminates a misleading operator message. |
| **D-4** | **Show departed teachers' historical approved leave on Leave calendar (screen and A4 print)** by passing `ctx.people` instead of `ctx.teachers` to `leaveCalendar`. All rows remain strictly projected through `visibleViews(ctx, requests)`, preserving LEAVE-01A D-6 privacy (`"On leave"` only, no types or reasons for general viewers). | Matches `AUDIT-02` D8 on `/leave/[id]` and `/leave/all` and preserves historical calendar truth. |
| **D-5** | **Respect teacher `publishPhone` and `publishEmail` in `publicationMetadata.teachers`** (`src/lib/data.ts`), matching `classRepresentatives`, `queryContacts` and `publicContacts`. Published versions remain immutable; Summer 2026 seed (`true`/`true`) has an identical content fingerprint. | Closes the `CON-01` draft-vs-published parity gap without altering published archives. |
| **D-6** | **Reject adding a new day exception for a batch outside the active term** in both `PlanEditor` (filter new exceptions to `inTerm !== false`, with an explicit empty note when none exist) and `setDayPlanAction` (for `!current` only, after the inactive check: require a `batch_term_semesters` row or a meeting in the active term). Existing copied exceptions remain editable and removable. | Closes the `RUT-07` leftover while preserving cleanup of copied exceptions and all `BAT-01A` inactive-cohort refusals. |
| **D-7** | **Prepare bulk certificate ZIP payload read-only first, then record download only after rendering succeeds.** Add `prepareBulkZipDownloadAction` (authorized read, registered in `AUTH-01A`'s static manifest and denial matrix, 0 DB writes). `BulkRunDetailPanel` prepares payload -> renders ZIP in browser -> calls `recordBulkZipDownloadAction` -> triggers file download. Keep `recordBulkZipDownloadAction` returning `payload` for direct API callers. No migration, no new dependency, synthetic data only. | Ensures a failed/refused ZIP writes 0 download audit rows, and a failed/denied audit record triggers 0 downloads. |

**Kept as-is:** `AUDIT-02` Q4 / D1 (a substitute class on a closed day requires a coordinator make-up before counting as extra load).
**Out of scope:** schema migrations, `seed-summer-2026.ts` `pendingReconciliation`, `TERM-01` real-term execution, hosting/OAuth (`DEP-01B`/`AUTH-01B`), institutional `.data/`.

## Acceptance criteria

| ID | Criterion | Evidence |
|---|---|---|
| AC-01 | `validatePaidDate` and `markPaymentBatchPaidAction` refuse payment dates after Dhaka today with 0 DB writes; `PaymentBatchPanel` caps `<input type="date">` at `max={defaultPaidDate}` and displays validation errors; today and past dates >= `minApprovedDate` still pass. | Domain test (`verify-extra-load-claims.ts`); `GOV-01B` safety group (PGlite & PG); browser review |
| AC-02 | After a redacted (`includePublicContacts: false`) submission or publication, `getPublicationReview().defaultIncludePublicContacts` is `false` and the Publications checkbox starts unchecked (both for resubmission after change and for a new submission after v4); a term with no prior request or with an opted-in request starts checked. | `AUTH-01A` / `CON-01` safety group (PGlite & PG); browser review |
| AC-03 | When no active administrator remains and `auth:bootstrap` (Google mode) recovers an existing user with `googleEnabled: false`, `googleEnabled` is set to `true` and recorded in `user.bootstrap_admin` audit `before`/`after`. Re-running Google mode on an unchanged admin with `googleEnabled: false` states plainly that Google sign-in is disabled. | `AUTH-02` safety group (PGlite & PG) |
| AC-04 | A deactivated teacher's historical approved leave appears on `/leave/calendar` (screen, search, and A4 print) for both privileged and non-privileged viewers while preserving D-6 privacy (no leave type or reason for general viewers, no pending leave for general viewers). | `LEAVE-01B` safety group (PGlite & PG); browser & A4 print review |
| AC-05 | When a teacher opts out of `publishPhone` and/or `publishEmail`, the draft official routine sheet (`/routine/official`) and `data.publicationMetadata.teachers` omit those fields (matching the published routine), while already-published versions remain immutable and Summer 2026's fingerprint is unchanged. | `CON-01` / `AUTH-01A` safety group (PGlite & PG); browser review |
| AC-06 | On Days & periods, a held-back active batch not in the active term is excluded from the New batch exception picker and refused by `setDayPlanAction` with 0 DB writes, while inactive batches keep their `BAT-01A` message and existing copied exceptions remain editable/removable. | `CON-01` & `BAT-01A` safety groups (PGlite & PG); browser review |
| AC-07 | `prepareBulkZipDownloadAction` is enforced and classified in `AUTH-01A` (0 DB writes on both authorized prepare and unauthorized denial). In the browser, a font-blocked/refused ZIP writes 0 `certificate.bulk_zip_download` audit rows, and a successful ZIP writes exactly 1. | `CERT-01B` & `AUTH-01A` safety groups (PGlite & PG); browser review (`review-fix-02.ts` & `review-leftovers.ts --check`) |
| AC-08 | Changed UI flows work by keyboard and at 1440, 390 and 320 px with `0 px` horizontal overflow and `0` WCAG 2.1 A/AA axe violations. | Compiled Edge review (`scripts/review-fix-02.ts`) |
| AC-09 | `npm run audit:checks`, affected safety groups on both PGlite and PostgreSQL, `CIRCLE_NODE_TOTAL=4 npm run build`, and a read-only `code-auditor` review of `main..HEAD` all pass, with `.data/` untouched and audit review logged in `docs/reviews/AUDIT_LOG.md`. | Command output & `AUDIT_LOG.md` |

## Plan

**Files:**
- `src/lib/extra-load-claims.ts`, `src/lib/extra-load-claim-actions.ts`, `src/components/extra-load/payment-batch-panel.tsx`
- `src/lib/publication-review-data.ts`, `src/app/(portal)/publications/page.tsx`, `src/components/routine-request-panel.tsx`
- `scripts/bootstrap-admin-implementation.ts`
- `src/app/(portal)/leave/calendar/page.tsx`
- `src/lib/data.ts`
- `src/components/days-periods/plan-editor.tsx`, `src/lib/time-grid-actions.ts`
- `src/lib/certificate-bulk-actions.ts`, `src/components/certificates/bulk-run-detail-panel.tsx`
- Tests & reviews: `scripts/verify-extra-load-claims.ts`, `scripts/safety/children/extra-load-gov-scenarios.ts`, `scripts/safety/auth.check.ts`, `scripts/safety/children/leave-attachment-scenarios.ts`, `scripts/safety/children/routine-contacts-scenarios.ts`, `scripts/safety/auth-matrix.check.ts`, `scripts/safety/children/auth-matrix-scenarios.ts`, `scripts/safety/children/certificates-bulk-scenarios.ts`, `scripts/review-fix-02.ts`, `scripts/review-leftovers.ts`
- Docs: `docs/specs/FIX-02/spec.md`, `docs/reviews/AUDIT_LOG.md`, `docs/PROJECT_BRIEF.md`

No migration, no new dependency.

- [x] **T-01** Inspect all open Audit Run 2 follow-ups and remaining leftovers, and write the specification (this document).
- [x] **T-02** Commit the specification/plan on `codex/fix-02` before feature code (owner authorized immediate implementation on 24 December 2026; `426802d`).
- [x] **T-03** Implement Audit Run 2 follow-ups: D-1 (future payment date), D-2 (remember public-contacts toggle), D-3 (`auth:bootstrap` Google recovery), D-4 (departed teachers on leave calendar) and their domain/safety tests (`62de360`).
- [x] **T-04** Implement remaining leftovers: D-5 (draft sheet teacher opt-outs), D-6 (Days & periods active-term batch guard), D-7 (prepare-then-record bulk ZIP + `AUTH-01A` manifest) and their domain/safety tests (`570e25a`).
- [x] **T-05** Write and run compiled Edge browser, A4 print & axe review (`scripts/review-fix-02.ts` and `scripts/review-leftovers.ts --check`) (AC-08).
- [x] **T-06** Run `npm run audit:checks`, 22 affected safety groups on both PGlite & PostgreSQL 17.11, `CIRCLE_NODE_TOTAL=4 npm run build`, and a read-only `code-auditor` review; fix finding #1 (`815df3c`) and record results in `docs/reviews/AUDIT_LOG.md` and this document (AC-09).
- [x] **T-07** Owner inspection and acceptance, then `--no-ff` merge into local `main`.

**Recovery:** zero schema or stored-data migrations; any commit can be reverted cleanly with `git revert`.

## Verification (24 December 2026)

Everything ran on synthetic/disposable databases under `.tmp/`. The institutional database `.data/` was never opened; both safety sweeps confirmed its directory metadata was unchanged before and after.

| ID | Result | Evidence |
|---|---|---|
| AC-01 | Pass | `verify-extra-load-claims.ts` (`validatePaidDate` maxDate checks); `GOV-01B extra-load claims & payments` on PGlite & PostgreSQL 17.11 (future `paidDate` refused with 0 DB writes); compiled Edge review (`review-fix-02.ts`: `max` attribute, inline `role="alert"` without dialog on future date, keyboard Mark Paid on today) |
| AC-02 | Pass | `AUTH-01A` on PGlite & PostgreSQL 17.11 (`defaultIncludePublicContacts` true after v2, false after redacted v4); compiled Edge review (`review-fix-02.ts`: checkbox starts unchecked with redacted summary after prior redacted request) |
| AC-03 | Pass | `AUTH-02 accounts` on PGlite & PostgreSQL 17.11 (`auth:bootstrap` Google mode warns when unchanged admin has `googleEnabled: false`, enables `googleEnabled: true` with `before`/`after` audit when recovering with no active admin left) |
| AC-04 | Pass | `verify-leave.ts` (`leaveCalendar` and `awayOn`/`awayCell` parity for departed teacher); `LEAVE-01A` & `LEAVE-01B` on PGlite & PostgreSQL 17.11; compiled Edge review (`review-fix-02.ts`: viewer sees `DEP9` on `/leave/calendar`, search, A4 landscape PDF `leave-calendar-departed.pdf`, and linked `/leave/away`, with leave type & reason hidden) |
| AC-05 | Pass | `AUTH-01A` & `CON-01` on PGlite & PostgreSQL 17.11 (`publicationMetadata.teachers` hides opted-out phone/email, published v2 archive stays immutable); compiled Edge review (`review-fix-02.ts`: `/routine/official` hides opted-out phone and email while listing the teacher code) |
| AC-06 | Pass | `CON-01` & `BAT-01A` on PGlite & PostgreSQL 17.11 (`setDayPlanAction` refuses new exception for out-of-term active batch with 0 writes, keeps `BAT-01A` inactive wording, keeps copied exceptions editable/removable); compiled Edge review (`review-fix-02.ts`: out-of-term `HSC 99B` absent from New batch exception picker) |
| AC-07 | Pass | `AUTH-01A` & `CERT-01B` on PGlite & PostgreSQL 17.11 (162 Server Actions / 21 routes 100% classified; `prepareBulkZipDownloadAction` writes 0 rows and denies unauthorized roles; `recordBulkZipDownloadAction` refuses mismatched `expectedActiveIds` as stale with 0 writes); compiled Edge review (`review-fix-02.ts`: 1 refused + 1 successful ZIP wrote exactly 1 `certificate.bulk_zip_download` audit row; `review-leftovers.ts --check` also passed) |
| AC-08 | Pass | Compiled Edge at 1440, 390 and 320 px (`review-fix-02.ts`): `0 px` horizontal overflow, `0` WCAG 2.1 A/AA axe violations, keyboard controls verified, 12 PNG screenshots and A4 landscape PDF visually inspected |
| AC-09 | Pass | `npm run audit:checks` (50/50 steps: typecheck, lint, 48 domain tests); 22 affected safety groups across PGlite & PostgreSQL 17.11 (`GOV-01B`, `CON-01`, `CERT-01B`, `LEAVE-01B`, `AUTH-02`, `AUTH-01A`, `GOV-01A`, `BAT-01A`, `BUG-25`, `LEAVE-01A`, `T-03`, `T-04`; remaining untouched older groups not rerun); `CIRCLE_NODE_TOTAL=4 npm run build` (`check-build-files`: 157 lists, 2697 files, 63.9 MB, no private files); read-only `code-auditor` review logged in `docs/reviews/AUDIT_LOG.md` |

**Independent review:** read-only `code-auditor` reviewed `main..HEAD` and found one Medium gap (`awayOn` and `RangeGrid` on `/leave/away` dropped departed teachers with approved leave when following day links from `/leave/calendar`). Fixed in `815df3c`, verified in `verify-leave.ts`, `LEAVE-01A` (PGlite & PG), `audit:checks`, `build` and `review-fix-02.ts`, and logged in [AUDIT_LOG.md](../../reviews/AUDIT_LOG.md#feature-review--fix-02-24-december-2026). The single follow-up commit `815df3c` was tested directly and not sent to a second auditor pass.

**Inspect it:** run `npx tsx scripts/review-fix-02.ts --serve` and open `http://localhost:3305` (disposable synthetic copy; `.data/` untouched).

## Handoff

On 24 December 2026, after inspecting `http://localhost:3305` (disposable synthetic copy), the owner replied **"Accept, merge, and push"**. `codex/fix-02` (commits `426802d`, `570e25a`, `62de360`, `815df3c`, `f02ff42`, and this acceptance record) is merged `--no-ff` into local `main` (branch retained) and `main` is fast-forward pushed to `origin/main` (only `main` pushed; no GitHub issue changed). Real database `.data/` was never opened.

**Next:** the owner fills in parts 1–4 of the `TERM-01` [fact sheet](../TERM-01/fact-sheet.html) (with separate go-aheads for backup/rehearsal and real-term entry), or selects another bounded task in a new session (`DEP-01B` #19 staging/production host & D-07 owners, `AUTH-01B` #1 live Google OAuth credentials, or an optional local follow-up).

Leave `next-env.d.ts`, `output/perf-01/verified-pglite.json`, and `output/perf-01/verified-postgresql.json` uncommitted; they were modified before this work.
