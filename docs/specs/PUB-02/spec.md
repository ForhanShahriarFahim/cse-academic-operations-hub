# PUB-02: the public routine shows no internal check results

Issue: none on GitHub (local ID; found while publishing `Spring 2027 v1`, see [PUB-01](../PUB-01/spec.md))
Status: **Approved 25 December 2026, with D-1 as recommended** (see [approval record](#approval-record)). Built, verified, **accepted by the owner on 25 December 2026** and merged into local `main`
Branch / base: `codex/pub-02` from local `main` at `8f58c2a` (PUB-01 merged)
Updated: 25 December 2026, Asia/Dhaka

This is a small display change, so the specification, plan and verification are kept in this one record.

## Problem and inspected baseline

`Spring 2027 v1` has 184 advisories and 0 blockers. All 184 are `capacity_unverified`: the number of students is not confirmed, so the room size cannot be checked. That is work for the department, not a problem with the class. Signed-out visitors still see it in three places:

| Where | What is shown today | Source |
|---|---|---|
| `/public/routine`, table on screen and in print | An unexplained warning triangle beside the course code; a red card for a blocker | `RoutineMeeting` in [routine-document.tsx](../../../src/components/routine-document.tsx) |
| The same page, footer of every day | "Validation: 0 blockers · 184 advisories." | `RoutineDocument`, same file |
| `/public/routine/export` (CSV) | Columns `validation_status` and `warning_codes` | [routine-csv.ts](../../../src/lib/routine-csv.ts) |

One more place is not visible on the page: the batch chooser receives whole batch records, so the page source also holds each batch's student count and whether that count is confirmed.

Already clean: the phone list on `/public/routine` and the official package `/public/routine/official`.

**No republishing is needed.** `getPublicRoutineData()` reads the stored snapshot on every request, and the page and CSV are drawn from it at that moment (`force-dynamic`). Changing the drawing changes how `v1` looks at once; the stored snapshot, with its 184 advisories, is not touched.

## Outcome and scope

Students see the routine without check results. Staff keep every mark, count and column they have today.

**In scope:** the three places above, the batch chooser data, and checks for them.

**Not in scope:** the checks themselves, the stored snapshot, database or schema, the official package, `/conflicts`, `/publications`, any other public text, and confirming the student counts.

## Behaviour

| Screen or file | Check results |
|---|---|
| `/public/routine`, screen and print | Hidden. Cards keep their normal or shared-class colour |
| `/public/routine/export` | Hidden (D-1) |
| `/routine` (staff), screen, week view and print | Unchanged |
| `/routine/export` (staff CSV) | Unchanged, all 21 columns |
| `/terms/[id]/publications/[versionId]` and its CSV (staff archive) | Unchanged |

The asterisk for an approved exception, the exact-time label, the shared-class label and the other three footer notes stay. The public page looks the same for a signed-in member of staff, because it is the students' page. Permissions do not change.

## Decisions for the owner

- **D-1, public CSV: approved as recommended.** Remove `validation_status` and `warning_codes` from the public CSV, so the file agrees with the page. The other 19 columns keep their names and order. Anyone who reads the public file by column number is unaffected, because these are the last two. *Not chosen:* leave the CSV as it is.

## Acceptance criteria

- **AC-01** Signed-out `/public/routine`, day and week view, both streams, on screen and in print, shows no warning mark, no blocker colour and no "Validation:" line, for a publication that holds both an advisory and a blocker.
- **AC-02** The page source of `/public/routine` holds no issue code, student count or count status.
- **AC-03** The public CSV has 19 columns without the two check columns.
- **AC-04** Staff `/routine` and the staff archive still show the marks and the count; both staff CSVs still have 21 columns with the same content.
- **AC-05** The change applies to a publication stored before it, without republishing, and the stored snapshot is identical before and after.
- **AC-06** No page-wide overflow at 1440, 390 and 320 px, no accessibility violations (axe, WCAG 2.1 A/AA) and no clipped print table.

## Plan

- [x] **T-01** Confirm that `codex/pub-01` is in local `main`; inspect the baseline; write this specification.
- [x] **T-02** Record the owner's approval; create `codex/pub-02`; commit this specification.
- [x] **T-03** Add a required `showValidation` choice to `RoutineDocument` and `serializeRoutineCsv`, so that every caller must state it: false on the public page and CSV, true on the staff ones. Give the public batch chooser only the fields it uses.
- [x] **T-04** Add checks to `scripts/verify-routine-projection.ts` that fail before the change: the drawing, the CSV and the choice made by the public page and route (AC-01, AC-03, AC-04). The compiled review proves AC-02 and the pages as served.
- [x] **T-05** Run typecheck, lint, domain tests, the affected safety groups and the build. Then review the compiled site in a browser on throwaway copies: `review-pub-02.ts` (AC-01 to AC-06) and `review-fix-03.ts` (print clipping, page counts, 1440 px and the official package for AC-06).
- [x] **T-06** Read-only `code-auditor` review of the diff; correct what is real; add the [audit log](../../reviews/AUDIT_LOG.md) entry.
- [x] **T-07** Present for owner acceptance; after it, merge `--no-ff` into local `main` and update the brief and delivery plan.

**Data and recovery:** no migration and no data change. Checks use throwaway copies under `.tmp/`; `.data/` is never opened. To undo, revert the code commit.

## Approval record

On 25 December 2026 (Asia/Dhaka) the owner was asked whether to approve PUB-02 as summarised (marks, blocker cards and the validation line leave the public page; student counts leave its source; staff screens unchanged; local branch, nothing pushed or merged before acceptance) and answered **"Approve"**. Asked about the two check columns of the public CSV (D-1), the owner answered **"Remove both"**. This does not authorize a merge or a push.

The same day, shown the results and asked "Accept PUB-02 and merge it into local main?", the owner answered **"Accept and merge"**. This does not authorize a push.

## Verification

25 December 2026, code commit `30c0622`. All data was synthetic, on throwaway copies; `.data/` was not opened.

| Check | Result |
|---|---|
| New checks in `verify-routine-projection.ts` | Failed on the old code (2 marks on the public drawing instead of 0), pass now (AC-01, AC-03, AC-04) |
| Staff page and staff CSV drawn by the old and the new code | Byte-identical in every combination tried: 8 here, 64 by the reviewer (AC-04) |
| Typecheck, lint, domain tests (`audit:checks`) | 49 of 50 at first: a wrong status name in the new review script failed the typecheck. Corrected in that script only; typecheck and its lint then passed |
| Safety groups AUTH-01A, BUG-28, T-03 and T-06, on PGlite and PostgreSQL | Passed |
| Production build | Passed |
| `review-pub-02.ts`, compiled, Edge | Passed. Signed out, both streams, day and week, screen and print: 3 classes, 0 marks, 0 red cards, 0 "Validation:" lines, for a version holding advisories and blockers (AC-01). Page source without issue codes, counts or count status (AC-02). CSV 19 columns, staff CSVs 21 (AC-03, AC-04). Staff archive of the same version: 2 marks, 1 red card and the count. Stored version identical before and after (AC-05). No overflow at 390 and 320 px, 0 axe violations (AC-06) |
| `review-fix-03.ts`, compiled, Edge | Passed: 1440, 390 and 320 px, no clipped print table, print page counts and official package unchanged, 0 axe violations (AC-06) |
| Independent `code-auditor` review | 3 Low findings, corrected ([audit log](../../reviews/AUDIT_LOG.md#feature-review--pub-02-25-december-2026)) |

**Not checked:** the real `Spring 2027 v1` was not opened, because it is in `.data/`. The owner sees the change there after the merge, once the portal is built again and started. The staging site keeps the old display until its next deployment.

## Handoff

T-01 to T-07 are done: accepted and merged `--no-ff` into local `main`; branch `codex/pub-02` retained; nothing pushed. To see it on the real page, build and start the portal again; no republishing is needed. `next-env.d.ts` and `output/perf-01/verified-*.json` were modified before this work and stay uncommitted.
