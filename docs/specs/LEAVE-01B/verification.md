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

## Verification, 2 December 2026 (Asia/Dhaka)

All checks ran on disposable data. The institutional database was not opened, backed up, migrated or reset.

| Check | Result |
| --- | --- |
| `npx tsc --noEmit` | Passed. |
| `npm run lint` | Passed. |
| `npm run test:domain` (includes the LEAVE-01B rules in `scripts/verify-leave.ts` and the DB-free check of `leave-files` and `leave-calendar`) | Passed. |
| `npm run test:safety` with `SAFE01_PG_BIN=F:\AI\tools\pgsql-17.11\pgsql\bin` | Every group passed: 74 groups, exit 0. |
| `npm run build` (default configuration) | Passed. One attempt, run straight after the review, ran out of memory ("Array buffer allocation failed"); the next attempt on its own passed. |
| Compiled Edge review: `npx tsx scripts/review-attendance.ts --leave-01b --check` (port 3230) | Passed (details below). |

**Safety run.**

- The new groups, LEAVE-01B leave attachments (PGlite) and (PostgreSQL 17.11), passed. They cover:
  - migration `0028`→`0029` on a populated database: an empty attachment table and no change to any other table or value, leave requests and publications included; a repeat migration is identical;
  - the attachment permission matrix, the limits (type by content, 2 MB, 3 files, name length), concurrency and stale guards, download headers and print access, through the real actions and route;
  - cold PGlite backup and encrypted PostgreSQL backup with separate restore: identical full fingerprint, stored bytes matching their SHA-256, and no change when migrations are reapplied.
- LEAVE-01A, RUT-05A, CAL-01 and AUTH-02 passed on both adapters. LEAVE-01A's demigration now removes `leave_attachments` first, because of its foreign key to `leave_requests`.
- **Publication fingerprints.** The migration check compares every table, including the publication tables, before and after `0029`. Nothing changed.

### Compiled Edge review (`--leave-01b`, port 3230)

The review reuses the LEAVE-01A fixture, where every class meets today (Wednesday 2 December in this run). It adds one vacancy, `VAC-01B`. Captures, the three PDFs and their print screenshots are in `.tmp/leave-01b/browser` and are not committed.

1. **Apply with a file.** Teacher SYA applies for today and tomorrow with `Medical letter.pdf`. The application page shows "Attachments 1 of 3 · Private" with the file (PDF · 40 B · added by you).
2. **Add, refuse, remove.**
   - A text file named `notes.pdf` is refused: "notes.pdf is not a PDF, JPEG or PNG. Nothing was saved."
   - A PNG is added (2 of 3).
   - Removing it asks "Remove scan.png? The file is deleted from the application. Its name stays in the history." The page returns to 1 of 3, and the history shows "File removed".
3. **Downloads.**
   - The teacher gets the exact bytes with `Content-Type: application/pdf`, `nosniff`, `no-store`, `attachment; filename="Medical letter.pdf"; filename*=UTF-8''Medical%20letter.pdf` and `default-src 'none'; sandbox`.
   - The coordinator sees no Attachments section. The coordinator and the viewer get 404 for the file.
4. **Printed application.**
   - Pending, it prints as "Pending — not decided"; approved, as "Approved" with the decision line and the balance on the printed date. Each is one A4 portrait page, checked from the PDF's page size.
   - The coordinator gets the not-found page with no reason, type or file names. The portal streams its pages, so this not-found page is served with HTTP 200, as elsewhere in the portal.
5. **Month calendar.**
   - Before approval, the viewer's calendar shows nobody; the coordinator's shows "SYA Pending".
   - After approval, the viewer sees SYA on 2 and 3 December with no type or reason. The phone agenda lists "Wed 2 Dec · today SYA, Thu 3 Dec SYA".
   - The print is one A4 landscape page.
   - The notice "No term calendar covers Thu 17 Dec – Thu 31 Dec, so holidays are not shown there" appears where the fixture's calendar ends.
6. **Teacher week.**
   - From My leave, "My week" opens SYA's page at the Week panel (Saturday 28 November to Friday 4 December). It shows "Casual leave" on Wednesday and Thursday, and Wednesday's two classes.
   - The coordinator sees the same week with "On leave" instead of the type.
   - The vacancy's page has no Week panel.
7. **Accessibility and layout.** axe (WCAG 2 A/AA, 2.1 AA) found no violations, and no page overflows sideways at 1440, 390 or 320 px. This covers Apply with files, the attachments section, the print page, the calendar (pending and approved) and the teacher week for the teacher and for the coordinator.

**Fixed during the review:**

- The calendar's dates from the neighbouring months had a contrast of 3.48:1. They are now `#5f6a62` on `#f6f5f0`.
- At 390 px, the calendar's search field overflowed beside the month navigation. On phones it now takes its own full-width row.

**Owner review.** Run the build first (`npm run build`). Then run:

```powershell
$env:SAFE01_PG_BIN = "F:\AI\tools\pgsql-17.11\pgsql\bin"; npx tsx scripts/review-attendance.ts --leave-01b --serve
```

Open `http://localhost:3231/as/<who>?to=<path>`, where `<who>` is `teacher`, `approver`, `coordinator`, `viewer` or `admin`. For example, `http://localhost:3231/as/teacher?to=/leave/apply` or `http://localhost:3231/as/viewer?to=/leave/calendar`. The data is synthetic and is removed when the command stops (Ctrl+C).
