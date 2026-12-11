# GOV-01B — Inspection and verification record

[Issue #15](https://github.com/ForhanShahriarFahim/cse-academic-operations-hub/issues/15) · [Specification](spec.md) · [Implementation plan](plan.md) · [Workflow sketches](mockups/index.html)

Verified revision: Planning package (T-01) on `codex/gov-01b` from local `main` (`5e6f1aa`) · 11 December 2026, Asia/Dhaka

## Inspection, 11 December 2026 (Asia/Dhaka)

- **Git.** Branch `codex/gov-01b` was created from local `main` (`5e6f1aa`, merged CERT-01B). Three pre-existing unrelated working-tree changes (`next-env.d.ts`, `output/perf-01/verified-pglite.json`, `output/perf-01/verified-postgresql.json`) were inspected and preserved untouched (not staged or committed). No application code, schema or database was touched.
- **GitHub (read-only).** Issue #15 was read with `gh issue view 15 --json number,title,state,body,comments`: open, containing the original GOV-01 goal/acceptance ("claims move through review without losing their original class records; every transition has actor, time, and reason") and the 28 November 2026 GOV-01A progress comment. No remote writes were made.
- **Inspected codebase seams:**
  - `src/db/schema.ts`: `extra_load_classes` (with `0027` `class_change_id`) and `extra_load_manual_summaries` have no claim or payment tables/columns. Designing `0033` as three purely additive tables (`extra_load_payment_batches`, `extra_load_claims`, `extra_load_claim_items`) plus protection triggers keeps existing rows and earlier migration tests (`class-change-link.check.ts`) completely intact.
  - `src/lib/auth/policy.ts`, `src/lib/auth/index.ts`, `src/lib/auth/access-summary.ts`, `scripts/safety/children/auth-scenarios.ts`: `department_approver` currently lacks `review_extra_load` and `view_payment_reports`; `accounts_officer` currently holds `review_extra_load` (allowing manual top-sheet creation/deletion) and lacks a payment-recording capability. Existing `auth-scenarios.ts` checks only `accounts_officer` → `view_payment_reports`, so reallocating `review_extra_load` to `department_approver` and adding `record_extra_load_payments` for `accounts_officer` / `system_administrator` introduces no auth regression.
  - `src/lib/policy-store.ts` and `src/lib/policy-versions.ts`: `impactInput` reads every `extra_load_classes` and `extra_load_manual_summaries` row dynamically; GOV-01B must freeze approved/in-payment/paid claim lines and exclude them from `SET-01B` repricing while disclosing their count.
  - `src/lib/class-change-actions.ts`: `withdrawClassChangeAction` already refuses withdrawal while an `extra_load_classes` row references `class_change_id`; locking active-claim classes against deletion automatically preserves linked make-ups and substitutes.
  - `src/lib/term-actions.ts` and `scripts/safety/children/term-workspace-scenarios.ts`: active-term writes run through `withActiveTermContext` / `TermWriteContext`; `activateTermAction` closes open routine requests and stales open policy proposals on term switch. Completed-term settlement for already-approved claims is surfaced as owner decision D-6.
  - `src/db/reset-access.ts`, `src/lib/term-protection.ts`, `scripts/safety/time-zone.check.ts`, `scripts/verify-db-free.ts`, `next.config.ts`: identified every registry that must be updated when implementing `0033` and the new print routes.

## Acceptance evidence

All implementation acceptance criteria remain **Pending** until owner approval (T-02) and implementation/verification (T-03–T-08).

| Criterion | Status | Planned verification |
| --- | --- | --- |
| AC-01 | Pending | Domain tests (`verify-extra-load-claims.ts`) + both-adapter `GOV-01B` safety group |
| AC-02 | Pending | Both-adapter `GOV-01B` safety group (7-role matrix + server & DB separation-of-duties checks) |
| AC-03 | Pending | Domain tests + both-adapter `GOV-01B` & `SET-01B` safety groups (policy drift & frozen approved rates) |
| AC-04 | Pending | Both-adapter `GOV-01B` safety group (Accounts academic-write denial, batch lifecycle, DB immutability triggers) |
| AC-05 | Pending | Both-adapter `GOV-01B` safety group (manual draft → submit → approve → batch → paid + deletion lock) |
| AC-06 | Pending | Both-adapter `GOV-01B` safety group (concurrent double-claim/review/batch races, RUT-05B lock, audit-fault rollback) |
| AC-07 | Pending | Route checks + compiled Edge review (`review-extra-load-gov.ts`) with real Letter/A4 PDF & UTF-8 BOM CSV readback |
| AC-08 | Pending | Both-adapter `GOV-01B` + `term-workspace`, `history`, `BUG-LOAD-BASIS` safety groups |
| AC-09 | Pending | Populated `0032 → 0033` migration, repeat migration, cold PGlite & encrypted PostgreSQL 17.11 backup/restore + `BUG-26` / `BUG-29` |
| AC-10 | Pending | `npx tsc --noEmit`, `npm run lint`, `npm run test:domain`, `npm run build`, compiled Edge review at 1440/390/320 px + axe (0 violations) |

## Documentation checks (T-01)

- [x] Links and relative paths across `spec.md`, `plan.md`, `verification.md`, `mockups/index.html`, `PROJECT_BRIEF.md` and `LOCAL_DELIVERY_2026-10-26.md` verified (0 broken links, 0 broken anchors).
- [x] `mockups/index.html` checked for valid tag balance, responsive 390/320 px card layout, institutional print format and WCAG contrast tokens.
- [x] `git diff --check` and staged diff reviewed: documentation and sketches only, zero application/schema/database changes, and pre-existing unrelated modified files untouched.

## Delivery and acceptance

- Branch: `codex/gov-01b` (base `5e6f1aa`)
- Implementation approval: **Approved as recommended** on 11 December 2026 (D-1–D-7, authorizing T-03–T-08)
- Owner acceptance: **Pending**
- Local merge: **Pending**
- GitHub synchronization / issue #15 status: Open as read on 11 December 2026; local-first policy defers remote updates until an agreed synchronization boundary.
