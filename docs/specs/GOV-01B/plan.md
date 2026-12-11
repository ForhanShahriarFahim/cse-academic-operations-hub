# GOV-01B — Implementation plan

[Issue #15](https://github.com/ForhanShahriarFahim/cse-academic-operations-hub/issues/15) · Accepted and merged locally · 11 December 2026, Asia/Dhaka

Branch `codex/gov-01b` from local `main` at `5e6f1aa`. [Specification and decisions](spec.md) · [Inspection record](verification.md) · [Workflow sketches](mockups/index.html)

## Proposed approach

- **Schema & triggers (migration `0033_extra-load-claims-and-payments`, 100% additive, D-1–D-4).**
  - Create `extra_load_payment_batches`: `id`, `term_id` (`academic_terms`), `batch_number` (`unique(term_id, batch_number)`), `title`, `status` (`prepared` | `paid` | `cancelled`), `claim_count`, `total_classes`, `total_amount` (`numeric(12,2)`), `created_by_user_id`, `created_at` (`timestamptz`), `paid_date` (`date`), `payment_method` (`bank_transfer` | `cheque` | `cash` | `other`), `payment_reference`, `payment_note`, `paid_by_user_id`, `paid_at` (`timestamptz`), `cancelled_by_user_id`, `cancelled_at` (`timestamptz`), `cancel_reason`, `revision`.
  - Create `extra_load_claims`: `id`, `term_id`, `claim_number` (`unique(term_id, claim_number)`), `source_kind` (`recorded` | `manual`), `teacher_id` (`teachers`), `manual_summary_id` (`extra_load_manual_summaries ON DELETE SET NULL`), `is_active` (`boolean`), teacher snapshots (`teacher_name_snapshot`, `teacher_code_snapshot`, `teacher_designation_snapshot`), `period_from` (`date`), `period_to` (`date`), `class_count`, `total_amount` (`numeric(12,2)`), `policy_version_summary`, `workload_units_snapshot` (`numeric(6,2)`), `has_unverified_external`, `content_fingerprint` (64-char hex), `status` (`submitted` | `approved` | `rejected` | `withdrawn` | `revoked` | `closed` | `in_payment` | `paid`), `submitted_by_user_id`, `submitted_at`, `submission_note`, `reviewed_by_user_id`, `reviewed_at`, `review_note`, `approved_at`, `approved_fingerprint`, `closed_by_user_id`, `closed_at`, `close_note`, `payment_batch_id` (`extra_load_payment_batches`), `paid_at`, `revision`. Partial unique index `extra_load_claims_active_manual_uq` on `(manual_summary_id) WHERE is_active = true AND manual_summary_id IS NOT NULL`; `CHECK (reviewed_by_user_id IS NULL OR reviewed_by_user_id <> submitted_by_user_id)`.
  - Create `extra_load_claim_items`: `id`, `claim_id` (`extra_load_claims`), `extra_load_class_id` (`extra_load_classes ON DELETE SET NULL`), `is_active` (`boolean`), frozen class snapshot (`class_date`, `start_minutes`, `end_minutes`, `course_code_snapshot`, `course_title_snapshot`, `batch_label_snapshot`, `class_change_id`, `change_kind`, `notes`, `rate`, `policy_version`). Partial unique index `extra_load_claim_items_active_class_uq` on `(extra_load_class_id) WHERE is_active = true AND extra_load_class_id IS NOT NULL`.
  - **Triggers & safety:**
    - `extra_load_payment_batches_guard`: forbids `DELETE` always; forbids `UPDATE` on `paid` or `cancelled`.
    - `extra_load_claims_guard`: forbids `DELETE` always; forbids `UPDATE` on `paid`, `rejected`, `withdrawn`, `revoked`, `closed`; forbids mutating immutable header/snapshot/approval columns; checks `portal_users.teacher_id IS DISTINCT FROM NEW.teacher_id` whenever `NEW.reviewed_by_user_id IS NOT NULL`.
    - `extra_load_claim_items_guard`: forbids `DELETE` always; allows only `is_active: true → false` or FK `ON DELETE SET NULL` when `OLD.is_active = false`.
    - `extra_load_classes_claim_guard` and `extra_load_manual_summaries_claim_guard`: forbid `UPDATE` or `DELETE` while an active (`is_active = true`) claim item or manual claim references the row.
  - All statements idempotent (`IF NOT EXISTS`, `CREATE OR REPLACE FUNCTION`, `DROP TRIGGER IF EXISTS ... CREATE TRIGGER`) and all `CHECK` constraints avoid `BETWEEN` for dump/restore parity. Zero columns added to `extra_load_classes` or `extra_load_manual_summaries`.
  - Update `src/db/schema.ts`, `src/db/reset-access.ts` (`ACADEMIC_TABLES`), `src/lib/term-protection.ts` (`TERM_PROTECTED_TABLES`), `src/lib/term-scope.ts`, `scripts/safety/time-zone.check.ts` (`ADDED_AFTER_BUG29`) and `next.config.ts` (`Cache-Control: private, no-store, max-age=0` on all 4 print routes).
- **Authorization & pure database-free domain rules.**
  - Update `src/lib/auth/policy.ts`, `src/lib/auth/access-summary.ts` and `src/components/nav.tsx`: add `record_extra_load_payments` (`accounts_officer`, `system_administrator`), grant `review_extra_load` and `view_payment_reports` to `department_approver`, remove `review_extra_load` from `accounts_officer`, and keep `scripts/verify-account-rules.ts` aligned.
  - Add pure DB-free `src/lib/extra-load-claims.ts` (registered in `scripts/verify-db-free.ts`):
    - Status constants, display labels/tones, valid transitions, separation-of-duties predicates (`canReviewClaim`, `canWithdrawClaim`, `canSettleBatch`), note/title/reference/paid-date validators (`PAYMENT_METHODS`), canonical `claimFingerprint` & `batchPaymentFingerprint` builders, policy-drift comparator, CSV row builders (claims ledger & payment batch), and Top Sheet approved/batch projection builder.
  - Add unit tests in `scripts/verify-extra-load-claims.ts` and wire into `npm run test:domain`.
- **Store, locking, `SET-01B` / `term-actions` integration, Server Actions & export routes.**
  - Add `src/lib/extra-load-claim-store.ts`: `lockExtraLoad(termId)` advisory lock, active-claim & frozen-class/manual loaders, term claim list & detail loader, payment batch list & detail loader, `extraLoadPendingSummary` (for `My day` & `Dashboard`), and eligible-reviewer counter (to disclose when no second reviewer exists).
  - Update `src/lib/academic-operations.ts` (`getExtraLoadData` uses frozen item rates/versions for approved/in-payment/paid classes and attaches claim status metadata; keeps existing return keys backward-compatible for `BUG-LOAD-BASIS` and `SET-01B` callers) and `src/lib/academic-actions.ts` (`deleteExtraLoadClassAction` and `deleteManualTopSheetRowAction` explicitly refuse claimed rows with clear `conflict` messages before hitting the DB trigger).
  - Update `src/lib/policy-store.ts` and `src/lib/policy-versions.ts`: exclude classes and manual summaries in `approved`, `in_payment` or `paid` claims from repricing and add frozen-claim count disclosure to `PolicyImpact` (and Settings impact preview UI).
  - Update `src/lib/term-actions.ts`: close still-`submitted` claims (`status = 'closed'`, `is_active = false`) in `activateTermAction` inside the term-switch transaction and record closed claim IDs in the `term.activate` audit detail.
  - Add `src/lib/extra-load-claim-actions.ts` (wired through `src/components/term-write-context.tsx` for active-term actions):
    - `submitRecordedClaimAction`, `submitManualClaimAction`, `withdrawClaimAction`, `decideClaimAction` (`approve` | `reject` | `revoke`),
    - `createPaymentBatchAction`, `updatePaymentBatchAction`, `markPaymentBatchPaidAction`, `cancelPaymentBatchAction` (per D-6: active or completed term for already-approved claims).
  - Add audited `POST`-only CSV routes:
    - `src/app/(portal)/extra-load/export/route.ts` (`POST`, same-origin, `private, no-store`, `nosniff`, UTF-8 BOM `safeCsv`, `GET` → `405`, audited `extra_load_claim.export`).
    - `src/app/(portal)/extra-load/batches/[id]/export/route.ts` (`POST`, same-origin, `private, no-store`, `nosniff`, UTF-8 BOM `safeCsv`, `GET` → `405`, audited `extra_load_payment_batch.export`).
- **UI tabs, detail views, print sheets, completed-term settlement, and My day / Dashboard cues.**
  - Update `/extra-load` (`src/app/(portal)/extra-load/page.tsx`) and refactor `ExtraLoadManager` into focused components under `src/components/extra-load/` (`extra-load-tabs.tsx`, `classes-workbench.tsx`, `claims-queue.tsx`, `payments-workbench.tsx`, `manual-entries-panel.tsx`, `claim-detail-panel.tsx`, `payment-batch-panel.tsx`).
  - Add routes: `/extra-load/claims/[id]`, `/extra-load/claims/[id]/print`, `/extra-load/batches/[id]`, `/extra-load/batches/[id]/print`, and `/terms/[id]/extra-load` (linked from `/terms/[id]`).
  - Update `/extra-load/top-sheet/print` (default `scope=approved` official Top Sheet; `?scope=draft` stamped `DRAFT — INCLUDES UNAPPROVED RECORDS`) and `/extra-load/teacher/[id]/print` (draft stamp when unapproved classes are included).
  - Add read-only cues to `src/lib/my-day-data.ts` and `src/app/(portal)/page.tsx` (D-7).

## Approval record

- **11 December 2026, owner:** Selected `GOV-01B / #15 — Extra-load claim review & payment status lifecycle` as the next bounded item to inspect and specify from local `main` (`5e6f1aa`). Authorized T-01 (`744ed3d`).
- **11 December 2026, owner:** `"Approve as recommended"`. D-1–D-7 are approved as recommended, authorizing T-02–T-08 on `codex/gov-01b` and recording extra-load claim review/payment separation of duties in [D-06](../../decisions/INSTITUTIONAL_DECISIONS.md#d-06--policy-authority-and-separation-of-duties). Institutional database migration (`0022`–`0033`), remote GitHub pushes and issue closure remain unauthorized.
- **11 December 2026, owner:** `"accepted."` Owner accepted delivery `2faf69f` on `codex/gov-01b`, authorizing T-09 (recording acceptance and merging into local `main`). Issue #15 is complete locally; remote GitHub push/closure and institutional migration (`0022`–`0033`) remain separate and unauthorized.

## Tasks

- [x] T-01 — Inspect issue #15, extra-load schema/operations/actions/prints, auth policy, `SET-01B`, `RUT-05B`, `GOV-01A`, `TASK-01A`, `term-actions` and safety suites. Create `codex/gov-01b` and propose `spec.md` (D-1–D-7, AC-01–AC-10), `plan.md`, `verification.md` and `mockups/index.html`. (`744ed3d`)
- [x] T-02 — Record and commit the owner's decisions on D-1–D-7 and implementation approval, and update `docs/decisions/INSTITUTIONAL_DECISIONS.md` D-06 for extra-load claims. (`f883257`)
- [x] T-03 — Migration `0033_extra-load-claims-and-payments`, schema updates, triggers, `reset-access.ts`, `term-protection.ts`, `term-scope.ts`, `time-zone.check.ts` and `next.config.ts` print headers; verify migration, constraints, immutability triggers and recovery on populated `0032` PGlite and PostgreSQL copies. Covers AC-09. (`654a17d`)
- [x] T-04 — Capability updates (`policy.ts`, `access-summary.ts`, `nav.tsx`, `verify-auth-policy.ts`), DB-free `src/lib/extra-load-claims.ts` and `scripts/verify-extra-load-claims.ts` (`verify-db-free.ts` + `npm run test:domain`). Covers AC-01, AC-02, AC-03, AC-04. (`21fee80`)
- [x] T-05 — Store (`extra-load-claim-store.ts`), audited Server Actions (`extra-load-claim-actions.ts`), `academic-operations.ts` / `academic-actions.ts` claimed-class guards & frozen rates, `SET-01B` frozen-claim exclusion & disclosure (`policy-store.ts`, `policy-versions.ts`), `term-actions.ts` term-switch closure, `TermWriteContext` wiring and `POST` CSV export routes. Covers AC-01–AC-08. (`827147f`)
- [x] T-06 — Tabbed `/extra-load` UI (`Recorded classes` + claim submission, `Claims & review`, `Payments & top sheets`, `Manual entries`) and `/extra-load/claims/[id]` review detail + `/extra-load/claims/[id]/print`. Covers AC-01, AC-02, AC-03, AC-05, AC-07, AC-10. (`6f4e569`)
- [x] T-07 — Payment batch detail `/extra-load/batches/[id]`, official Batch Top Sheet `/extra-load/batches/[id]/print`, updated `/extra-load/top-sheet/print` (`approved` default + stamped `draft`) and `/extra-load/teacher/[id]/print`, completed-term `/terms/[id]/extra-load` settlement view, Settings frozen-claim impact note, and `My day` / `Dashboard` cues. Covers AC-04, AC-07, AC-08, AC-10. (`e7fb361`)
- [x] T-08 — Verify on disposable data:
  - new `GOV-01B` safety group on both PGlite and PostgreSQL 17.11 (populated `0032 → 0033` migration, triggers & DB-level separation of duties, 7-role permission matrix including Accounts academic-write denial, submit/withdraw/approve/reject/revoke/policy-drift/frozen-SET-01B, manual claim flow, concurrent double-claim & batch races, RUT-05B withdrawal protection, term-switch closure & completed-term settlement, audit-fault rollback, POST CSV export security & parity, cold PGlite & encrypted PostgreSQL backup/restore parity);
  - affected regression safety groups on both adapters (`T-01`, `T-03`, `BUG-26`, `BUG-29`, `BUG-LOAD-BASIS`, `SET-01A`, `SET-01B`, `GOV-01A`, `RUT-05B`, `TASK-01A`, `AUTH-02`);
  - compiled Edge review (`scripts/review-extra-load-gov.ts`) across 1440, 390 and 320 px for teacher, department approver, accounts officer, admin and denied roles, real Letter Top Sheet & A4 Claim Sheet PDFs, real CSV download verification, and WCAG 2.1 AA axe checks (0 violations).

  Recorded verification evidence and runnable owner review path in [verification.md](verification.md). Covers AC-01–AC-10. (`2faf69f`)
- [x] T-09 — Record owner acceptance (`"accepted."`, 11 December 2026) and merge `codex/gov-01b` into local `main` (issue #15 is complete locally; remote GitHub push/closure happens only when owner requests or agrees).

## Verification and delivery

- Final checks after implementation: `npx tsc --noEmit`, `npm run lint`, `npm run test:domain`, `npm run build` and `npm run test:safety` with `SAFE01_PG_BIN=F:\AI\tools\pgsql-17.11\pgsql\bin` (affected + new `GOV-01B` groups, disclosing any unrun untouched groups honestly).
- All verification uses synthetic data in owned disposable runs under `.tmp/`. The institutional database is never opened, migrated or reset. No routine GitHub push or issue closure.

## Current checkpoint and exact handoff

- **Status:** **Accepted and merged locally** (`"accepted."`, 11 December 2026). Issue #15 (GOV-01A + GOV-01B) is complete locally; remote GitHub push and closing #15 are deferred until an owner-requested synchronization boundary.
- **Branch / base:** `codex/gov-01b` (from local `main` `5e6f1aa`) merged into local `main`. Pre-existing unrelated unstaged working-tree edits (`next-env.d.ts`, `output/perf-01/verified-pglite.json`, `output/perf-01/verified-postgresql.json`) remain untouched.
- **Completed tasks:** T-01 (`744ed3d`), T-02 (`f883257`), T-03 (`654a17d`), T-04 (`21fee80`), T-05 (`827147f`), T-06 (`6f4e569`), T-07 (`e7fb361`), T-08 (`2faf69f`), T-09 (this acceptance record and local merge into `main`).
- **Next session handoff:** Start from local `main`. The owner selects the next bounded item for inspection and specification only (for example: an individually scoped `RB-02 / #33` routine-builder improvement, remaining `CAL-01 / #38` scope such as day swaps/CSV/term copy, an external-gate item `AUTH-01 / #1`, `RUT-03 / #3`, `DEP-01 / #19`, or an owner-requested GitHub synchronization / backed-up institutional migration `0022`–`0033`). Nothing new is authorized yet.
