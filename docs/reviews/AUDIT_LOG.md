# Audit log

What the audit agents checked, found, fixed and left for you. Newest run first. The rules are in [how the audit works](../operations/AUDIT_AGENT.md).

## Feature review — FIX-01, 24 December 2026

An independent reviewer read the changes on `codex/fix-01` before you were asked to accept them. **One small finding, confirmed and corrected on the branch.**

| What was wrong | Now |
|---|---|
| On the course and room forms, "Leave without saving?" closed by itself if a save was refused while it was open. Nothing typed was lost | It stays until you answer. A browser check fails without the correction |

The batch form has the same fault. It is older than this work and is not changed; see the [specification](../specs/FIX-01/spec.md).

## Feature review — RUT-07, 24 December 2026

An independent reviewer read the changes on `codex/rut-07` before you were asked to accept them. **No error in how the routine chooses its batches.** Five small findings, all confirmed and corrected on the branch:

| What was wrong | Now |
|---|---|
| The new browser check looked at the wrong day and could not pass | Checks Sunday |
| The same check would also have passed without the correction | Fails without it |
| No test showed that a current batch keeps its own day exceptions | A domain test does |
| With no batch in the term, the builder said that no periods were set | Says that no batch is in the term, with a link to Batches |
| Days & periods still counted the extra day of a batch that has left | No longer counted; the exception stays in the list |

The older safety tests then showed one side effect, described in the [specification](../specs/RUT-07/spec.md): an unused batch without a semester can be deleted after a publication.

## Follow-up — future extra classes, 24 December 2026

**Approved ("Yes, refuse them", 24 December 2026) and merged into local `main`.** An extra class entered by hand can no longer have a date after today. It is recorded on its date or later, as was already the rule for classes linked to a make-up or a substitute. The date field stops at today, and the server refuses a later date. Records that already exist are not changed.

A fresh reviewer found no defect in the change. All 14 related safety groups (PGlite and PostgreSQL), typecheck, lint, the domain tests and the production build passed. `git revert cfe0453` undoes the rule.

## Run 1 — full audit, 23 December 2026

**In short:** five reviewers read the code at `b312cde` and found 33 separate problems. All 33 were checked again and are real; the final browser tests then showed one more (B1). 27 are plain defects. Seven needed your decision, and you approved all seven recommendations ("Yes, all seven", 23 December 2026). A sixth reviewer then read the finished changes and found 5 mistakes in them, which were corrected.

**State:** all 34 are fixed and merged into local `main`. Nothing was pushed, and the real data was not opened.

### Most serious

| # | What was wrong | Now |
|---|---|---|
| M1 | Extra load: a manual teacher row was refused whenever a rate or amount was typed. An earlier fix (HARDEN-01) caused this | Typed amounts are saved exactly |
| R1 | A coordinator limited to CSE could undo a copied or suggested set that held other departments' classes | Refused, with the reason on the page |

### Extra load and certificates

| # | What was wrong | Now |
|---|---|---|
| M2 | Amount in words ignored paisa: 601.50 was "Six Hundred Two taka" | "Six Hundred One taka and Fifty paisa only"; sheets print 601.50 |
| M3 | University and department names were not filled in on certificate forms | Filled in from the institution profile |
| M4 | *Decision 1.* The same extra class could be recorded and paid twice | A second record at an overlapping time is refused, and My day stops offering it |
| M5 | Two departments with one certificate prefix blocked each other | The second department must choose another prefix |
| M6 | Picking a second student kept the first one's course or batch | Replaced; text you typed stays |
| M7 | Reissuing from an archived template silently used another template | You are asked to choose one |
| M8 | The certificate register export stopped at 5,000 rows without saying so | All rows are exported |
| M9 | A manual claim could be submitted without a payment policy, and then never approved | Refused at submission |

### Attendance, class changes and leave

| # | What was wrong | Now |
|---|---|---|
| A2 | A voided roll-call could be restored to a cancelled class or a withdrawn make-up | Refused |
| A3 | My day hid pending leave whose dates had passed | Shown until it is decided |
| A4 | The attendance form still applied a cancellation that needs review | It follows the schedule |
| A5 | *Decision 2.* Withdrawing a cancellation could double-book a room, teacher or batch | Refused, naming the class in the way |
| A6 | The expected-class report counted cancellations that no longer apply | Same rule as the schedule |
| A7 | A roll-call and a cancellation at the same moment could both succeed | One waits for the other |
| A8 | *Decision 5.* Marks could be 0.01 too low when the maximum is 7 or 7.5 | Exact half steps round up, finished terms included |
| A9 | "Recorded after the leave" was missing between midnight and 6 AM | Uses the Dhaka date |
| A10 | The change notice CSV could show broken characters in Excel | Marked as UTF-8, like the other exports |

### Routine, rooms and periods

| # | What was wrong | Now |
|---|---|---|
| R2 | *Decision 3.* An approved class on a day its stream does not teach was missing from the public page, CSV and official print | Shown, in published routines too |
| R3 | *Decision 4.* A moved class could still print its old time | The stored time is always printed, in published routines too |
| R4 | "Check a date" for a room ignored the dates of other departments' bookings | Dates are respected and shown |
| R5 | Undo could fail for a class with no teacher or room, and lost its dates | The class comes back exactly as it was |
| R6 | Two people saving the same periods at once could overwrite each other (PostgreSQL) | The second person is asked to reload |

### Accounts, privacy, data and tools

| # | What was wrong | Now |
|---|---|---|
| P2 | *Decision 6.* A temporary administrator could leave the portal with no administrator | One without an end date always stays; the recovery command works when nobody is left, suspended administrators included |
| P3 | *Decision 7.* The class changes page could reveal a pending leave request | No leave wording until approval, and the link to the request is no longer sent to the browser |
| P4 | A long password with many emoji could be set but never used | It works; both limits now count characters |
| D1 | Deleting a teacher who had only a duty, leave, class change or claim crashed | Refused with the reason |
| D3 | A mistyped safety-test name ran nothing and still looked like a pass | It fails; several names can be given |
| D4 | `db:reset` failed on a development database with leave records | Leave records are cleared too |
| D5 | An interrupted first load was later called "ready" | A warning is printed. It does not stop the start, so real data can never be locked out by it |
| D6 | A teacher whose code was changed could be deleted although a published routine names them | Earlier codes are checked too |
| D7 | The student workbook tests were in no test run | Part of the domain tests |
| B1 | The batch form still used an old browser pop-up | The portal's own dialog |

### Old tests that were changed

`verify-routine-projection.ts` expected an approved Friday class to be missing from the HSC pages. That was problem R2, so the test now expects the class to be shown.

`load-basis-scenarios.ts` recorded one class at the same time again and again, which decision 1 now refuses. Each attempt has its own date, so every refusal still tests its own rule.

`commitments.spec.ts` (browser) waited for a button whose label and next page TERM-01 changed on purpose. It now follows the new steps.

### Fixes without their own test

| # | Why, and what was done instead |
|---|---|
| A7 | Needs two PostgreSQL requests stopped at an exact moment. The lock order was read by two agents |
| A9 | One date expression on two pages; the date function has its own tests |
| D5 | Needs a process killed half-way through a load. The path was read |
| M7 | Browser form only. The type check and a reading of the form cover it |
| M9 | The sample term always has a policy. The refusal is the same one that recorded claims already use |

### Left open

- **Future extra classes:** settled on 24 December; see the follow-up above.
- **Old browser pop-ups** remain on the course and room forms (4 files). They work, but do not look like the rest of the portal, and the browser test does not see them. *Corrected in FIX-01, waiting for acceptance.*
- **Bangla text in the bulk certificate ZIP** may use a fallback font on the first download. Not proven; it needs a check in a browser. *Proven and corrected in FIX-01, waiting for acceptance.*
- **Not reviewed in full:** some screen components, the room pages and parts of the scripts. Finding nothing there does not mean they were checked.

### Checks and merge

| Check, on the combined code with CON-01 | Result |
|---|---|
| Typecheck and lint | Passed |
| Domain tests | All 47 steps passed |
| Safety groups, PGlite and PostgreSQL | All 108 passed. Three needed a rerun: one ran out of time while memory was short, and two were the changed test above |
| Production build | Passed |
| Browser tests on sample data | 100 passed, 2 skipped. 2 failed at first for reasons older than this audit (B1 and the TERM-01 button); both were put right and pass |
| By hand on sample data | 23 pages opened without errors; a manual row of 3 classes at 250.50 saved as 751.50 |
| Fresh review of the finished changes | 5 mistakes found and corrected. A second review of those corrections found 1 more, also corrected (reissue for the same student kept losing its course) |

| Commit | Contents |
|---|---|
| `93dc2ae` | Accounts, teacher records and tools: P2, P4, D1, D3 to D7 |
| `480cb60` | Certificates: M3, M5 to M8 |
| `ce76f2f` | Routine, rooms and periods: R1 to R6 |
| `c7b1811`, `0bdc773` | Extra load, attendance, class changes and leave: M1, M2, M4, M9, A2 to A10, P3 |
| `db940b7` | B1 and the browser test |
| `b70c04e` | The same-student correction to M6 |

The safety groups ran before B1, which changes only one form's pop-up and two function names. The build, typecheck, lint, domain tests and the affected browser tests were run again after it.

### CON-01 review, `b312cde..1378081`

An independent reviewer read the delivery at that session's request: **no findings.** It read the code and ran one small script; CON-01's own tests passed in the run above.
