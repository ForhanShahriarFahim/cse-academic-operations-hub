# FIX-01 — three small leftovers

Combined specification, sole checklist, verification record and handoff.

Issue: none on GitHub yet. Follows "Left open" in the [audit log](../../reviews/AUDIT_LOG.md) (run 1) and a follow-up of [UX-01](../UX-01/verification.md#findings-recorded-for-follow-up).
Status: **Accepted on 24 December 2026 and merged into local `main`.** Not pushed or used on the real data.
Updated: 24 December 2026 (Asia/Dhaka)
Branch / base: `codex/fix-01` from local `main` (`8f3e6ce`); one checkout/writer, no additional worktrees.

## Authorization

On 24 December 2026 the owner asked for a list of the remaining tasks, to finish them first. Asked "Shall I start the specification for items 1 to 3?" (browser pop-ups, the Bangla font in the certificate ZIP, the conflict wording), the owner answered **"Start the specification"**. That covers this document and trials on made-up data. It does not cover code, the real data, a merge or a push.

The same day, asked "Do you approve D-1 to D-5 as written, so I can make these fixes on `codex/fix-01` and test them on made-up data only?", the owner answered **"Approve as written"**. That approves D-1 to D-5 and permits T-03 to T-06 on made-up data. It does not permit use on the real data, a merge or a push.

## Problem

1. The course and room forms still ask questions in the browser's own pop-up, unlike the rest of the portal.
2. The first certificate ZIP can print Bangla in a different font from the preview.
3. Some messages about routine problems use developer language.

## Inspected facts (24 December 2026)

From the code, and a trial in Edge with an empty font cache and made-up text.

| ID | Finding | Evidence |
|---|---|---|
| **F-1** | **Six pop-ups remain, in 4 files:** Cancel with unsaved changes (course, room), and "Reload latest" after someone else has saved (course and room, form and lifecycle pages). | `course-form.tsx`, `course-lifecycle.tsx`, `room-form.tsx`, `room-lifecycle.tsx` |
| **F-2** | **The test that should forbid them cannot see them.** It looks for `confirm(` but skips `window.confirm(`. | `tests/ux/baseline.spec.ts` |
| **F-3** | **"Reload latest" on the two forms can ask twice.** After the portal's question, the browser's own "leave this page?" warning is still switched on. | Read in the code, not tried |
| **F-4** | **The ZIP font fault is real.** The portal asks for the font without saying which text it is for, so the browser fetches only the Latin part. Bangla is then drawn in another font on the computer. | Trial, both Bangla fonts |
| **F-5** | **The letters stay correct, but the look and width change.** The same line came out 19% wider in the serif font and 15% narrower in the sans font, so long names can wrap differently from the preview. | Trial |
| **F-6** | **A font that cannot be loaded is ignored.** The ZIP is made anyway, with no warning. | `certificate-canvas-renderer.ts` |
| **F-7** | **Single certificates and Print all do not use this code.** They are drawn by the page itself, like the preview. Certificate records are not affected; only downloaded files are. | Code |
| **F-8** | **Five messages use developer language,** one of them in two places. Example: "Room-only OD entries block the room, not an invented teacher." | `conflicts.ts`, `routine-bulk-actions.ts` |
| **F-9** | **Warnings are part of what an approver approves.** If the wording of a warning changes while a routine waits for approval, that routine must be submitted again. | `publication-fingerprint.ts` |

## Decisions for the owner

| ID | Recommended rule | Alternative |
|---|---|---|
| **D-1** | **All six questions use the portal's own dialog,** and each asks only once. Closing the browser tab with unsaved changes still shows the browser's own warning, because no website can replace that one. | — |
| **D-2** | **The test is corrected first,** so that it fails today and passes afterwards. | — |
| **D-3** | **The ZIP loads each font for the text it will print. If a font cannot be loaded, no ZIP is made,** and the page says to check the internet connection and try again. | Make the ZIP anyway, with a warning |
| **D-4** | **The five messages are replaced as below.** Only words change: the same problems are found, and blockers stay blockers. Published versions keep their old text. A routine waiting for approval would need to be submitted again (F-9). Summer 2026 cannot be waiting, because its 13 blockers prevent submission. | Change only the two blockers (rows 1 and 2), which avoids F-9 |
| **D-5** | **No migration, no new dependency, and made-up data only.** | — |

**Out of scope:** storing the fonts in the portal instead of loading them from Google; the ZIP's layout; other wording; the remaining audit areas; the real database; a push.

## Required behavior

**Dialogs.** Cancel in the dialog has the first focus, and Esc keeps you on the form with everything you typed. Without unsaved changes, Cancel on the form leaves at once, as today.

| Where | Question | Text | Button |
|---|---|---|---|
| Cancel on a form | Leave without saving? | Your changes to this course (or room) will be lost. | Leave without saving |
| Reload latest on a form | Reload the latest course (or room)? | What you entered will be lost, and the saved version will be shown. | Reload |
| Reload latest on a lifecycle page | Reload the latest course (or room)? | Your confirmation (or reason) will be cleared. | Reload |

**Messages.**

| # | Kind | Now | New |
|---|---|---|---|
| 1 | Blocker | … Room-only OD entries block the room, not an invented teacher. | … Choose another room or time. |
| 2 | Blocker, 2 places | Duplicate physical event for one teaching group. … has two overlapping meeting rows — shared classes must be stored once. | Same class placed twice. … has two classes at overlapping times for the same class group. Move or remove one; a shared class is entered only once. |
| 3 | Warning | … Policy remains provisional pending institutional decision. | (this sentence is left out) |
| 4 | Warning | … Verify before unconditional approval; unknown is never zero. | … Check the number of students before publishing. |
| 5 | Warning | Timing reconciliation pending. Cross-stream views disagreed on this class's timing. It is stored as one canonical event; confirm the authoritative time before official publication. | Confirm the class time. The HSC and Diploma routines gave different times for this class. Confirm the right one before publishing. |

In the second place of row 2, copying and moving several classes, the title changes; its own explanation is already clear.

## Acceptance criteria

| ID | Criterion | Evidence |
|---|---|---|
| AC-01 | The corrected test fails on today's code and passes afterwards. No browser pop-up is left in `src/`. | Test, before and after |
| AC-02 | Each of the six questions appears in the portal's dialog. Cancel and Esc keep the entries; confirming leaves or reloads, with no second question. | Browser |
| AC-03 | The dialogs work by keyboard and at 1440, 390 and 320 px, with no WCAG 2.1 A/AA finding. | Browser |
| AC-04 | With an empty font cache, the first ZIP has Bangla in the chosen font, for both Bangla fonts, and equals a second download. The check fails on today's code. | Browser, real ZIP |
| AC-05 | With the font files blocked, no ZIP is downloaded and the page explains why. A Latin-only template still works. | Browser |
| AC-06 | The five messages read as above. The number, kind and order of problems on the sample routine are unchanged. | Domain test; comparison before and after |
| AC-07 | `typecheck`, `lint`, `test:domain` and `build` pass, with the safety groups for courses, rooms, certificates, bulk moves and publication on both databases. `.data` is unchanged. | Command output |

## Plan

**Files:** the four form files; `certificate-canvas-renderer.ts`; `conflicts.ts` and `routine-bulk-actions.ts`; `tests/ux/baseline.spec.ts`; one domain test; one review script with made-up data.

No sketch: the dialog already exists and is used on the other pages.

- [x] **T-01** Inspect, try the font fault, and specify (this document).
- [x] **T-02** Owner decided D-1 to D-5; recorded and committed.
- [x] **T-03** Correct the test, then replace the six pop-ups (AC-01 to AC-03).
- [x] **T-04** Font loading in the ZIP, with a check that fails first (AC-04, AC-05).
- [x] **T-05** Messages (AC-06).
- [x] **T-06** All checks and `code-auditor` on the diff (AC-07); present for inspection.
- [x] **T-07** Owner acceptance, then merge into local `main`.

**Recovery:** no stored data changes, so each part can be reverted on its own.

## Verification (24 December 2026)

On commit `5da0594`, with made-up data only. The real database was not opened; the safety runs confirm that its files did not change.

| ID | Result | Evidence |
|---|---|---|
| AC-01 | Pass | The corrected pattern found the 4 files before, and nothing after. It was run by itself; the rest of that browser test file was not run |
| AC-02 | Pass | Edge: all six questions, Cancel and Esc keep the entries, confirming leaves or reloads, and the browser asks nothing itself. Closing the tab still warns |
| AC-03 | Pass | By keyboard, and at 1440, 390 and 320 px: no sideways scrolling, no WCAG 2.1 A/AA finding |
| AC-04 | Pass | Real ZIPs in Edge with an empty font cache: the first equals the second, in both Bangla fonts. The old font code gave a different first ZIP in both, in a small test page |
| AC-05 | Pass | With the Bangla files or the whole font service blocked: no download, and the page says why. A Latin-only template works without the Bangla files |
| AC-06 | Pass | New domain test; all five parts fail on the old wording. Summer 2026 source: 197 problems and 13 blockers before and after, same kinds and order |
| AC-07 | Pass | `typecheck`, `lint`, all 48 domain tests, `build`; 20 safety groups, ten on each database: CRS-01A, ROM-01A to ROM-01C, CERT-01A, CERT-01B, RB-02B, RB-02C, BUG-25 and GOV-01A |

**Build:** it ran out of memory twice on this computer. It passes alone with fewer workers: set `CIRCLE_NODE_TOTAL=4` for the command. The project's settings are unchanged.

**Independent review:** one small finding, corrected and tested; see the [audit log](../../reviews/AUDIT_LOG.md). The correction was not reviewed a second time.

**Found while checking, not part of this task**

- **Message 5 may not fit its cause.** The importer sets that mark when a class has no room, not when two routines disagree. The old text made the same claim. No Summer 2026 class has the mark, so nobody sees it now.
- **The batch form has the fault that the review found:** if a save is refused while its question is open, the question closes. Nothing typed is lost.
- **A refused ZIP is still listed as a download** in the run's audit log, because the entry is written before the browser makes the file. A missing background image already did the same.

**Inspect it:** run `npx tsx scripts/review-leftovers.ts --serve` and open `http://localhost:3303`.

## Handoff

On 24 December 2026, asked "Do you accept this work, so I can merge `codex/fix-01` into local `main`?", the owner replied **"Accept and merge"**. The branch is merged `--no-ff` and kept. Nothing is pushed.

**Next:** the real next term (TERM-01) still waits for parts 1 to 4 of the [fact sheet](../TERM-01/fact-sheet.html). Otherwise the owner chooses the next item, inspection and specification only. Suggested: audit what run 1 did not fully cover (some screen components, the room pages and parts of the scripts); it can include the batch form fault above.

Leave `next-env.d.ts` and the two `output/perf-01/verified-*.json` files uncommitted; they were modified before this work.
