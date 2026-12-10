# CERT-01A — Implementation plan

[Issue #42](https://github.com/ForhanShahriarFahim/cse-academic-operations-hub/issues/42) · Accepted & merged · 11 December 2026, Asia/Dhaka

Branch `codex/cert-01a` from local `main` at `4fd6747`. [Specification and decisions](spec.md) · [Inspection record](verification.md) · [Workflow sketches](mockups/index.html)

## Proposed approach

- **Schema (migration `0031_certificates`, additive).**
  - `certificate_files`: `department_id`, `kind` (`background` | `signature`), `label`, `file_name`, `content_type` (`image/png` | `image/jpeg`), `byte_size` (<= 5 MB background, <= 500 KB signature), `width_px` / `height_px` (<= 6000 / <= 2000), `sha256`, `content` (`bytea`), `status` (`active` | `retired`), upload and retirement metadata. Trigger forbids mutating binary columns (`content`, `sha256`, `byte_size`, `width_px`, `height_px`, `content_type`, `kind`, `department_id`).
  - `certificate_templates`: `department_id`, `name` (unique case-insensitively per department), `category`, `serial_prefix`, `description`, `status` (`active` | `archived`), timestamps and archive metadata.
  - `certificate_template_versions`: `template_id`, `version_number` (unique with `template_id`), `status` (`draft` | `active` | `superseded`), `page_size` (`a4` | `letter`), `orientation` (`landscape` | `portrait`), `background_file_id`, `layout` (`jsonb`), `change_note`, timestamps and activation/supersede timestamps. Partial unique indexes enforce at most one `active` and one `draft` per template. Guard trigger forbids deleting or editing `active` and `superseded` versions (allowing only `active → superseded`).
  - `certificate_serial_counters`: composite primary key `(department_id, serial_prefix, issue_year)` and `last_number`, updated atomically inside the issue transaction to allocate sequential unique serial numbers under concurrent requests.
  - `issued_certificates`: `department_id`, `template_id`, `template_version_id`, `serial_number` (unique), `recipient_name`, `recipient_code`, optional `student_id`, optional `term_id`, `issue_date`, frozen `field_values` (`jsonb`), `status` (`issued` | `voided`), issue and void metadata, optional `replaces_certificate_id`. Guard trigger forbids deletion and any edit except one-way `issued → voided`.
  - `certificate_reprints`: append-only rows (`certificate_id`, `reprinted_by_user_id`, `reprinted_at`, optional `note`) with a guard trigger forbidding updates and deletions.
  - Update `src/db/reset-access.ts` (`ACADEMIC_TABLES` in FK-safe order) and `scripts/safety/time-zone.check.ts` (`ADDED_AFTER_BUG29`).
- **Capability and Next.js config.**
  - Add `manage_certificates` to `ROLE_CAPABILITIES` (`src/lib/auth/policy.ts`) for `system_administrator`, `academic_administrator` and `department_approver` (D-5), and update policy tests if needed.
  - In `next.config.ts`: raise `experimental.serverActions.bodySizeLimit` from `"3mb"` to `"6mb"` (D-2; leave attachments remain enforced at 2 MB in `src/lib/leave-files.ts`) and add `Cache-Control: private, no-store, max-age=0` for `/certificates/issued/:id/print`.
- **Database-free rules.** `src/lib/certificates.ts` (added to `scripts/verify-db-free.ts`):
  - PNG/JPEG magic-byte sniffing and pure-TypeScript `IHDR` / `SOF` dimension parsing (blocking SVG, PDF, corrupt files and decompression bombs); filename sanitization.
  - Page geometry (`mm` and `pt` dimensions for A4/Letter landscape/portrait), font catalog (Latin + `Noto Serif Bengali` / `Noto Sans Bengali` with local fallbacks), Bangla and English date formatting, serial prefix and serial number formatting.
  - Layout validation (up to 30 text fields, 4 signature overlays, bounds `x + width <= 100%`, hex color, font size `6–72 pt`), issue-value resolution and register CSV projection via `safeCsv`.
  - Domain tests in `scripts/verify-certificates.ts`, added to `npm run test:domain`.
- **Store, actions and routes.**
  - `src/lib/certificate-store.ts`, `src/lib/certificate-data.ts` and `src/lib/certificate-actions.ts`: every mutation runs inside `auditedChange` with server capability + department checks, stale-edit checks (`updated_at` and active-version checks) and atomic serial allocation. Student directory prefill runs via a POST Server Action gated by both `manage_certificates` and `manage_students`, returning no phone or legacy notes.
  - `src/app/(portal)/certificates/files/[fileId]/route.ts`: serves backgrounds and signatures only to department holders of `manage_certificates` with checked MIME type, `nosniff`, `private, no-store` and `Content-Security-Policy: default-src 'none'; sandbox`.
  - `src/app/(portal)/certificates/register/export/route.ts`: authenticated CSV export using `safeCsv` (UTF-8 BOM for Bangla in Excel), `private, no-store`, audited without raw PII.
- **Screens and shared projection.**
  - Shared `<CertificateCanvas>` (`src/components/certificates/certificate-canvas.tsx` and `certificate-print.module.css`) rendering the exact background, signature overlays and fields with container-query font scaling (`cqw`) on screen and physical `mm`/`pt` dimensions in `@media print` (D-7).
  - Load `Noto Serif Bengali` and `Noto Sans Bengali` in `src/app/(portal)/certificates/layout.tsx` (matching `src/app/layout.tsx`'s stylesheet approach) with local fallbacks.
  - Routes: `/certificates` (Templates tab), `/certificates/templates/new`, `/certificates/templates/[id]`, `/certificates/templates/[id]/design` (visual canvas drag + keyboard arrow nudge + numeric inspector + English/Bangla sample toggle), `/certificates/signatures`, `/certificates/issue`, `/certificates/register`, `/certificates/issued/[id]` and `/certificates/issued/[id]/print`.
  - Navigation: **Certificates** under **Administration** (`required: ["manage_certificates"]`) in `src/components/nav.tsx`.

## Approval record

- 10 December 2026, owner: "go for the next task." Row 26 of the local delivery plan names CERT-01 / #42 next, and the TASK-01B handoff named it first. This starts CERT-01A inspection and specification from local `main` (`4fd6747`). It does not authorize implementation.
- 10 December 2026, owner: "Approved and later I will cross-check everything with claude opus so tasks that you are implementing please just leave a mark so that opus later can just review those tasks easily and quickly." D-1–D-8 are approved as recommended. Implementation of T-03–T-08 is authorized on `codex/cert-01a`. Every implemented task is marked `[Cross-check: Opus]` with its commit hash and touched files for fast cross-checking. Institutional migration, CERT-01B, online/QR verification and GitHub pushes remain unauthorized.
- 11 December 2026, owner: "accepted and merge and sync with github." Authorizes T-09 (record acceptance, merge `codex/cert-01a` into `main`, push `main` to `origin` and post a partial-delivery update on GitHub #42 while keeping #42 open for CERT-01B). Institutional database migration remains unauthorized.

## Tasks

- [x] T-01 — Inspect issue #42, schema, auth and student directory privacy (`STU-01A`), database binary storage (`LEAVE-01B`), print stylesheets, fonts, Next.js 16 upload limits and safety checks. Propose `spec.md` (D-1–D-8, AC-01–AC-10), `plan.md`, `verification.md` and `mockups/index.html`. `[Cross-check: Opus · 52b0809]`
- [x] T-02 — Record and commit the owner's decisions on D-1–D-8 and implementation approval. `[Cross-check: Opus · 615c199]`
- [x] T-03 — Migration `0031_certificates`, schema, `manage_certificates` capability, `next.config.ts` updates, `reset-access.ts` and `time-zone.check.ts`; verify migration, constraints and immutability triggers on populated PGlite and PostgreSQL copies. Covers AC-03, AC-09. `[Cross-check: Opus · c471b71]`
- [x] T-04 — Pure rules in `src/lib/certificates.ts` with domain tests (`scripts/verify-certificates.ts`) and DB-free import check. Covers AC-02, AC-04, AC-08. `[Cross-check: Opus · 052696b]`
- [x] T-05 — Certificate store, data loaders, server actions (templates, versions, signatures, student-directory prefill, single issue, reprint, void), binary file route and register CSV export route. Covers AC-01, AC-02, AC-03, AC-05, AC-07, AC-08. `[Cross-check: Opus · ff17c88]`
- [x] T-06 — Shared `<CertificateCanvas>` projection, print CSS, Bangla font loading, Templates library, Signatures library and Visual Field Designer (pointer drag, keyboard arrows, numeric inspector, sample preview). Covers AC-03, AC-04. `[Cross-check: Opus · b397d9a]`
- [x] T-07 — Issue certificate page, Issue register (POST search + filters + CSV), Certificate detail (reprint log, Void, Reissue as new), exact A4/Letter print page and Administration navigation. Covers AC-01, AC-05, AC-06, AC-07, AC-08. `[Cross-check: Opus · b495c50]`
- [x] T-08 — Verify on disposable data:
  - new `CERT-01A` safety group on both adapters (permission matrix, student-directory gate and phone exclusion, upload/dimension rejections, immutability triggers, concurrent serial allocation, audit rollback, backup/restore binary checksum parity, unchanged row counts and publication fingerprints);
  - affected safety regression suite (`SAFE-01 isolation`, `BUG-26`, `BUG-29`, `LEAVE-01B`, `AUTH-02`, `TASK-01B`, `CERT-01A`, `CRS-01A` PostgreSQL — 14/14 passed; see `verification.md` for full-suite note);
  - compiled Edge review at 1440, 390 and 320 px as an unscoped administrator, a department approver, a routine coordinator, a teacher and a viewer, plus A4 landscape issued and VOID PDF prints with English and Bangla text and axe WCAG 2.1 AA checks.

  Record the evidence, Claude Opus cross-check index and runnable owner review. Covers AC-01–AC-10. `[Cross-check: Opus · 7c39a24]`
- [x] T-09 — Record owner acceptance, merge into local `main` and synchronize with GitHub (`main` + #42 update). Parent #42 stays open for CERT-01B.

## Verification and delivery

- Final checks: `npx tsc --noEmit`, `npm run lint`, `npm run test:domain`, `npm run build` and `npm run test:safety` with `SAFE01_PG_BIN=F:\AI\tools\pgsql-17.11\pgsql\bin`.
- Only synthetic data in owned disposable copies. The institutional database is not opened, migrated or reset. Nothing is pushed unless requested.

## Current checkpoint and exact handoff

- **State.** Accepted ("accepted and merge and sync with github.") on 11 December 2026, merged into `main` from `codex/cert-01a` and pushed to GitHub. Parent #42 stays open for CERT-01B.
- **Next.** The next session starts from local `main`; the owner chooses CERT-01B (bulk certificate generation from batches/courses and CSV/`.xlsx` with multi-page PDF/ZIP output) or another item, with inspection and specification only. Nothing new is authorized.
- **Not authorized.** CERT-01B implementation, public/QR verification, institutional database migration (`0022`–`0031`), or closing #42.
