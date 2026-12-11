# CERT-01B — Inspection and verification record

[Specification](spec.md) · [Plan](plan.md)

## Inspection, 11 December 2026 (Asia/Dhaka)

- **Git.** Branch `codex/cert-01b` was created from local `main` `4fcc1e3` (merged CERT-01A). Pre-existing unrelated working-tree modifications (`next-env.d.ts`, `output/perf-01/verified-pglite.json`, `output/perf-01/verified-postgresql.json`) were inspected and left untouched.
- **GitHub.** Issue #42 was read read-only with `gh issue view 42 --json number,title,state,body,comments`: open, carrying the original 30 September 2026 scope and the 11 December 2026 CERT-01A partial-delivery comment. No remote writes were made.
- **Key baseline findings addressed in implementation:**
  - Extended `issued_certificates_guard()` in `drizzle/0032_certificate-bulk-runs.sql` so `bulk_run_id` cannot be altered even during `issued → voided`.
  - Updated `scripts/safety/certificates.check.ts` (`DEMIGRATE`) to drop `certificate_bulk_runs` and `certificate_bulk_runs_guard()` when verifying `0030 → 0031`.
  - Enforced unscoped `manage_students` strictly on portal batch/course loaders and `studentId` links, keeping CSV/`.xlsx` bulk generation open to all `manage_certificates` holders with zero reads of `students`.
  - Reused existing `yauzl`, `saxes` and `fflate` dependencies — zero new npm packages added.

## Verification, 11 December 2026 (Asia/Dhaka)

All checks ran on owned disposable databases under `.tmp/`. The institutional database was never opened, backed up, migrated or reset. Migration `0032_certificate-bulk-runs` was applied only to disposable PGlite and PostgreSQL 17.11 copies.

| Check | Result |
| --- | --- |
| `npx tsc --noEmit` | Passed (0 errors). |
| `npm run lint` | Passed (0 errors, 0 warnings across all source and test files). |
| `npm run test:domain` (33 scripts, including `scripts/verify-certificates-bulk.ts` and `certificates-bulk` in `scripts/verify-db-free.ts`) | Passed. |
| `npm run build` (default Next.js 16.3.4 Turbopack configuration) | Passed (all 17 `/certificates/*` routes including the 6 new `/certificates/bulk*` routes compiled cleanly). |
| `CERT-01B bulk certificates` safety group on both PGlite and PostgreSQL 17.11 (`scripts/safety/certificates-bulk.check.ts`) | Passed on both adapters (populated `0031 → 0032` migration preserving single-issued `bulk_run_id = NULL` rows, immutability triggers, constraints, permission matrix across 6 roles/departments, `manage_students` boundary & phone/note exclusion, multi-sheet `.xlsx` & CSV intake, tampered/replay/stale refusal, concurrent single+bulk serial allocation, audit-fault rollback, bulk reprint, ZIP download, POST CSV export, bulk void, cold PGlite & encrypted PostgreSQL backup/restore fingerprint parity). |
| Affected safety regression groups (11 groups total across PGlite and PostgreSQL 17.11): `T-01 isolation`, `BUG-26 reset`, `BUG-29 time zones`, `CERT-01A certificates`, `CERT-01B bulk certificates`, `AUTH-02 accounts` | Passed (11/11, exit 0; default PGlite directory metadata unchanged). |
| Compiled Edge + multi-page A4 PDF + real ZIP readback + axe review (`npx tsx scripts/review-certificates-bulk.ts --check`, port 3262/3263) | Passed (zero horizontal overflow at 1440, 390 and 320 px; zero WCAG 2.1 AA axe violations across all screens and 5 roles after fixing row-opacity contrast caught on the first run; visually verified desktop/390 px previews, 3-page & 2-page A4 landscape PDFs with Bangla conjuncts & signature overlays, real `.zip` download unzipped to 3 `%PDF-1.4` exact A4 landscape PDFs + UTF-8 BOM `register.csv`, approver `.xlsx` upload & bulk void, and denied roles). |

### Acceptance criteria mapping

- **AC-01 (Role & department permissions + student privacy):** Verified in `certificates-bulk-scenarios.ts` (both adapters) and `review-certificates-bulk.ts` across unscoped admin, `department_approver` (CSE and EEE), `routine_coordinator`, `teacher` and `read_only_viewer`. Private phone (`01700008888`) and legacy notes never appear in responses, preview DOM, DB `field_values`, CSV or audit events. Approver sees no Portal batch/course controls and is refused on forged `studentId`.
- **AC-02 (Template samples, bounded CSV/`.xlsx` & text cells):** Verified in `verify-certificates-bulk.ts`, `certificates-bulk-scenarios.ts` and `review-certificates-bulk.ts` (UTF-8 BOM sample CSV & text-cell `.xlsx` downloads; macro, numeric-cell, formula, > 200-row and > 256 KiB refusals; multi-sheet `.xlsx` selection; Bangla Unicode & leading-zero `00221014004` preserved).
- **AC-03 (Portal batch/course sources & inline overrides):** Verified on both adapters and compiled Edge (active students loaded, inactive student and inactive enrollment excluded, inline Bangla override leaves `students.full_name` untouched, `student_id` linked on issued rows).
- **AC-04 (Duplicate warnings, error blocking & live canvas preview):** Verified in `verify-certificates-bulk.ts`, `certificates-bulk-scenarios.ts` (register duplicate warning citing `CSE-BLK-2026-0001`, blocking errors prevent commit) and `review-certificates-bulk.ts` (**Preview longest name** jumped to `Mohammad Abdullah Al Mamun Chowdhury`).
- **AC-05 (Atomic commit, review proof, stale version, replay, concurrency & audit rollback):** Verified in `certificates-bulk.check.ts` and `certificates-bulk-scenarios.ts` on both adapters (tampered title and double-submit replay refused with zero writes; stale `expectedVersionId` after v2 activation refused; concurrent single+bulk issues yielded gap-free `0005–0007`; injected audit fault rolled back `certificate_bulk_runs`, `issued_certificates` and `certificate_serial_counters`).
- **AC-06 (Multi-page exact A4/Letter print packet):** Verified in `review-certificates-bulk.ts` (`05-bulk-print-3pages-a4.pdf`: 3 crisp A4 landscape pages with Bangla conjuncts & signature overlay, zero trailing blank page; after 1 individual void, `06-bulk-print-2pages-after-void.pdf`: 2 pages with `1 voided omitted` banner; `Cache-Control: private, no-store, max-age=0`).
- **AC-07 (ZIP of individual PDFs + UTF-8 BOM `register.csv` & POST CSV export):** Verified in `verify-certificates-bulk.ts`, `certificates-bulk-scenarios.ts` (`GET` 405, cross-site `Origin` 403, UTF-8 BOM + `'=HYPERLINK` formula neutralization) and `review-certificates-bulk.ts` (real browser ZIP download unzipped via `fflate` to 3 exact `%PDF-1.4` `/MediaBox [0 0 841.89 595.28]` `/DCTDecode` PDFs + UTF-8 BOM `register.csv`).
- **AC-08 (Bulk reprint & Void remaining in run):** Verified in `certificates-bulk-scenarios.ts` and `review-certificates-bulk.ts` (bulk reprint skips voided certificates and appends individual `certificate_reprints` rows; Void remaining preserves earlier individual void reasons, retires all serials and disables subsequent print/ZIP/reprint).
- **AC-09 (Migration `0032`, immutability triggers, backup/restore & regressions):** Verified on both PGlite and PostgreSQL 17.11 (existing `0031` single-issued rows untouched with `bulk_run_id = NULL`, `certificate_bulk_runs_guard` and extended `issued_certificates_guard` enforced, cold PGlite & encrypted PostgreSQL backup/restore fingerprint parity, `BUG-26`, `BUG-29`, `CERT-01A`, `AUTH-02` and `T-01` all pass).
- **AC-10 (Desktop/mobile/axe & clean build):** Verified by `tsc`, `eslint`, all 33 domain tests, default Turbopack `npm run build` and compiled Edge/axe review (0 violations, <= 2 px overflow across 1440/390/320 px; synthetic captures in `.tmp/cert-01b/browser/` are gitignored).

### Corrections caught & fixed during verification

1. **Batch/course default selection (`BulkIssueWorkbench`):** The first Edge run revealed that sorting batches alphabetically (`DIPLOMA` before `HSC`) preselected an empty batch. Updated `BulkIssueWorkbench` to preselect the first batch and teaching group with `activeStudentCount > 0`.
2. **WCAG 2.1 AA contrast on voided/excluded rows:** Axe flagged `opacity-70` on voided rows in `BulkRunDetailPanel` for reducing clay/muted text contrast below 4.5:1. Replaced `opacity-*` on table rows in both `BulkRunDetailPanel` and `BulkIssueWorkbench` with solid `bg-sheet` tint, passing axe cleanly with 0 violations.

### Limits disclosed honestly

- Only the affected and neighboring safety regression groups (11 groups across PGlite and PostgreSQL 17.11: `T-01`, `BUG-26`, `BUG-29`, `CERT-01A`, `CERT-01B`, `AUTH-02`) were run; the full 82-group `npm run test:safety` suite covering untouched modules (such as `ROM-01*`, `BAT-01*`, `OD-01*`, `ATT-*`, `LEAVE-*`, `TASK-*`) was not rerun since their tables and code were untouched.
- Pre-existing unstaged files (`next-env.d.ts`, `output/perf-01/verified-pglite.json`, `output/perf-01/verified-postgresql.json`) remain uncommitted and untouched.
- Public online/QR verification and email delivery remain out of scope (deferred per CERT-01A D-8).

## Delivery commit index

| Task | Commit | Summary |
| --- | --- | --- |
| **T-01** | `8ea9e77` | Specification (`D-1–D-7`, `AC-01–AC-10`), plan, inspection record and static sketches. |
| **T-02** | `3e78fff` | Owner approval ("Approve as recommended") recorded before implementation. |
| **T-03** | `ebf7c1e` | Additive migration `drizzle/0032_certificate-bulk-runs.sql`, schema, print `no-store` header, `reset-access.ts`, `time-zone.check.ts`, `certificates.check.ts` demigrate guard. |
| **T-04** | `d191c2e` | Pure bulk rules (`src/lib/certificates-bulk.ts`), hardened `.xlsx` reader/writer (`src/lib/certificate-workbook.ts`), minimal exact-mm PDF 1.4 wrapper and domain tests (`scripts/verify-certificates-bulk.ts`). |
| **T-05** | `09ef436` | Store extensions (`allocateSerialBlock`, bulk run & portal loaders), audited review-proof Server Actions (`src/lib/certificate-bulk-actions.ts`), template sample route and run POST CSV export route. |
| **T-06** | `330aaf8` | Bulk runs tab & history (`/certificates/bulk`), Bulk issue workbench (`/certificates/bulk/new`) and Certificates/Template navigation updates. |
| **T-07** | `cea55b9` | Bulk run detail (`/certificates/bulk/[runId]`), multi-page exact A4/Letter print packet (`/certificates/bulk/[runId]/print`), browser 200 DPI Bangla-accurate PDF/ZIP bundler (`src/lib/certificate-canvas-renderer.ts`) and register/detail cross-links. |
| **T-08** | `aa0c845` | Both-adapter `CERT-01B` safety suite, compiled Edge/A4 PDF/ZIP/axe review (`scripts/review-certificates-bulk.ts`) and verification UX/contrast fixes. |

## Owner review

```powershell
npx tsx scripts/review-certificates-bulk.ts --serve
```

Then open, one at a time:
- `http://localhost:3263/as/admin?to=/certificates/bulk` (unscoped admin: Portal batch `HSC-26CERTB` & Portal course loading without phones, live `<CertificateCanvas>` preview & longest-name check, atomic issue, real ZIP download of 3 PDFs + CSV, multi-page A4 print, bulk reprint, register run filter)
- `http://localhost:3263/as/approver?to=/certificates/bulk/new` (Head of CSE: CSV/`.xlsx` upload only with template sample downloads, no portal student directory access, bulk void)
- `http://localhost:3263/as/coordinator?to=/certificates/bulk` (routine coordinator: refused)
- `http://localhost:3263/as/teacher?to=/certificates/bulk` (teacher: refused)
- `http://localhost:3263/as/viewer?to=/certificates/bulk` (read-only viewer: refused)

Runs on a disposable PostgreSQL database with a preloaded bilingual English/Bangla template, signature overlay and synthetic batch/course students. Stop with Ctrl+C.

## Acceptance, 11 December 2026 (Asia/Dhaka)

- Owner: `"Accept, merge and sync with GitHub"`
- Merged `codex/cert-01b` into `main`, pushed `main` to `origin`, posted completion summary on GitHub #42 and closed #42 as completed. Institutional database untouched.
