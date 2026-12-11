# CERT-01B — Inspection and verification record

[Specification](spec.md) · [Plan](plan.md)

## Inspection, 11 December 2026 (Asia/Dhaka)

- **Git.** Branch `codex/cert-01b` was created from local `main` `4fcc1e3` (merged CERT-01A). Pre-existing unrelated working-tree modifications (`next-env.d.ts`, `output/perf-01/verified-pglite.json`, `output/perf-01/verified-postgresql.json`) were inspected and left untouched.
- **GitHub.** Issue #42 was read read-only with `gh issue view 42 --json number,title,state,body,comments`: open, carrying the original 30 September 2026 scope and the 11 December 2026 CERT-01A partial-delivery comment. No remote writes were made.
- **Code and documents read:** `docs/PROJECT_BRIEF.md`, `docs/WORKFLOW.md`, `docs/plans/LOCAL_DELIVERY_2026-10-26.md`, `docs/ROADMAP.md`, `docs/plans/owner-brainstorm-2026-09-30.md`, `docs/specs/CERT-01A/{spec.md,plan.md,verification.md,mockups/index.html}`, `docs/specs/STU-01B/spec.md`, `drizzle/0031_certificates.sql`, `src/db/schema.ts`, `src/db/reset-access.ts`, `src/lib/auth/policy.ts`, `src/lib/certificates.ts`, `src/lib/certificate-store.ts`, `src/lib/certificate-actions.ts`, `src/lib/student-workbook.ts`, `src/lib/student-roster-actions.ts`, `src/lib/student-store.ts`, `src/lib/attendance.ts`, `src/lib/current-roster.ts`, `src/lib/csv-safe.ts`, `src/lib/batch-records.ts`, `src/components/certificates/{cert-tabs,certificate-canvas,certificate-print.module.css,issue-form,register-browser,certificate-detail-panel}.tsx`, `src/app/(portal)/certificates/{page.tsx,register/page.tsx,register/export/route.ts,files/[fileId]/route.ts,issued/[id]/print/page.tsx}`, `src/app/(portal)/students/import-sample/route.ts`, `src/app/layout.tsx`, `next.config.ts`, `scripts/safety/time-zone.check.ts`, `scripts/safety/certificates.check.ts`, `scripts/review-certificates.ts`, `scripts/verify-db-free.ts`, `package.json`, and `node_modules/next/dist/docs/01-app/01-getting-started/15-route-handlers.md`.
- **Key baseline findings recorded for implementation:**
  - `issued_certificates_guard()` in `drizzle/0031_certificates.sql` checks every column on `issued → voided`; adding `bulk_run_id` in `0032` must extend `issued_certificates_guard()` so `bulk_run_id` is also immutable.
  - `scripts/safety/certificates.check.ts` drops 0031 tables in `DEMIGRATE` to verify `0030 → 0031`; adding `0032` must include `drop table if exists certificate_bulk_runs; drop function if exists certificate_bulk_runs_guard();` in `DEMIGRATE` so CERT-01A's migration check stays green.
  - `src/lib/auth/policy.ts` enforces `manage_students` as unscoped only (`assignment.departmentId == null`), so `department_approver` and scoped `academic_administrator` hold `manage_certificates` without `manage_students`; portal batch/course loading must enforce both capabilities while CSV/`.xlsx` runs remain open to all `manage_certificates` holders without touching `students`.
  - `package.json` already ships `yauzl`, `saxes` and `fflate`; no new npm dependency is required for hardened `.xlsx` reading/writing or individual-PDF ZIP bundling.

## Documentation verification, 11 December 2026 (Asia/Dhaka)

- Checked relative links across `docs/specs/CERT-01B/{spec.md,plan.md,verification.md,mockups/index.html}`, `docs/PROJECT_BRIEF.md` and `docs/plans/LOCAL_DELIVERY_2026-10-26.md`, template structure, whitespace and diff. No code, migration or database command was run.
- Implementation verification is pending owner approval of D-1–D-7.
