# RUT-07 — only the term's own batches on the routine

Combined specification, sole checklist, verification record and handoff.

Issue: none on GitHub yet. Follows a finding of [CON-01](../CON-01/spec.md) ("Found while checking").
Status: **Accepted on 24 December 2026 and merged into local `main`.** Not pushed or used on the real data.
Updated: 24 December 2026 (Asia/Dhaka)
Branch / base: `codex/rut-07` from local `main` (`67b000b`); one checkout/writer, no additional worktrees.

## Authorization

On 24 December 2026 the owner said "Go for the next task." The real next term still waits for the owner's [fact sheet](../TERM-01/fact-sheet.html), so this is the next item that can proceed. It covers this document and a trial on throwaway data. It does not cover code or any use of the real data.

The same day, asked "Do you approve D-1 to D-5 as written, so I can make this correction on `codex/rut-07` and test it on made-up data only?", the owner answered **"Approve as written"**. That approves D-1 to D-5 and permits T-03 to T-05 on made-up data. It does not permit use on the real data, a merge or a push.

## Problem

After a batch graduates, every later routine still prints a row for it, always empty. The rows also take the space that lets two days share one sheet, so the weekly routine prints on twice as many sheets. Each later year would add more such rows.

## Inspected facts (24 December 2026)

From the code, and a trial on a throwaway copy of a made-up next term (16 batches in the term, HSC-22B and Diploma-16B graduated).

| ID | Finding |
|---|---|
| **F-1** | **The routine is given every batch ever recorded, not the batches of the term.** `loadPortalData` in `data.ts` reads the whole batch table, and `draftRoutineSource` passes it on. |
| **F-2** | **The two graduated batches get 6 empty rows a week:** HSC-22B on 4 days and Diploma-16B on 2. No other row of the trial is empty. |
| **F-3** | **The weekly sheets double from 3 to 6.** HSC takes 4 sheets instead of 2, and Diploma 2 instead of 1. Three is the layout approved in [RUT-04](../RUT-04/plan.md). |
| **F-4** | **A publication would store them permanently.** The trial's candidate holds 18 batches, two of them without a semester. The public page and its batch list would show them too. |
| **F-5** | **Summer 2026 hides the problem,** because all 16 batches of its source are in that term. It first appears in the next term. |
| **F-6** | **Two more places use the same full list.** The dashboard says "Active batches 18" instead of 16, and the preview on Days & periods draws the empty rows. |
| **F-7** | **Other lists are already right.** Tasks, attendance and the contacts page use only batches that have a semester in the term. |

## Decisions for the owner

| ID | Recommended rule | Alternative |
|---|---|---|
| **D-1** | **The routine lists a batch when it has a semester in this term, or has a class in it.** The second part means a class can never disappear from the routine. Graduated batches, and batches held back from the term, are not listed. | Hide batches by the status "graduated": simpler, but held-back batches would still print, and an old term could lose a batch that graduated later |
| **D-2** | **The same list is used everywhere:** routine builder, batch menu, printed sheets, new publications and the public page. Versions already published stay exactly as they are. | Correct only the printed sheets; the screens and the print would then differ |
| **D-3** | **A batch of the term without any class keeps its empty row,** so that a forgotten batch is noticed before publishing. | Hide every empty row |
| **D-4** | **The dashboard number and the Days & periods preview are corrected too.** | Leave them for later |
| **D-5** | **No migration, and made-up data only.** | — |

**Out of scope:** a new print layout; the text and order of the rows; the other batch lists (F-7); the real database; a push.

## Required behavior

- A batch that is not in the term cannot be chosen in the routine's batch menu. An old link to it opens the routine with all batches; an export link with it is refused, as for any unknown batch today.
- Names of batches are still found for existing records, such as a day exception, a task or an attendance sheet, also when the batch has left the term.
- An extra teaching day that only a batch outside the term would use is not shown in the routine. Copying the periods of an earlier term brings such exceptions along. Days & periods still lists the exception itself.
- When no batch is in the term, the builder says so, instead of saying that no periods are set.
- An unused batch without a semester can be deleted even after a routine was published, because the publication no longer names it. Everything that a saved version does name still blocks deletion ([BAT-01A](../BAT-01A/spec.md)).
- If a routine awaits approval while the term has such leftover batches, its content changes with this correction, so it must be submitted again. Nothing is published in the next term yet, so this affects no known request.

## Acceptance criteria

| ID | Criterion | Evidence |
|---|---|---|
| AC-01 | On the trial term the weekly sheets have no row for HSC-22B or Diploma-16B, and print on 3 sheets instead of 6. | Trial script; A4 print |
| AC-02 | The builder, its batch menu, the public page and a new publication list the same 16 batches. | Safety group, both databases; browser |
| AC-03 | A batch without a semester in the term but with a class in it stays visible with that class. | Domain test |
| AC-04 | A batch of the term without classes keeps its row. | Domain test |
| AC-05 | A held-back batch that is still active is not listed. | Safety group |
| AC-06 | Versions already published show the same batches as before, also after one of them graduates. | Safety group; existing publication groups |
| AC-07 | The dashboard says 16, and the Days & periods preview has no row for a batch outside the term. Existing exceptions keep their batch name. | Browser |
| AC-08 | Summer 2026 is unchanged: the same rows and sheets, and the same content fingerprint. | Comparison before and after, on sample data |
| AC-09 | `typecheck`, `lint`, `test:domain` and `build` pass. `.data` is unchanged. | Command output |

## Plan

**Files:** one small rule beside `routine-projection.ts`; `routine-sources.ts` and `routine-publication.ts` use it; the dashboard and Days & periods pages (D-4); `db/review-publishable.ts`, which prepares review data; tests. The full list in `data.ts` stays, because other screens find batch names in it. No migration, no new dependency.

No sketch: rows are left out, and the approved layout does not change.

- [x] **T-01** Inspect, measure on throwaway data, and specify (this document).
- [x] **T-02** Owner decided D-1 to D-5; recorded and committed.
- [x] **T-03** The rule and its use in the routine and publications, with tests that fail first (AC-01 to AC-06, AC-08).
- [x] **T-04** Dashboard and Days & periods preview (AC-07).
- [x] **T-05** Browser and print review, `code-auditor` on the diff, and all checks (AC-09); present for inspection.
- [x] **T-06** Owner acceptance, then merge into local `main`.

**Recovery:** no stored data changes, so the change can be reverted.

## Verification (24 December 2026)

On commit `457f0e1`, with made-up data only. The real database was not opened; the safety runs confirm that its files did not change.

| ID | Result | Evidence |
|---|---|---|
| AC-01 | Pass | Edge and the A4 sheet: 3 weekly sheets with two days each, 8 rows a day, no HSC-22B or Diploma-16B. Before: 6 sheets |
| AC-02 | Pass | CON-01 group, both databases: draft and new version. Edge: sheets and both batch menus. The public page was checked in the safety group, not in the browser |
| AC-03 | Pass | Domain test |
| AC-04 | Pass | Domain test |
| AC-05 | Pass | CON-01 group, both databases |
| AC-06 | Pass | CON-01 group, both databases, also through the public page's data; BUG-25 and GOV-01A, both databases |
| AC-07 | Pass | Edge: 16 batches (8 and 8), 8 preview rows, and HSC-22B's exception still listed by name |
| AC-08 | Pass | Same content fingerprint and same sheets before and after, on the Summer 2026 source |
| AC-09 | Pass | `typecheck`, `lint`, all 47 domain tests, `build` |

**Safety groups:** 40 passed, on PGlite and PostgreSQL: every group that publishes or reads a routine, and those around batches and terms. The other groups were not run.

**Found while checking**

- **Added: the extra day of a batch that has left.** Such a day would have printed without any row. It failed in the new test before the correction.
- **Changed test:** the batch records group (BAT-01A) expected a batch without a semester to be undeletable after a publication, only because every version named every batch. It now tests that with a batch of the term, and separately that an unused batch without a semester can be deleted and is named in no version.
- **Not part of this task:** someone can still add a day exception for an active batch that is not in the term. It has no effect on the routine.

**Independent review:** five small findings, all corrected; see the [audit log](../../reviews/AUDIT_LOG.md). The corrections were tested, but not reviewed a second time.

**Inspect it:** run `npx tsx scripts/review-routine-contacts.ts --serve`, open `http://localhost:3301` and choose "Open routine contacts". Then look at Routine builder, Print & export, Days & periods and Dashboard.

## Handoff

On 24 December 2026, asked "Do you accept this work, so I can merge `codex/rut-07` into local `main`?", the owner replied **"Accept and merge"**. The branch is merged `--no-ff` and kept. Nothing is pushed.

**Next:** the real next term (TERM-01) still waits for parts 1 to 4 of the [fact sheet](../TERM-01/fact-sheet.html). Otherwise the owner chooses the next item, inspection and specification only.

The trial script is `.tmp/rut-07/trial.ts`, which is not in Git. It runs on a copy of `.tmp/con-01/prepared`, never on that folder itself. Leave `next-env.d.ts` and the two `output/perf-01/verified-*.json` files uncommitted; they were modified before this work.
