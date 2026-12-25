# PUB-02: the public routine shows no internal check results

Issue: none on GitHub (local ID; found while publishing `Spring 2027 v1`, see [PUB-01](../PUB-01/spec.md))
Status: **Approved 25 December 2026, with D-1 as recommended** (see [approval record](#approval-record))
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
- [ ] **T-03** Add a required `showValidation` choice to `RoutineDocument` and `serializeRoutineCsv`, so that every caller must state it: false on the public page and CSV, true on the staff ones. Give the public batch chooser only the fields it uses.
- [ ] **T-04** Add checks to `scripts/verify-routine-projection.ts` that fail before the change (AC-01 to AC-04).
- [ ] **T-05** Run typecheck, lint, domain tests, the affected safety groups and the build. Then review the compiled site in a browser on a throwaway copy (AC-01 to AC-06).
- [ ] **T-06** Read-only `code-auditor` review of the diff; correct what is real; add the [audit log](../../reviews/AUDIT_LOG.md) entry.
- [ ] **T-07** Present for owner acceptance; after it, merge `--no-ff` into local `main` and update the brief and delivery plan.

**Data and recovery:** no migration and no data change. Checks use throwaway copies under `.tmp/`; `.data/` is never opened. To undo, revert the code commit.

## Approval record

On 25 December 2026 (Asia/Dhaka) the owner was asked whether to approve PUB-02 as summarised (marks, blocker cards and the validation line leave the public page; student counts leave its source; staff screens unchanged; local branch, nothing pushed or merged before acceptance) and answered **"Approve"**. Asked about the two check columns of the public CSV (D-1), the owner answered **"Remove both"**. This does not authorize a merge or a push.

## Verification

Not started.

## Handoff

Next: T-03.
