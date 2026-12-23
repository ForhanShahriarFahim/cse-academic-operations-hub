# TERM-01 — prepare the real next term

Combined specification, sole checklist, verification record and handoff.

Issue: none on GitHub yet. Follows [RUT-06A](../RUT-06A/spec.md) D-8 and [RUT-03](../RUT-03/spec.md).
Status: **T-03 and T-04 accepted on 23 December 2026 and merged into local `main`. T-05 and T-07 are open. The real database was not opened.**
Updated: 23 December 2026 (Asia/Dhaka)
Branch / base: `codex/term-01` from local `main` (`747894f`); one checkout/writer, no additional worktrees.

## Authorization

On 23 December 2026 the owner said "Go for the next task." Asked how to go ahead with the real next term, the owner chose **"Plan it, dates later"**: a step-by-step plan with the name and dates left blank. That covers this document, the [fact sheet](fact-sheet.html) and trials on throwaway data. It does not cover code, a backup, or any use of the real data.

The same day, asked "Do you approve D-1 to D-7 as written, so I can fix the activation trap and write the rehearsal script, using made-up data only?", the owner answered **"Approve as written"**. That approves D-1 to D-7 and permits T-03 and T-04 on made-up data. It does not permit the backup, the rehearsal on a copy of the real data, the real term, a merge or a push.

## Problem

Every step for preparing a term now exists in the portal, but they have never been used together on the real data. The order matters, one step cannot be undone, and the portal does not say so clearly.

## Inspected facts (23 December 2026)

The whole sequence was run with the portal's own actions on throwaway copies of the Summer 2026 source, with a made-up term. The real database holds the same source, by earlier counts ([DEP-01B2](../DEP-01B2/spec.md) F-1); the rehearsal in D-3 checks that.

| ID | Finding | Evidence |
|---|---|---|
| **F-1** | **The sequence works from start to end.** The trial term got 16 batches, 156 course offerings, 145 class groups and 173 classes, with 0 blockers. Summer 2026 was unchanged. | Trial |
| **F-2** | **The portal leads past the step that moves the batches up.** Saving the policy opens **Review activation**, which gives no warning that no batch has been prepared. After activation, **Prepare next term** is refused, and Summer 2026 cannot be made active again. All batches, periods and reservations would then be entered by hand, or the backup restored. | Trial; `terms/forms.tsx`, `activate/page.tsx` |
| **F-3** | **A new batch must be added after activation.** Its semester is always saved in the active term. Added earlier, HSC-30B landed in Summer 2026. Earlier trials missed this, because they wrote the new batches directly into the database. | Trial |
| **F-4** | **Semester 8 batches cannot graduate until Summer 2026 is completed.** They are held during preparation and graduated after activation. | Trial |
| **F-5** | **Class representatives and query contacts are not carried over, and no screen can enter them.** Summer 2026 has 16 and 3; the new term starts with none. The official routine would print without them. Only the Summer import has ever created them. | Trial; search of the code |
| **F-6** | **Of 183 Summer classes, 10 are left for you.** 147 were copied and 26 placed by Suggested placements. Left are 8 classes in the 7 groups of the unknown teachers SI, AS, MNI and HUH, and 2 of BUS-3101 for HSC-26B, which has no teacher. | Trial |
| **F-7** | **The 12 room reservations of other departments can be carried over.** They arrive as "pending", to be confirmed again. | Trial |
| **F-8** | **Publishing needs a second person with an account.** The submitter and the approver must differ. The real portal had one account at the last count. | [GOV-01A](../GOV-01A/spec.md) D-2 |

## Decisions for the owner

| ID | Recommended rule | Alternative |
|---|---|---|
| **D-1** | **You give the facts on the [fact sheet](fact-sheet.html)**, and I fill in nothing myself. To start I need parts 1 to 4. The [question sheet](../RUT-03/question-sheet.html) on teachers and rooms can follow later. | — |
| **D-2** | **Close the trap in F-2 before the real term.** After saving the policy, the portal opens **Prepare next term**. Review activation warns when no batch is prepared, and then needs one more tick. A small page change, no migration. | Leave the portal as it is and rely on the guide |
| **D-3** | **Rehearse on a copy of your real data first**, with your facts from the sheet. I write a script that uses the portal's own actions, and test it on made-up data. Then I ask you to stop the portal, take a fresh backup, and run it on a copy. It shows totals only. | Go straight to the real term after the backup |
| **D-4** | **You enter the real term yourself on the portal's screens**, following the steps below. Your name is then in the history, and you see each review. I check the totals with you after each step. | A script enters everything: faster, but it writes to the real data outside the screens |
| **D-5** | **Carry over all 12 room reservations.** A reservation that is no longer needed only hides a free room; a missing one lets two classes into one room. Correct them afterwards. | Carry only those confirmed on the sheet |
| **D-6** | **A screen for class representatives and query contacts is a separate task**, specified and approved on its own. It must be finished before the routine is published, not before the term starts. | Publish without them |
| **D-7** | **Publishing is not part of this task.** It needs a second person (F-8), the contacts (F-5) and your separate go-ahead. | — |

**Three separate permissions:** approving this document allows D-2 and the script, on made-up data only. The backup and rehearsal need a second yes. Entering the real term needs a third.

**Out of scope:** student lists and counts; the academic calendar; publishing; hosting; GitHub; correcting Summer 2026.

## Steps for the real term

Numbers are from the trial. The rehearsal replaces them with those for your real data. **Do steps 1 to 6 in one sitting**, because the backup only covers what existed before step 1.

| # | Where | What to do | Expect |
|---|---|---|---|
| 0 | — | Stop the portal. I take the backup and check it. Start the portal. | Backup equals the source |
| 1 | Academic terms → Create draft term | Name, year and dates from the sheet | A draft term |
| 2 | Set the starting policy | The six values from the sheet | Saved. **Do not activate yet** |
| 3 | The term → Prepare next term | From Summer 2026. Semesters 1 to 7 progress; semester 8 is held. Tick the time grid and the 12 reservations | 14 batches moved up, 2 held |
| 4 | The term → Review activation | Check that it shows 14 placements, then activate. **This cannot be undone** | Summer 2026 is completed |
| 5 | Batches | Add each new batch and place it in semester 1 | 16 batches in the term |
| 6 | Batches | Graduate the held batches that have finished | 2 graduated |
| 7 | The term → Term offerings → Start from previous term | Review each batch, then save | 156 offerings |
| 8 | The term → Class groups → Start from previous term | "Tick all", then confirm the 42 groups with outside students | 145 groups |
| 9 | Routine → Copy from earlier term | Copy the ready classes. Choose between clashing ones, or leave them for step 10 | 147 classes |
| 10 | Routine → Suggested placements | Review and place | 26 classes |
| 11 | Class groups; Routine | Create the remaining 7 groups and give BUS-3101 a teacher, then place those 10 classes | 183 classes |
| 12 | Validation | Correct what it lists | 0 blockers |

Steps 9 and 10 each have their own Undo.

**If something goes wrong:** before step 4, stop and tell me; Summer 2026 is still active and unchanged. After step 4, a wrong entry is corrected on its own page. If that is not possible, the backup is restored with the portal stopped. That also removes everything entered since the backup, so it needs your yes.

## Required behavior (D-2)

- Saving the policy of a draft opens **Prepare next term** if an earlier active or completed term has batches. Otherwise it opens Review activation, as today.
- Someone who may manage terms but not batches still goes to Review activation.
- **Review activation**, when the draft has no batch and an earlier term does, says that preparation is not possible after activation, and links to it. A tick, "Activate without moving batches up", is then required. The server refuses without it.
- A first term, or one whose batches are prepared, looks and works as today.

## Acceptance criteria

| ID | Criterion | Evidence |
|---|---|---|
| AC-01 | After the policy is saved, the four cases above open the right page. | Browser review |
| AC-02 | Activating without batches is refused without the extra tick, and works with it. With batches prepared, nothing changes. | Safety group, both databases |
| AC-03 | The changed pages work by keyboard and at 1440, 390 and 320 px, with no WCAG 2.1 A/AA finding. | Browser review |
| AC-04 | On made-up data the rehearsal script gives the numbers in this document, stops at a failed step, and removes its copies. | Two script runs |
| AC-05 | After the second yes: the backup equals the source and its hash list, and `.data` is unchanged. | Script output |
| AC-06 | On the copy of the real data, every step passes with the owner's facts, with 0 blockers and Summer 2026 unchanged. Differences from the trial are explained. | Script output |
| AC-07 | No name, phone number or email is shown or stored in Git. | Script check |
| AC-08 | After the third yes: each real step's totals match the rehearsal, or the difference is explained. | Totals recorded here |
| AC-09 | `typecheck`, `lint`, `test:domain` and `build` pass, with the safety groups that activate a term. | Command output |

## Plan

**Files:** `terms/forms.tsx`, the setup and activation pages, `term-actions.ts`, `term-data.ts`; the existing SET-01A and BAT-01B safety groups, extended, and the other tests that activate a term without batches; `scripts/rehearse-next-term.ts` with its steps and facts reader; `scripts/review-next-term.ts`; the brief and this document. No migration, no new dependency.

- [x] **T-01** Inspect, try the whole sequence, and specify.
- [x] **T-02** Owner decided D-1 to D-7; recorded and committed.
- [x] **T-03** Build the activation warning (AC-01 to AC-03).
- [x] **T-04** Build the rehearsal script and run it on made-up data (AC-04, AC-07, AC-09).
- [ ] **T-05** Owner fills in the fact sheet. **Second yes:** backup and rehearsal (AC-05, AC-06).
- [x] **T-06** Owner acceptance of the code, then merge into local `main`.
- [ ] **T-07** **Third yes:** the owner enters the real term; totals checked (AC-08).

## Verification of T-03 and T-04 (23 December 2026)

Everything ran on throwaway data. The real database was not opened.

| ID | Result | Evidence |
|---|---|---|
| AC-01 | Pass, one case not testable | With an earlier term, saving the policy opens Prepare next term with Summer 2026 chosen. Without one, it opens Review activation, with no warning. No role today can manage terms but not batches, so that case was only read in the code |
| AC-02 | Pass | SET-01A and BAT-01B, both databases: refused without the tick with nothing written, accepted with it, and the decision is kept in the history. A prepared term needs no tick, also when every batch is held |
| AC-03 | Pass | Edge at 1440, 390 and 320 px: no sideways scrolling, no WCAG 2.1 A/AA finding; activation by keyboard |
| AC-04 | Pass | The script gives the numbers of this document in 42 s. It stops when the batches are skipped, when a semester 8 batch has no decision, and when a fact is missing. All copies were removed. A made-up backup folder passes too, in 24 s, with a repeated and a held batch |
| AC-05, AC-06 | Not started | Need the fact sheet and the second yes |
| AC-07 | Pass on made-up data | A name placed in the output on purpose stops the script, and nothing is shown |
| AC-08 | Not started | Needs the third yes |
| AC-09 | Pass | `typecheck`, `lint`, `test:domain` and `build`. Both databases: SET-01A, BAT-01B, BAT-01A, BUG-25, BUG-28, SET-01B, GOV-01A, GOV-01B and AUTH-01A; also T-01 and T-03. The other groups do not activate a term and were not run |

**Inspect it:** run `npx tsx scripts/review-next-term.ts --serve` and open `http://localhost:3291`.

**The facts file:** the script reads the fact sheet as a file with `name`, `academicYear`, `startDate`, `endDate`, `effectiveFrom`, the six `policy` values, `batches` (only those that repeat, are held or graduate) and `newBatches`. I write it from your sheet; a missing fact is named, never filled in.

**Recovery:** no migration, so the change can be reverted.

## Handoff

On 23 December 2026, asked "Do you accept this work, so I can merge `codex/term-01` into local `main`?", the owner replied **"Accept and merge"**. The branch is merged `--no-ff` and kept. Nothing is pushed. That does not permit the backup, the rehearsal on a copy of the real data, or the real term.

**Next:** the owner fills in parts 1 to 4 of the fact sheet. Then ask for the second yes: the portal stopped, a fresh backup (`scripts/rehearse-move.ts backup`) and the rehearsal on a copy (T-05). The screen for class representatives and query contacts (D-6) is ready since 24 December 2026: after step 12, enter them on Publications → Routine contacts ([CON-01](../CON-01/spec.md)). Leave `next-env.d.ts` and the two `output/perf-01/verified-*.json` files uncommitted; they were modified before this work.
