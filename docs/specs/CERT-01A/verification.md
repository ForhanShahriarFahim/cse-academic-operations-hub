# CERT-01A — Inspection and verification record

[Specification](spec.md) · [Plan](plan.md)

## Inspection, 10 December 2026 (Asia/Dhaka)

- **Git.** Branch `codex/cert-01a` was created from local `main` `4fd6747`. Pre-existing unrelated working-tree modifications (`next-env.d.ts`, `output/perf-01/verified-pglite.json`, `output/perf-01/verified-postgresql.json`) were inspected and left untouched.
- **GitHub.** Issue #42 was read with `gh issue view 42 --json number,title,state,body,comments`: open, no comments, last updated 30 September 2026. Read-only; no remote writes.
- **Code read:**
  - `src/db/schema.ts`, `drizzle/meta/_journal.json`, `drizzle/0025_routine-publication-requests.sql`, `drizzle/0026_class-changes.sql`, `drizzle/0029_leave-attachments.sql`, `drizzle/0030_tasks-and-duties.sql`: last migration is `0030_tasks-and-duties`; no certificate tables exist; verified `bytea` customType (`leave_attachments`), trigger immutability style (`0025`, `0026`) and `CHECK` conventions (no `BETWEEN` for dump/restore parity);
  - `src/lib/auth/policy.ts`, `src/lib/auth/index.ts`, `src/lib/auth/action-guard.ts`, `src/lib/auth/audit.ts`: roles, department-scoped `hasCapability`, `auditedChange`, and `manage_students` unscoped restriction; no certificate capability exists;
  - `src/lib/student-directory.ts`, `src/lib/student-workbook.ts`, `src/lib/attendance.ts`, `src/lib/roster-output.ts`, `src/lib/csv-safe.ts`: POST-based private student search, strict phone exclusion, safe CSV formula escaping with UTF-8 BOM (`\uFEFF`), and existing `fflate`/`yauzl`/`saxes` utilities for later CERT-01B bulk work;
  - `src/lib/leave-files.ts` and `src/app/(portal)/leave/[id]/attachments/[attachmentId]/route.ts`: magic-byte sniffing, filename cleaning and authenticated binary serving (`nosniff`, `private, no-store`, `Content-Security-Policy: default-src 'none'; sandbox`);
  - `src/app/(portal)/leave/[id]/print/page.tsx`, `src/app/(portal)/leave/leave-print.module.css`, `src/app/layout.tsx`, `src/app/globals.css`, `next.config.ts`: exact `@page` print CSS patterns, Google Fonts `<link>` loading (no Bangla font loaded yet), `experimental.serverActions.bodySizeLimit: "3mb"`, and `Cache-Control: private, no-store, max-age=0` print headers;
  - `src/lib/constants.ts`, `src/components/nav.tsx`, `src/lib/time.ts`, `src/db/reset-access.ts`, `scripts/safety/time-zone.check.ts`, `scripts/verify-db-free.ts`, `scripts/verify-account-rules.ts`, `package.json`: provisional `"PUST"` warning (must not be hardcoded), navigation grouping, BUG-26 reset table list, BUG-29 post-0007 timestamp allowlist, DB-free import guard, and installed packages (no server PDF library).
- **Documents read:** issue #42, `docs/PROJECT_BRIEF.md`, `docs/WORKFLOW.md`, `docs/plans/LOCAL_DELIVERY_2026-10-26.md` (row 26), `docs/plans/owner-brainstorm-2026-09-30.md`, `docs/PRODUCT_REQUIREMENTS.md`, `docs/decisions/INSTITUTIONAL_DECISIONS.md`, `docs/specs/STU-01A/spec.md`, `docs/specs/LEAVE-01B/spec.md`, `docs/specs/TASK-01B/spec.md`, `docs/specs/TASK-01B/plan.md`, `docs/specs/TASK-01B/verification.md`, and `node_modules/next/dist/docs/01-app/03-api-reference/05-config/01-next-config-js/serverActions.md`. Verified `docs/source/` contains no certificate artwork or logo and no `public/` directory exists.
- **Not done.** The app was not run. No code or migration was written. No database was opened, migrated or reset. No institutional data was read.

## Verification

Pending owner approval of D-1–D-8 and implementation (T-02–T-08).
