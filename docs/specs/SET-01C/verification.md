# SET-01C — Verification and inspection record

Issue: [#14 SET-01](https://github.com/ForhanShahriarFahim/cse-academic-operations-hub/issues/14) · Specification: [spec.md](spec.md) · Plan: [plan.md](plan.md) · Sketches: [mockups/index.html](mockups/index.html)
Verified revision: T-03–T-06 delivery on `codex/set-01c` from `main` (`4e664da`)
Date: 18 December 2026, Asia/Dhaka

## T-01 code and issue inspection (18 December 2026)

Read-only inspection of `main` (`4e664da`) and GitHub issue `#14` (zero institutional `.data/` commands run):

1. **Settings & hardcoded branding surface:**
   - `src/app/(portal)/settings/page.tsx` rendered static arrays `BLOCKING_DECISIONS` (12 items) and `OPERATIONAL` (9 items), read-only `INSTITUTION` constants from `src/lib/constants.ts`, a hardcoded September `"synthetic development data"` note, and called `getPortalData()` directly (failing if no term is active).
   - 15+ print and chrome consumers hardcoded `INSTITUTION.*` or literal university/department strings (`PrintHeader`, `IndividualRoutineSheets`, `OfficialRoutinePackage`, `RoutineDocument`, `ResourcePrintDocument`, `extra-load` top sheet/batch/claim/teacher prints, `leave` application/calendar prints, `routine/changes/notice`, `terms/[id]/calendar` & `expected` prints, `PortalShell`, `GateLayout`, `/public/routine`).
   - `TCH-02` (`src/components/teacher-routine/sheet.tsx` + `src/lib/teacher-routine-sheet.ts`) budgets `TEACHER_SHEET_MM.capacity = 220` mm with `.teacher-routine-mark` absolutely positioned on the right; a left-aligned `16mm × 16mm` logo adds `0 mm` vertical height.
   - `OfficialRoutinePackage` (`src/app/globals.css` `.official-sheet-head`) uses a 3-column grid (`62mm 1fr 62mm`); placing a compact `12mm × 12mm` emblem inline with `.official-institution` adds `0 mm` vertical height.
2. **Immutability & image storage seams:**
   - `src/lib/serialize.ts`, `src/lib/term-publication.ts`, `src/lib/public-routine.ts`, and `src/lib/publication-fingerprint.ts` enforce `schemaVersion: 6` strict projection and SHA-256 `contentFingerprint` hashing over `...content`. Adding an optional validated `institutionHeader` keeps `v3`–`v6` backward compatibility while freezing branding immutably for new publications.
   - `src/lib/certificates.ts` provides pure DB-free `sniffCertImageType` & `parseImageDimensions` (PNG/JPEG magic bytes + IHDR/SOF dimension parsing); `src/db/schema.ts` defines a cross-adapter `bytea` custom type used by `leave_attachments` and `certificate_files`.
   - `src/components/certificates/certificate-canvas.tsx` and `src/lib/certificate-canvas-renderer.ts` both load overlays from `/certificates/files/${overlay.fileId}`; copying the active institution logo into `certificate_files` (`kind = "signature"`, SHA-256 deduplicated) integrates cleanly with zero changes to `CertificateLayout` (`schemaVersion: 1`) or already-issued certificates.
3. **Cross-cutting safety contracts:**
   - `scripts/safety/auth-matrix.check.ts` statically verifies 100% classification of all `"use server"` actions (expanded from 150 to **158**, including **138** guarded mutations) and all `route.ts` handlers (expanded from 20 to **21**).
   - `scripts/safety/time-zone.check.ts` (`BUG-29`) verifies every post-0007 `timestamptz`/`date` column in `ADDED_AFTER_BUG29` (7 new `SET-01C` columns registered).
   - `src/db/reset-access.ts` (`BUG-26`) preserves `institution_profile`, `institution_logo_assets`, and `institutional_decisions` across development resets without `TRUNCATE ... CASCADE` while keeping `ACCESS_ENTITIES` unchanged.

## Planning verification (T-01)

| Check | Result | Notes |
|---|---|---|
| Relative Markdown links & GFM anchors (`docs/specs/SET-01C/*`) | **Passed** | All relative links and GFM heading anchors across `spec.md`, `plan.md`, and `verification.md` resolve to existing files and headings. |
| Whitespace & diff cleanliness (`git diff --check docs/specs/SET-01C`) | **Passed** | `exit 0` with zero trailing-whitespace or conflict-marker warnings. |
| Static sketches (`mockups/index.html`) in headless Edge (`1440`/`390`/`320` px & A4 print) | **Passed** | `0 px` horizontal overflow across all 9 rendered views. Visual inspection caught and fixed a narrow-card overlap in the `TCH-02` preview and raw backticks in two subtitles; re-rendered cleanly. |

## Implementation & delivery verification (T-06, 18 December 2026)

All database checks ran exclusively against disposable owned PGlite directories and disposable local PostgreSQL 17.11 clusters (`SAFE01_PG_BIN=F:\AI\tools\pgsql-17.11\pgsql\bin`). Institutional `.data/` was never opened, reset, or migrated.

| Check | Result | Details |
|---|---|---|
| `node node_modules/typescript/bin/tsc --noEmit` | **Passed** | `0` TypeScript errors after final T-06 fixes. |
| `npm run lint` | **Passed** | `eslint .` exited `0` with `0` errors and `0` warnings. |
| `npm run test:domain` (all **43** scripts) | **Passed** | Includes new `verify-institution-profile.ts` and `verify-decision-register.ts`, updated `verify-db-free.ts`, `verify-auth-policy.ts`, `verify-account-rules.ts`, `verify-certificates.ts`, `verify-routine-projection.ts`, and `verify-term-workspace.ts`. |
| `npm run build` (default Next.js 16.3.4 Turbopack) | **Passed** | Full production build exited `0`, compiling `/settings`, `/api/institution/logo/[assetId]`, and all portal/public/print routes. |
| Affected safety groups (**24 / 94** groups across PGlite & PostgreSQL 17.11) | **Passed** | Passed on both adapters: `SET-01C`, `SET-01A`, `SET-01B`, `AUTH-01A` (158 Server Actions / 138 guarded mutations / 21 routes), `AUTH-02`, `GOV-01A`, `CERT-01A`, `CERT-01B`, `BUG-26`, `BUG-29`; plus `T-01`, `T-03`, `T-04`, `T-06` (including encrypted PG backup/restore). |
| Compiled Edge review (`npx tsx scripts/review-set-01c.ts --check`) | **Passed** | Real compiled Next.js 16.3.4 production server against disposable PostgreSQL 17.11: 4-tab `/settings`, PNG logo upload & `naturalWidth > 0` in sidebar/preview/anonymous `/login`/`CERT-01` import/official sheets, profile edit & history, `DEC-01` Decided & Gate D-04 banner, live PostgreSQL Data & import status, `TCH-02` 1-page A4 portrait PDF & 4-page Official A4 landscape PDF, role boundaries (`system_administrator`, `academic_administrator`, `read_only_viewer`), `0 px` horizontal overflow at `1440`/`390`/`320 px`, and `0` WCAG 2.1 A/AA `axe-core` violations across all views. All 12 captured PNGs & both A4 PDFs visually inspected. |
| Institutional `.data/` invariance | **Passed** | Read-only census before T-03 and after T-06: **`4,653` files, `187,236,732` bytes** (exact match; never opened or modified). |

### Defects caught & fixed during T-06 verification

1. **`BUG-26` / `SET-01A` `db:reset` FK refusal on `TRUNCATE TABLE academic_terms`:** PostgreSQL refuses `TRUNCATE TABLE academic_terms` without `CASCADE` whenever `institutional_decisions` holds an FK referencing `academic_terms`, even after nulling `effective_term_id`. Fixed `src/db/reset-access.ts` to remove `academic_terms` from `ACADEMIC_TABLES` and clear it via `DELETE` + `setval('academic_terms_id_seq', 1, false)` (mirroring `teachers`/`portal_users`), preserving `institution_profile`, `institution_logo_assets`, and `institutional_decisions` without `CASCADE`. Re-verified with `SET-01A` and `BUG-26` on both adapters.
2. **`GOV-01A` repeat-migration sequence drift (`institutional_decisions_id_seq`):** Re-running `INSERT ... VALUES (...) ON CONFLICT ("code") DO NOTHING` in `0037_institution-profile-and-decisions.sql` incremented `institutional_decisions_id_seq` from `21` to `42` before conflict detection. Rewrote the seed to `SELECT ... FROM (VALUES ...) WHERE NOT EXISTS (SELECT 1 FROM institutional_decisions ...) ON CONFLICT ("code") DO NOTHING` so repeated migration runs leave all rows and sequences strictly unchanged. Re-verified with `SET-01C` and `GOV-01A` on both adapters.
3. **`AUTH-01A` matrix digest runtime under PostgreSQL 17.11:** Adding 3 tables and 8 Server Actions pushed `auth-matrix-scenarios.ts` over the 120 s child timeout due to ~1,400 separate 71-table digest loops. Consolidated `dbDigest()` into a single `UNION ALL` query and checked the full-database digest once after all 5 denied sessions per action (preserving 100% action/table zero-write coverage). Re-verified `AUTH-01A` on both adapters.

### Disclosed verification boundaries

- **Untouched older safety groups (70 of 94):** Older unaffected module groups (e.g., `ROM-01*`, `BAT-01*`, `CRS-01*`, `CAL-01*`, `ATT-*`, `RUT-05*`, `LEAVE-01*`, `TASK-01*`, `OD-01*`, `RB-02*`, `PERF-01`, `TCH-01`, `BUG-24/25/27/28/48`, `T-02`) were not re-run in this bounded delivery, consistent with `AGENTS.md` / `docs/WORKFLOW.md`.
- **Pre-existing unrelated `GOV-01B` test fixture (untouched):** `scripts/safety/children/extra-load-gov-scenarios.ts` (lines 228/236/244) hardcodes `paidDate: "2026-12-15"`, which is date-sensitive after 15 December 2026. Left untouched per scope boundary.
- **Pre-existing unrelated unstaged working-tree files (untouched):** `next-env.d.ts`, `output/perf-01/verified-pglite.json`, and `output/perf-01/verified-postgresql.json` remain untouched and unstaged.
- **Institutional storage migration:** Migration `0037` has NOT been applied to institutional `.data/` (remains a separate backed-up owner-approved operation alongside `0022`–`0036`).

## Acceptance evidence

| Criterion | Result | Method and evidence |
|---|---|---|
| **AC-01** | **Passed** | `verify-auth-policy.ts`, `verify-account-rules.ts`, `SET-01C` (PGlite + PG), `AUTH-01A` (PGlite + PG), and `review-set-01c.ts --check`: global-only (`departmentId == null`) `manage_institution_profile` granted solely to `system_administrator`; anonymous, department-scoped admin, `academic_administrator`, `routine_coordinator`, and `read_only_viewer` denied with `0` DB writes; `academic_administrator` can manage Decision Register while seeing read-only Institution Profile. |
| **AC-02** | **Passed** | `SET-01C` (PGlite + PG), `GOV-01A` (PGlite + PG), `BUG-26` (PGlite + PG), `BUG-29` (PGlite + PG): populated `0036 → 0037` upgrade seeds singleton `institution_profile` (`acronym_confirmed = false`) and exact 21 `open` baseline decisions (`12` blocking, `9` operational), direct SQL reapplication leaves rows and sequences strictly unchanged, all CHECK/UNIQUE constraints reject bad rows, `BUG-29` validates all 7 `timestamptz` columns, and `BUG-26` `db:reset` preserves profile/logos/decisions without `CASCADE`. |
| **AC-03** | **Passed** | `verify-institution-profile.ts` & `SET-01C` (PGlite + PG): trimmed field validation, no-op silence, optimistic `revision` stale refusal, atomic audit-fault rollback, and real PostgreSQL two-connection concurrent profile update race (1 wins, 1 stale). |
| **AC-04** | **Passed** | `verify-institution-profile.ts`, `SET-01C` (PGlite + PG), `review-set-01c.ts --check`: PNG/JPEG magic-byte + dimension bounds (`500 KB`, `16..2000 px`), SVG blocked, `GET /api/institution/logo/[assetId]` serves active and published-snapshot logos with `X-Content-Type-Options: nosniff`, `Content-Security-Policy: default-src 'none'; sandbox`, immutable cache (`HEAD` returns `405`), retired unreferenced logos return `404` unauthenticated (`200` authenticated), and archived published logos stay reachable. |
| **AC-05** | **Passed** | `review-set-01c.ts --check` + visual inspection of `05-tch-02-with-logo.pdf` (exact `Page 1 of 1` A4 portrait), `06-official-draft-with-logo.pdf` (exact `Page 1–4 of 4` A4 landscape), `01-profile-1440.png` (sidebar & live preview), and `10-login-with-logo-1440.png` (anonymous `/login`): zero added vertical height, zero overlap, all operational print headers wired to `InstitutionHeader`. |
| **AC-06** | **Passed** | `SET-01C` (PGlite + PG) & `GOV-01A` (PGlite + PG): new `schemaVersion: 6` publications freeze `institutionHeader` (including `logoAssetId`), branding changes invalidate open `GOV-01A` `contentFingerprint`, published `v1` stays permanently frozen on Brand A + Logo A after Brand B + Logo removal, and legacy `v3`–`v6` snapshots without `institutionHeader` fall back cleanly to `DEFAULT_INSTITUTION_HEADER`. |
| **AC-07** | **Passed** | `verify-certificates.ts`, `SET-01C` (PGlite + PG), `CERT-01A`/`CERT-01B` (PGlite + PG), `review-set-01c.ts --check` + visual inspection of `07-cert-logo-import-1440.png`: `institution_name` and `department_name` standard fields prefill in single & bulk certificate issuance; one-click **"Import current institution logo"** copies active logo into `certificate_files` with SHA-256 deduplication and renders with `naturalWidth > 0`. |
| **AC-08** | **Passed** | `SET-01C` (PGlite + PG) & `review-set-01c.ts --check` + visual inspection of `01`–`04`, `08`, `09` PNGs: four URL-persisted tabs (`profile`, `policy`, `decisions`, `status`), Gate D-04 reconciliation notice on `decisions`, live database adapter/term/directory/decision counts on `status` with hardcoded September synthetic note removed, graceful render with no active academic term, `0 px` overflow at `1440`/`390`/`320 px`, and `0` WCAG 2.1 A/AA axe violations. |
| **AC-09** | **Passed** | `verify-decision-register.ts` & `SET-01C` (PGlite + PG): `open` / `in_review` / `decided` / `deferred` transitions, `decided` completeness (`ownerName`, `evidence`, `decisionText`), mandatory reason when reopening `decided` or archiving, custom decision creation, archived-edit refusal + reactivation, audit-fault rollback, and real PostgreSQL two-connection concurrent decision update race (1 wins, 1 stale). |
| **AC-10** | **Passed** | `tsc --noEmit`, `npm run lint`, all 43 `npm run test:domain` scripts, default Next.js 16.3.4 Turbopack `npm run build`, 24 affected safety groups (both PGlite & PostgreSQL 17.11), compiled Edge/PDF/axe review, visual inspection of all captures, and institutional `.data/` invariance (`4,653` files, `187,236,732` bytes). |

## Owner inspection guide (safe disposable PostgreSQL)

Run the self-contained review server against a disposable PostgreSQL 17.11 database (institutional `.data/` is never opened):

```powershell
$env:SAFE01_PG_BIN = "F:\AI\tools\pgsql-17.11\pgsql\bin"
npx tsx scripts/review-set-01c.ts --serve
```

1. Open the Role Switcher Hub at **http://localhost:3279** (app runs at **http://localhost:3278/settings**).
2. Click **Sign in as System Administrator (Global) → /settings**:
   - On **Institution profile**, upload a PNG/JPEG emblem (up to 500 KB), confirm the sidebar crest and live A4 header preview update immediately, edit the campus line or toggle **Official acronym confirmed**, save, and expand **Profile change history**.
   - Switch to **Academic policies & terms** and confirm the 4 quick-jump cards and `SET-01B` policy panel remain intact.
   - Switch to **Decision register**, confirm the Gate D-04 reconciliation notice and 21 open baseline items (`12` blocking, `9` operational), edit `DEC-01` to **Decided** (requires owner + evidence + decision text), test filters, and add/archive a custom decision.
   - Switch to **Data & import status** and verify live PostgreSQL adapter badge, active term, directory counts, and decision counts (no hardcoded September seed notice).
   - Visit **/routine/official** and **/teachers/1/routine?source=draft** to inspect the zero-height-delta logo header and A4 print preview, and **/certificates/signatures** to test **Import current institution logo**.
3. Return to **http://localhost:3279** and test **Academic Administrator** (read-only Institution Profile, editable Decision Register) and **Read-only Viewer** (all tabs read-only), plus anonymous **http://localhost:3278/login** (displays uploaded logo).
4. Press `Ctrl+C` in the terminal to stop and automatically remove the disposable PostgreSQL cluster.

## Delivery and acceptance

- **Branch / base:** `codex/set-01c` from `main` (`4e664da`), retained after merge.
- **Owner approval (D-1–D-7):** Approved as recommended (`"Approve as recommended"`, 18 December 2026, Asia/Dhaka), authorizing T-02–T-06.
- **Owner acceptance:** Accepted (`"accept and sync with github"`, 18 December 2026, Asia/Dhaka), covering delivery `8c772d8` and authorizing T-07 local merge (`--no-ff`) into `main` plus GitHub synchronization (`origin/main` push and `#14`/`#16` updates).
- **Local merge (T-07):** Merging `codex/set-01c` into `main` (`--no-ff`, branch retained) and fast-forward pushing `main` to `origin/main`.
- **GitHub issue `#14` status:** Remains **open** (for institutional Gate D-04 specification reconciliation and remaining D-06 policy authority answers).
- **Institutional `.data/` storage:** Untouched (`4,653` files, `187,236,732` bytes); migration `0022`–`0037` remains a separate backed-up owner-approved operation.
