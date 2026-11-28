# RUT-05B — verification

Branch `codex/rut-05b` from local `main` at `8649b25`. This record holds the inspection evidence. The implementation checks will be added after approval. No institutional database was opened, and no application, schema or test file changed.

## Inspection, 28 November 2026 (Asia/Dhaka)

| What was read | Finding |
| --- | --- |
| Issue #39 (GitHub, read 28 November) | Open. Its scope asks for "who is free", rooms free on a date, and extra-load records from make-ups and substitutes "where policy allows". The RUT-05A progress comment is present. |
| `src/lib/class-changes.ts` | `scheduleOn`, `teacherClashes`, `checkMakeup` and `checkSubstitute` check one chosen teacher or room. They cover verified external teaching, maintenance, verified physical commitments and room fit (`roomFit`). Search can reuse them. |
| `src/components/class-changes/class-changes-view.tsx` | The substitute menu lists all active teachers. The room menu lists all active rooms. Clashes appear only after a choice, through `checkClassChangeAction`. |
| `src/lib/room-occupancy.ts` | `roomGapResults` searches the free gaps of one room, and the date view already uses `scheduleOn`. There is no search across all rooms. |
| `src/lib/time-grid.ts` | Periods and blocking breaks per stream or batch and weekday are available to the server and the browser. |
| `src/lib/academic-actions.ts:74`, `src/db/schema.ts:664` | Extra load: the teacher records for themselves (`submit_extra_load`). The course must be assigned to them, and the threshold in force on the date applies. `extra_load_classes` has no link to class changes. Records are hard-deleted (`extra_load.delete`). |
| `src/lib/auth/policy.ts` | Routine coordinators hold `manage_routine` but not `submit_extra_load`. Teachers hold `take_attendance` and `submit_extra_load`. |
| GOV-01A specification | Claim review and payment status are GOV-01B, which has not started. |

## Documentation checks

- The new links in `spec.md`, `plan.md` and the brief resolve to existing files.
- Whitespace was checked with `git diff --check`.
- No database preparation command was run.
