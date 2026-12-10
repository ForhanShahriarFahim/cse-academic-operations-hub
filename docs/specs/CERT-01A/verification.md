# CERT-01A — Inspection and verification record

[Specification](spec.md) · [Plan](plan.md)

## Inspection, 10 December 2026 (Asia/Dhaka)

- **Git.** Branch `codex/cert-01a` was created from local `main` `4fd6747`. Pre-existing unrelated working-tree modifications (`next-env.d.ts`, `output/perf-01/verified-pglite.json`, `output/perf-01/verified-postgresql.json`) were inspected and left untouched.
- **GitHub.** Issue #42 was read with `gh issue view 42 --json number,title,state,body,comments`: open, no comments, last updated 30 September 2026. Read-only; no remote writes.
- **Code and documents read:** issue #42, `docs/PROJECT_BRIEF.md`, `docs/WORKFLOW.md`, `docs/plans/LOCAL_DELIVERY_2026-10-26.md`, `docs/PRODUCT_REQUIREMENTS.md`, `docs/decisions/INSTITUTIONAL_DECISIONS.md`, `docs/specs/STU-01A/spec.md`, `docs/specs/LEAVE-01B/spec.md`, `docs/specs/TASK-01B/*`, `src/db/schema.ts`, `src/db/reset-access.ts`, `src/lib/auth/*`, `src/lib/leave-files.ts`, `src/lib/student-directory.ts`, `src/lib/csv-safe.ts`, `src/lib/constants.ts`, `src/components/nav.tsx`, `src/app/layout.tsx`, `next.config.ts`, `drizzle/0025`, `0026`, `0029`, `0030`, `scripts/safety/time-zone.check.ts`, `scripts/verify-db-free.ts`, `package.json`, and `node_modules/next/dist/docs/01-app/03-api-reference/05-config/01-next-config-js/serverActions.md`.

## Verification, 10 December 2026 (Asia/Dhaka)

All checks ran on owned disposable databases under `.tmp/`. The institutional database was never opened, backed up, migrated or reset. Migration `0031_certificates` was applied only to disposable PGlite and PostgreSQL 17.11 copies.

| Check | Result |
| --- | --- |
| `npx tsc --noEmit` | Passed (0 errors). |
| `npm run lint` | Passed (0 errors, 0 warnings across all source and test files). |
| `npm run test:domain` (32 scripts, including `scripts/verify-certificates.ts` and `certificates` in `scripts/verify-db-free.ts`) | Passed. |
| `npm run build` (default Next.js 16.3.4 Turbopack configuration, after clearing stale `.next`) | Passed (all 11 `/certificates/*` routes compiled). |
| `CERT-01A certificates` safety group on both PGlite and PostgreSQL 17.11 (`scripts/safety/certificates.check.ts`) | Passed on both adapters (migration `0030 → 0031`, triggers, constraints, permission matrix, binary serving, student phone exclusion, audit rollback, 4-way concurrent serials, locked v1 reprint, void/reissue, UTF-8 BOM CSV, cold/encrypted backup-restore SHA-256 parity). |
| Affected safety regression groups (14 groups, both PGlite and PostgreSQL 17.11): `SAFE-01 isolation`, `BUG-26 reset`, `BUG-29 time-zone`, `LEAVE-01B attachments`, `AUTH-02 auth`, `TASK-01B tasks and duties`, `CERT-01A certificates`, `CRS-01A catalog (PostgreSQL)` | Passed (14/14, exit 0). |
| Full `npm run test:safety` (80 groups) | **Partial / disclosed:** passed `GOV-01A`, `PERF-01`, `CAL-01`, `CRS-01C`, `CRS-01D`, `CRS-01B` (both adapters) and `CRS-01A (PGlite)`, then stopped at `CRS-01A catalog (PostgreSQL)` (`course-scenarios.ts:39`) due to a pre-existing 1 ms PostgreSQL `now()` clock-skew flake (same mechanism as BUG-59). Re-running `CRS-01A catalog (PostgreSQL)` in the 14-group regression pass passed cleanly; the remaining untouched older groups (such as `ROM-01*`, `BAT-01*`, `OD-01*`, `ATT-*`) were not rerun in a single unbroken 80-group pass. |
| Compiled Edge + A4 print + axe review (`npx tsx scripts/review-certificates.ts --check`, port 3260/3261) | Passed (zero horizontal overflow at 1440, 390 and 320 px; zero WCAG 2.1 AA axe violations across all screens and 5 roles; visually inspected designer, Bangla detail, 320 px mobile designer, 1-page A4 landscape issued PDF and 1-page A4 landscape VOID PDF). |

### Acceptance criteria mapping

- **AC-01 (Capability, department scope & student privacy):** Verified in `certificates-scenarios.ts` (both adapters) and `review-certificates.ts` across `system_administrator`, `department_approver` (CSE and EEE), `routine_coordinator`, `teacher` and `read_only_viewer`. Private student phone (`01700009999`) is never returned or rendered; approver cannot search students or forge `studentId`.
- **AC-02 (PNG/JPEG sniffing, dimensions & protected serving):** Verified in `verify-certificates.ts` and `certificates-scenarios.ts` (disguised SVG, PDF, empty, > 5 MB, > 500 KB signature, > 6000 px refused with zero writes; `/certificates/files/[fileId]` serves checked MIME, `nosniff`, `private, no-store`, `sandbox` CSP and 404 to outsiders).
- **AC-03 (Draft → Active → Superseded & immutability triggers):** Verified in `certificates.check.ts` and `certificates-scenarios.ts` on both adapters (DB triggers block editing/deleting active/superseded versions and mutating file bytes; cloning shares `background_file_id`; archiving blocks issuing; draft-only template deletes cleanly, activated template refuses delete).
- **AC-04 (Field designer, Bangla fonts & stale saves):** Verified in `verify-certificates.ts`, `certificates-scenarios.ts` (stale save refused) and compiled Edge captures at 1440, 390 and 320 px (English/Bangla sample toggle, Bangla conjunct rendering, custom field, signature overlay, numeric/keyboard/pointer controls).
- **AC-05 (Atomic serials, stale version & audit rollback):** Verified in `certificates-scenarios.ts` on both adapters (stale `expectedVersionId` refused without consuming a serial; injected audit fault rolls back both `issued_certificates` and `certificate_serial_counters`; 4 concurrent issues yield unique sequential serials `0003–0006`).
- **AC-06 (Exact A4 print & locked v1 reprint after v2 + signature retirement):** Verified in `certificates-scenarios.ts` and visually inspected in `.tmp/cert-01a/browser/07-issued-a4-landscape.pdf` (1-page edge-to-edge A4 landscape, pine/gold border, signature stroke, serial and date).
- **AC-07 (Voiding & Reissue as new):** Verified in `certificates.check.ts` (DB trigger refuses edit/delete of issued rows), `certificates-scenarios.ts` (void blocks reprints; Reissue as new links `replaces_certificate_id` with serial `0007`), and visually inspected in `.tmp/cert-01a/browser/08-voided-a4-landscape.pdf` (1-page A4 landscape with diagonal `VOID` watermark).
- **AC-08 (Register search & UTF-8 BOM CSV):** Verified in `certificates-scenarios.ts` (POST search & POST export, raw wire bytes start with `0xEF 0xBB 0xBF`, formula cell prefixed with `'`, Bangla recipient preserved, cross-site `Origin` returns `403`, `GET` returns `405`, audit carries filter counts and no raw PII).
- **AC-09 (Migration `0031`, backup/restore, BUG-26/BUG-29 & isolation):** Verified on both PGlite and PostgreSQL 17.11 (populated `0030 → 0031` leaves all other tables identical; cold PGlite and encrypted PostgreSQL backup/restore match full fingerprints and SHA-256 binary checksums; BUG-26 reset and BUG-29 time-zone checks pass on both adapters).
- **AC-10 (Desktop/mobile/axe & clean checks):** Verified by `tsc`, `eslint`, `test:domain`, default `npm run build` and compiled Edge/axe review (30+ PNG captures + 2 PDFs in `.tmp/cert-01a/browser/`, synthetic and gitignored).

### Clarification recorded during implementation

- **Template deletion rule (`spec.md`):** Clarified that **Delete** applies to draft-only templates (never activated, zero issued certificates), matching the `certificate_template_versions_guard` immutability trigger and `PRODUCT_REQUIREMENTS.md` §17; once any version is activated and frozen, use **Archive**.

### Limits disclosed honestly

- The unbroken 80-group `npm run test:safety` run stopped at a pre-existing 1 ms clock-skew flake in `CRS-01A catalog (PostgreSQL)` (`course-scenarios.ts:39`). `CRS-01A catalog (PostgreSQL)` and all 13 other affected/neighboring safety groups passed cleanly in the subsequent 14-group run on both adapters.
- `next build` rewrites `next-env.d.ts`; that pre-existing unstaged file and `output/perf-01/verified-*.json` remain uncommitted.
- Server-side PDF/ZIP bulk output and online QR verification are out of scope for CERT-01A (deferred per D-1 and D-8).

## Cross-check index (for Claude Opus review)

Every implemented task on `codex/cert-01a` (base `main` at `4fd6747`) has its own atomic commit so Claude Opus can audit by layer quickly:

| Task | Commit | Summary & files to inspect |
| --- | --- | --- |
| **T-01** | `52b0809` | Specification (`D-1–D-8`, `AC-01–AC-10`), plan, inspection record and static sketches: `docs/specs/CERT-01A/{spec.md,plan.md,verification.md,mockups/index.html}`, `docs/PROJECT_BRIEF.md`, `docs/plans/LOCAL_DELIVERY_2026-10-26.md`. |
| **T-02** | `615c199` | Owner approval of D-1–D-8 recorded before code. |
| **T-03** | `c471b71` | Additive migration `drizzle/0031_certificates.sql` (+ `drizzle/meta/_journal.json`), 6 tables in `src/db/schema.ts`, `manage_certificates` capability in `src/lib/auth/policy.ts` and `src/lib/auth/access-summary.ts`, `bodySizeLimit: "6mb"` & print `no-store` header in `next.config.ts`, BUG-26 reset list in `src/db/reset-access.ts`, BUG-29 allowlist in `scripts/safety/time-zone.check.ts`. |
| **T-04** | `052696b` | Database-free pure rules in `src/lib/certificates.ts` (PNG/JPEG magic-byte + IHDR/SOF parser, page geometry, Latin+Bangla fonts, English/Bangla date formatting, serials, layout/issue validation, safe CSV) + `scripts/verify-certificates.ts`, `scripts/verify-db-free.ts`, `package.json`. |
| **T-05** | `ff17c88` | Server store/locks/atomic serials (`src/lib/certificate-store.ts`), audited actions & gated student lookup (`src/lib/certificate-actions.ts`), protected binary file route (`src/app/(portal)/certificates/files/[fileId]/route.ts`) and same-origin POST CSV route (`src/app/(portal)/certificates/register/export/route.ts`). |
| **T-06** | `b397d9a` | Shared `<CertificateCanvas>` & `@page`/print CSS (`src/components/certificates/certificate-canvas.tsx`, `certificate-print.module.css`), Bangla fonts (`src/app/layout.tsx`), tabs, Templates library, New template form, Template detail, Signatures manager and Visual Field Designer (`src/app/(portal)/certificates/{page.tsx,signatures/page.tsx,templates/**}`, `src/components/certificates/*`). |
| **T-07** | `b495c50` | Issue form with gated student picker & live preview, POST-search Issue register, Certificate detail (reprint/void/reissue), exact A4/Letter print page (`src/app/(portal)/certificates/{issue,register,issued/[id],issued/[id]/print}/page.tsx`, `src/components/certificates/{issue-form,register-browser,certificate-detail-panel}.tsx`) and Administration nav (`src/components/nav.tsx`). |
| **T-08** | `7c39a24` | Both-adapter safety suite (`scripts/safety/certificates.check.ts`, `scripts/safety/children/certificates-scenarios.ts`, `scripts/verify-safety.ts`), compiled Edge + A4 print + axe review (`scripts/review-certificates.ts`), and 1-line draft-delete clarification in `spec.md`. |

### Quick Opus reproduction commands

```powershell
# Full diff against main
git log --stat main..HEAD

# Static + domain checks
npx tsc --noEmit
npm run lint
npm run test:domain

# Both-adapter CERT-01A safety check (PGlite + PostgreSQL 17.11)
$env:SAFE01_PG_BIN="F:\AI\tools\pgsql-17.11\pgsql\bin"
npx tsx -e 'import { checkCertificates, checkCertificatesPostgres } from "./scripts/safety/certificates.check"; checkCertificates().then(() => checkCertificatesPostgres(process.env.SAFE01_PG_BIN)).then(() => console.log("OK"))'

# Compiled Edge + A4 print + WCAG 2.1 AA axe check (requires npm run build)
npx tsx scripts/review-certificates.ts --check
```

## Owner review

```powershell
npx tsx scripts/review-certificates.ts --serve
```

Then open, one at a time:
- `http://localhost:3261/as/admin?to=/certificates` (unscoped admin: templates, field designer, signatures, student-directory prefill without phone, single issue, A4 print, reprint, void, register CSV)
- `http://localhost:3261/as/approver?to=/certificates/issue` (Head of CSE: manual Bangla/English issuing without student-directory access)
- `http://localhost:3261/as/coordinator?to=/certificates` (routine coordinator: refused, no Certificates menu entry)
- `http://localhost:3261/as/teacher?to=/certificates` (teacher: refused)
- `http://localhost:3261/as/viewer?to=/certificates` (read-only viewer: refused)

Runs on a disposable PostgreSQL database with a preloaded bilingual English/Bangla workshop template and synthetic signature. Stop with Ctrl+C.

## Acceptance, 11 December 2026 (Asia/Dhaka)

- Owner: `"accepted and merge and sync with github."`
- Merged `codex/cert-01a` into `main`, pushed `main` to `origin`, and posted a partial-delivery update on GitHub #42 (keeping #42 open for CERT-01B). Institutional database untouched.
