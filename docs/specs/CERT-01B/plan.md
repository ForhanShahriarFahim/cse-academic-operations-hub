# CERT-01B — Implementation plan

[Issue #42](https://github.com/ForhanShahriarFahim/cse-academic-operations-hub/issues/42) · Accepted & merged · 11 December 2026, Asia/Dhaka

Branch `codex/cert-01b` from local `main` at `4fcc1e3`. [Specification and decisions](spec.md) · [Inspection record](verification.md) · [Workflow sketches](mockups/index.html)

## Proposed approach

- **Schema (migration `0032_certificate-bulk-runs`, additive, D-5).**
  - Create `certificate_bulk_runs`: `department_id`, `template_id`, `template_version_id`, `title`, `source_kind` (`batch` | `course` | `csv` | `xlsx`), `source_label`, nullable `source_batch_id` (`batches`), nullable `source_teaching_group_id` (`teaching_groups`), nullable `term_id` (`academic_terms`), `issue_date` (`date`), `issued_count` (`1 <= issued_count <= 200`), `first_serial`, `last_serial`, `review_digest` (`unique`, 64-char hex), `created_by_user_id`, `created_at` (`timestamptz`). Named `CHECK` constraints without `BETWEEN` for dump/restore parity, plus immutability trigger `certificate_bulk_runs_guard` forbidding UPDATE and DELETE.
  - Alter `issued_certificates`: add nullable `bulk_run_id integer REFERENCES certificate_bulk_runs(id)`, index `issued_certificates_bulk_run_idx`, and extend `issued_certificates_guard()` so `bulk_run_id` cannot be mutated even during `issued → voided`. Existing CERT-01A rows stay untouched (`bulk_run_id = NULL`).
  - Update `src/db/schema.ts`, `src/db/reset-access.ts` (`ACADEMIC_TABLES`), `scripts/safety/time-zone.check.ts` (`ADDED_AFTER_BUG29`) and `scripts/safety/certificates.check.ts` (`DEMIGRATE` keeps testing `0030 → 0031` cleanly).
  - In `next.config.ts`: add `Cache-Control: private, no-store, max-age=0` on `/certificates/bulk/:runId/print`.
- **Database-free bulk rules, spreadsheet parser and minimal single-page PDF/ZIP helpers.**
  - `src/lib/certificates-bulk.ts` (added to `scripts/verify-db-free.ts`):
    - Bulk constants (`CERT_BULK_MAX_ROWS = 200`, `CERT_BULK_UPLOAD_BYTES = 256 * 1024`), run title validation, template-dynamic CSV/`.xlsx` heading and sample-row builder (English + Bangla example rows), auto-suggestion aliases for standard + custom fields.
    - Bounded CSV parser (UTF-8 fatal check, BOM strip, quote validation, Bangla Unicode, 200-row cap) and row mapping/resolution combining per-row mapped cells, inline overrides and shared run-wide defaults through CERT-01A's `validateIssueInput`.
    - In-run duplicate detection, longest-name row selector, canonical payload digest builder, ASCII-safe deduplicated PDF filename generator (`<SERIAL>-<safe-slug>.pdf`).
    - Pure-TS minimal exact-millimeter single-page PDF 1.4 JPEG wrapper (`wrapJpegAsSinglePagePdf(jpegBytes, widthPx, heightPx, widthPt, heightPt)`) so client-side ZIP assembly produces valid A4/Letter `.pdf` files with zero external PDF dependencies.
  - `src/lib/certificate-workbook.ts`: reuses STU-01B's hardened `yauzl` + `saxes` bounded `.xlsx` reader (100 entries, 8 MiB expanded, CRC-32, no macros/external links/DOCTYPE, visible worksheet picker, strict text cells in mapped columns with row/column errors) and text-cell `.xlsx` sample writer via `fflate`.
  - Domain tests in `scripts/verify-certificates-bulk.ts`, added to `npm run test:domain`.
- **Store, review proof, serial block allocation, actions and routes.**
  - Extend `src/lib/certificate-store.ts`: `allocateSerialBlock` (gap-free contiguous block allocation per `(department, prefix, year)` sorted by year to prevent deadlocks), bulk run list & detail loaders, duplicate lookup against non-voided `issued_certificates` for `(departmentId, templateId)`, portal batch/course option & active-student loaders (gated by `manage_students`, selecting zero private phones/notes), and `bulkRunId` filter support in `searchIssuedCertificates`.
  - `src/lib/certificate-bulk-actions.ts`:
    - `loadPortalBatchRecipientsAction` and `loadPortalCourseRecipientsAction` (requires `manage_certificates` + `manage_students`).
    - `inspectCertificateSpreadsheetAction` (worksheet list + headings + suggested mapping for `.xlsx`/CSV; writes nothing).
    - `previewBulkCertificatesAction` (validates rows, checks in-run and register duplicates, returns sanitized preview rows + expiring single-use HMAC review token bound to actor, template, expectedVersionId and canonical payload; writes nothing).
    - `commitBulkCertificatesAction` (template lock, re-auth, active version & replay checks, atomic serial block allocation, `certificate_bulk_runs` + `issued_certificates` + `certificate.bulk_issue` audit in one transaction).
    - `recordBulkReprintAction` (appends `certificate_reprints` for all active certificates in the run + `certificate.bulk_reprint` audit in one transaction).
    - `recordBulkZipDownloadAction` (authorizes, verifies >= 1 active certificate, logs `certificate.bulk_zip_download` audit, returns frozen render payload for browser PDF/ZIP generation).
    - `voidBulkRunRemainingAction` (requires 3–300 char reason + confirmation, voids remaining `issued` certificates in the run + `certificate.bulk_void` audit in one transaction).
  - Routes:
    - `src/app/(portal)/certificates/bulk/sample/route.ts` (`GET`, authenticated, `private, no-store`, `nosniff`, dynamic CSV or `.xlsx` sample for the active template version).
    - `src/app/(portal)/certificates/bulk/[runId]/export/route.ts` (`POST`, same-origin, `private, no-store`, UTF-8 BOM `safeCsv`, audited `certificate.bulk_export`; `GET` returns `405`).
- **Screens, multi-page print and client PDF/ZIP bundler.**
  - `src/lib/certificate-canvas-renderer.ts` (client module): renders a frozen `<CertificateCanvas>` layout onto an offscreen 200 DPI canvas after `document.fonts.ready` using browser HarfBuzz/DirectWrite Bangla shaping, converts to JPEG, wraps each via `wrapJpegAsSinglePagePdf`, adds `register.csv`, and creates the `.zip` with `fflate` (`zipSync`) while reporting accessible progress.
  - Update `src/components/certificates/cert-tabs.tsx` (add **Bulk runs** tab + **Bulk issue** action), `src/components/certificates/certificate-print.module.css` (`.bulkPacket` exact per-page breaks without trailing blank page), `src/app/(portal)/certificates/page.tsx` and template detail (add **Bulk issue** button on active templates), `src/components/certificates/register-browser.tsx` and `certificate-detail-panel.tsx` (bulk run link & filter).
  - New pages & components:
    - `/certificates/bulk` (`BulkRunsTable`)
    - `/certificates/bulk/new` (`BulkIssueWorkbench` — source selector, spreadsheet upload/mapping, shared defaults, row preview with inline overrides/exclusions, live `<CertificateCanvas>` stepper + Preview longest name, atomic confirm)
    - `/certificates/bulk/[runId]` (`BulkRunDetailPanel` — multi-page print link, ZIP PDF bundler with progress, CSV export, bulk reprint form, Void remaining panel, certificate table and audit log)
    - `/certificates/bulk/[runId]/print` (multi-page exact A4/Letter print packet, `private, no-store`).

## Approval record

- 11 December 2026, owner: "Go for the next task." Row 26 of the local delivery plan still has CERT-01B open (the rest of #42), and the CERT-01A handoff named it next. This starts CERT-01B inspection and specification from local `main` (`4fcc1e3`). It does not authorize implementation.
- 11 December 2026, owner: "Approve as recommended". D-1–D-7 are approved as recommended. Implementation and verification of T-03–T-08 are authorized on `codex/cert-01b`. Institutional database migration, public/QR verification and GitHub pushes/issue closure remain unauthorized.
- 11 December 2026, owner: "Accept, merge and sync with GitHub". Authorizes T-09: record acceptance, merge `codex/cert-01b` into `main`, push `main` to `origin`, close issue #42 as completed and update the roadmap index #16. Institutional database migration (`0022`–`0032`) remains separate and unauthorized.

## Tasks

- [x] T-01 — Inspect issue #42, CERT-01A schema/store/actions/canvas/print, STU-01B workbook/CSV/proof patterns, auth policy, safety checks and Next.js 16 route handler docs. Propose `spec.md` (D-1–D-7, AC-01–AC-10), `plan.md`, `verification.md` and `mockups/index.html`. (`8ea9e77`)
- [x] T-02 — Record and commit the owner's decisions on D-1–D-7 and implementation approval. (`3e78fff`)
- [x] T-03 — Migration `0032_certificate-bulk-runs`, schema updates, `next.config.ts` print header, `reset-access.ts`, `time-zone.check.ts` and `certificates.check.ts` demigrate guard; verify migration, constraints and immutability triggers on populated `0031` PGlite and PostgreSQL copies. Covers AC-09. (`ebf7c1e`)
- [x] T-04 — Pure rules in `src/lib/certificates-bulk.ts` (CSV parsing, dynamic mapping, shared defaults, duplicate detection, sample generation, minimal exact-mm single-page PDF wrapper, filename deduplication) and `src/lib/certificate-workbook.ts` (bounded `.xlsx` reader/writer) + `scripts/verify-certificates-bulk.ts` and DB-free check. Covers AC-02, AC-04, AC-07. (`d191c2e`)
- [x] T-05 — Store extensions (`allocateSerialBlock`, bulk run loaders, portal batch/course student loaders, duplicate lookup, register run filter), audited bulk Server Actions (`certificate-bulk-actions.ts`), sample route (`/certificates/bulk/sample`) and run CSV export route (`/certificates/bulk/[runId]/export`). Covers AC-01, AC-02, AC-03, AC-05, AC-07, AC-08. (`09ef436`)
- [x] T-06 — Bulk runs tab & history (`/certificates/bulk`), Bulk issue workbench (`/certificates/bulk/new`: Portal batch/course + CSV/`.xlsx` upload & mapping + shared defaults + row preview/overrides + live `<CertificateCanvas>` stepper & longest-name check + atomic confirm) and Certificates/Template links. Covers AC-01, AC-02, AC-03, AC-04, AC-05. (`330aaf8`)
- [x] T-07 — Bulk run detail (`/certificates/bulk/[runId]`), multi-page A4/Letter print packet (`/certificates/bulk/[runId]/print`), browser 200 DPI Bangla-accurate individual-PDF ZIP bundler (`certificate-canvas-renderer.ts`), bulk reprint, Void remaining in run, and register/detail cross-links. Covers AC-06, AC-07, AC-08. (`cea55b9`)
- [x] T-08 — Verify on disposable data (`aa0c845`):
  - new `CERT-01B` safety group on both PGlite and PostgreSQL 17.11 (migration `0031 → 0032`, immutability triggers, role & department matrix, `manage_students` boundary and phone exclusion, `.xlsx`/CSV security & non-text rejections, stale template & double-submit replay refusal, concurrent single+bulk serial allocation, audit rollback, bulk reprint, bulk void, backup/restore parity, unchanged existing rows and publication fingerprints);
  - affected safety regression groups on both adapters (`T-01 isolation`, `BUG-26 reset`, `BUG-29 time zones`, `CERT-01A`, `CERT-01B`, `AUTH-02` — 11/11 passed);
  - compiled Edge review (`scripts/review-certificates-bulk.ts`) at 1440, 390 and 320 px across 5 roles, real multi-page A4 PDF print inspection (3-page & 2-page after void, English + Bangla), real ZIP download with unzip/PDF-header/MediaBox/CSV readback verification, and WCAG 2.1 AA axe checks (0 violations).

  Record verification evidence and runnable owner review path. Covers AC-01–AC-10.
- [x] T-09 — Record owner acceptance, merge into local `main`, push `main` to `origin` and close issue #42 as completed.

## Verification and delivery

- Final checks: `npx tsc --noEmit`, `npm run lint`, `npm run test:domain`, `npm run build` and `npm run test:safety` with `SAFE01_PG_BIN=F:\AI\tools\pgsql-17.11\pgsql\bin` (or affected groups + honest disclosure).
- Only synthetic data in owned disposable copies. The institutional database is not opened, migrated or reset. Nothing is pushed unless requested.

## Current checkpoint and exact handoff

- **State.** Accepted ("Accept, merge and sync with GitHub") on 11 December 2026, merged into `main` from `codex/cert-01b`, pushed to `origin/main` and issue #42 closed as completed (CERT-01A + CERT-01B complete).
- **Next.** The next session starts from local `main`; the owner chooses the next bounded item (such as an individually scoped `RB-02 / #33` routine-builder improvement, `GOV-01B` claim review/payment status, `CAL-01` remaining scope, or an external-gate readiness item like `AUTH-01 / #1`, `RUT-03 / #3`, `DEP-01 / #19`), with inspection and specification only. Nothing new is authorized.
- **Not authorized.** Public/QR certificate verification, institutional database migration (`0022`–`0032`), or any new feature implementation without its own approved plan.
