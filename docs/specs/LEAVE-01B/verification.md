# LEAVE-01B — Inspection and verification record

[Specification](spec.md) · [Plan](plan.md)

## Inspection, 2 December 2026 (Asia/Dhaka)

- **Git.** Branch `codex/leave-01b` was created from local `main` `5ceb845`. The pre-existing modifications to `output/perf-01/verified-pglite.json` and `verified-postgresql.json` are unrelated and left untouched.
- **GitHub.** Issue #40 was read with `gh issue view 40`: open, no comments. Read-only; no remote writes.
- **Code read:**
  - `src/lib/student-roster-actions.ts`: the only upload, parsed in memory with a 256 KiB limit and not stored;
  - `src/db/schema.ts`: no table stores file bytes; `teachers.designation` exists; `leave_requests` from `0028`;
  - `next.config.ts`: no `serverActions.bodySizeLimit`; the roll-call print is served `private, no-store`;
  - `src/app/(portal)/terms/[id]/calendar/print/page.tsx` and the other `print` routes: the A4 pattern;
  - `src/app/(portal)/leave/[id]/page.tsx`, `leave/away/page.tsx`, `src/lib/leave.ts`, `leave-data.ts` and `leave-store.ts`: audiences, `awayOn`, `awayCell` and the advisory lock;
  - `src/app/(portal)/teachers/[id]/page.tsx` and `my-routine/page.tsx`: the weekly schedule and the LEAVE-01A leave line; no dated week;
  - `src/lib/time.ts`: the week starts on Saturday.
- **Framework docs.** `node_modules/next/dist/docs/01-app/02-guides/server-actions.md` (1 MB default body limit and the origin check) and `03-api-reference/05-config/01-next-config-js/serverActions.md` (`bodySizeLimit`).
- **Operations.** `docs/operations/DATABASE_RECOVERY.md`: backups cover the database only (PGlite cold copy, `pg_dump`).
- **Not done.** The app was not run. No database was opened, migrated or reset. No institutional data was read.
