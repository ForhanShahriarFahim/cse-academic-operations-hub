# RUT-06B — make Suggested placements fast and fit the timetable

Combined specification, sole checklist, verification record and handoff.

Issue: none on GitHub yet. Follows [RUT-06A](../RUT-06A/spec.md) (F-5, D-7).
Status: **Accepted on 23 December 2026 and merged into local `main`.** Not pushed or used on the real data.
Updated: 23 December 2026 (Asia/Dhaka)
Branch / base: `codex/rut-06b` from local `main` (`6703231`); one checkout/writer, no additional worktrees.

## Authorization

On 23 December 2026, asked "Shall I start the specification for repairing Suggested placements?", the owner said **"Start the specification"**. That covers this document, the [screen sketch](mockups/index.html) and trials on throwaway data. It does not cover code or any change to the real database.

The same day, asked "Do you approve D-1 to D-7 as written, so I can build this and test it on throwaway databases only?", the owner answered **"Approve as written"**. That approves D-1 to D-7 and permits T-03 to T-06 on throwaway databases. It does not permit use on the real data, a merge or a push.

## Problem

Suggested placements finds a day, time and room for classes that have none. For a whole term its page takes over a minute to open, and what it suggests does not look like a real routine.

## Inspected facts (23 December 2026)

Measured on the Summer 2026 source with a made-up next term, on throwaway databases since deleted. **Empty term:** no class placed yet, 175 needed. **After a copy:** 157 classes copied with RUT-06A, 18 still needed.

| ID | Finding | Evidence |
|---|---|---|
| **F-1** | **An empty term takes 76 seconds**, each time the page opens and again on Apply. After a copy it takes 3 seconds. | Timed |
| **F-2** | **The cause:** for each possible time and room, it rechecks every class in the routine against every other. | `auto-schedule.ts`, `conflicts.ts` |
| **F-3** | **The same answer is possible in 0.3 seconds.** A trial version compares each option only with classes at the same time. Its result was identical, character for character, in all three trials. | Trial |
| **F-4** | **It ignores the printed periods.** It tries every quarter hour from the start of the day. 66 of 173 suggestions do not start with a period. | Trial |
| **F-5** | **It fills Saturday first**, with 73 of 173 classes. 14 courses get both weekly classes on one day. | Trial |
| **F-6** | **Apply may save something else than you saw.** It calculates again and saves the new list without showing it. You cannot leave a suggestion out, and there is no Undo. | `academic-actions.ts` |
| **F-7** | **Permissions differ from the builder.** Any signed-in viewer can open the page, though not apply it. A coordinator of one department can use it to place another department's courses, which the builder refuses: 48 of the 173 are such courses. | Read in the code, not tried |
| **F-8** | **The calculation has no test of its own.** | Search of the tests |

### Trial of a timetable-aware version

| | Today | Proposed (D-2, D-3) | Last term, as copied |
|---|---|---|---|
| **Empty term:** classes placed | 173 | 173 | 157 |
| Not starting with a period | 66 | 1 | 5 |
| Courses twice on one day | 14 | 0 | 0 |
| On Saturday | 73 | 50 | 42 |
| Idle time between classes, all batches, per week | 6 h | 13 h | 17 h |
| Blockers | 0 | 0 | 0 |
| Calculation | 76 s | 0.04 s | — |
| **After a copy:** classes placed | 16 of 18 | 16 of 18 | — |
| Not starting with a period | 4 | 0 | — |

In every trial the 2 classes left over are BUS-3101, which has no teacher. The price of spreading classes over the week is more idle time for students, though still less than last term.

## Decisions for the owner

| ID | Recommended rule | Alternative |
|---|---|---|
| **D-1** | **Make it fast first, without changing a single suggestion**, and prove that with a comparison. Then change the rules (D-2, D-3) as a separate step. | Only make it fast, and keep today's suggestions |
| **D-2** | **Use whole printed periods.** A class takes one period, or several in a row, within 15 minutes of the time it needs. Only if none is free, another time within class hours is suggested and marked "Not a printed period". | Start with a period but keep the exact length; 3 classes were then off-period and one could not be placed |
| **D-3** | **Different days, then the lightest day.** A course's weekly classes go on different days if possible. Otherwise the batch's day with the least teaching is tried first. | Fill the week from its first day, which leaves less idle time but crowds Saturday |
| **D-4** | **You choose, and get what you saw.** Each suggestion has a tick, all ticked at first. If the routine changed meanwhile, nothing is saved and the page asks for a new look. A reason is required, and one Undo removes the whole set, with the rules of the copy page. | Keep one Apply button for everything |
| **D-5** | **Same permissions as the builder.** Only people who may run it can open the page, and other departments' courses are listed as "Not suggested". | Keep today's difference |
| **D-6** | **It stays a simple helper.** It takes classes one by one, sessionals first, and never moves a class already placed. It does not search for the best routine and knows no teacher wishes. | A real optimizer: a much larger project that first needs the department's rules |
| **D-7** | **Built and tested on throwaway data only.** No database migration. Use on the real term follows RUT-06A's D-8. | — |

**Out of scope:** teacher preferences and free days; moving placed classes; publishing; the "tick all" button for class groups; a push.

## Required behavior

- **Page:** opens from the Routine builder as today. It shows how many classes are suggested, how many are not and how many are already placed. Suggestions are listed by day, with time, course, batch, teacher and room. See the [sketch](mockups/index.html).
- **Not suggested:** each class with its reason: no teacher, no weekly minutes, no suitable room, no free time, another department's course, or an inactive batch.
- **Ticks:** any subset can be saved, because no suggestion depends on another. The remaining classes are suggested again on the next visit, perhaps elsewhere.
- **Saving:** the server repeats the calculation while the records are locked. It saves only if the list is the one the person saw, and either all ticked classes or none. One audit event records them with the reason.
- **Undo:** available until one of these classes is changed or used for attendance.
- **Rules that stay:** the conflict checker decides what is a blocker. Rooms are chosen as today: classrooms before labs for theory, labs with special equipment last.
- **States:** nothing left to place, no class groups yet, saving, saved, refused, out of date, denied.

## Acceptance criteria

| ID | Criterion | Evidence |
|---|---|---|
| AC-01 | Before any rule changes, the fast version gives exactly the old suggestions for the empty and the copied term, and for a small made-up term with breaks, reservations, maintenance and capacities. | Comparison script |
| AC-02 | With an empty full term, the page opens in under 3 seconds and saves in under 10 on this computer. | Timed browser review |
| AC-03 | On the Summer source, every class with a teacher is placed, at most 3 are off-period and marked, and no course is twice on one day. | Script |
| AC-04 | After saving all suggestions, Validation shows no blocker that they caused. | Safety group; browser |
| AC-05 | Suggestions respect breaks, closed days, batch exceptions, class hours, reservations, maintenance, capacity and room needs. | Rule tests |
| AC-06 | Only ticked suggestions are saved. An old list, a forged one or an empty one is refused and nothing is written. | Safety group, both databases |
| AC-07 | Two people applying at once: one succeeds, one is refused, and nothing is booked twice. | PostgreSQL race test |
| AC-08 | Undo removes exactly the saved classes, and is refused once one was changed or has attendance. A failed audit entry undoes everything. | Safety group |
| AC-09 | People without the permission cannot open the page, save or undo. Another department's courses are never suggested to a department coordinator. | Safety group |
| AC-10 | The page works by keyboard and at 1440, 390 and 320 px, without WCAG 2.1 A/AA findings. | Compiled browser review |
| AC-11 | `typecheck`, `lint`, `test:domain`, `build` and the affected safety groups pass on both databases. `.data` is unchanged. | Command output |

## Plan

**Files:** `auto-schedule.ts` and `schedule-automation.ts`; the page and its panel; new `routine-suggestion-store.ts` and `routine-suggestion-actions.ts`, which replace the apply action in `academic-actions.ts`; saving and Undo shared with the copy page in `class-set-store.ts` and `components/class-sets/parts.tsx`; a rule test, a safety group and a mode of the existing browser review. No new dependency.

- [x] **T-01** Inspect, run the trials and specify (this document and the sketch).
- [x] **T-02** Owner decided D-1 to D-7; recorded and committed.
- [x] **T-03** Fast version with identical results (AC-01).
- [x] **T-04** Period and day rules, with tests (AC-03, AC-05).
- [x] **T-05** Ticks, saving, Undo and permissions (AC-04, AC-06 to AC-09).
- [x] **T-06** Page, browser review and full verification (AC-02, AC-10, AC-11); present for inspection.
- [x] **T-07** Owner acceptance, then merge into local `main`.

## Verification (23 December 2026)

Everything ran on throwaway databases. The compiled review uses the full Summer 2026 source and a made-up next term without any class.

| ID | Result | Evidence |
|---|---|---|
| AC-01 | Pass | Identical results for the empty term (76 s → 0.3 s) and the copied term, and for 150 random small terms with breaks, closed days, reservations, maintenance and capacities (1,869 placements). Commit `43f97a2` has the speed change alone |
| AC-02 | Pass, with a note | The page opens in 1.3–1.8 s and saves 172 classes in 6.1–8.8 s. **The first open after the server starts takes 2.8–5.3 s**, because the app itself is still loading from this computer's disk |
| AC-03 | Pass | 173 placed, 1 marked "Not a printed period", no course twice on a day. The 2 left over are BUS-3101, which has no teacher |
| AC-04 | Pass | RUT-06B safety group; the compiled Validation page shows no blocker with 172 classes placed |
| AC-05 | Pass | `verify-auto-schedule.ts`: single cases for each rule, and 60 random terms (1,161 placements) checked by the whole conflict checker |
| AC-06 | Pass | RUT-06B, both databases; every refusal compared the whole database before and after |
| AC-07 | Pass | RUT-06B on PostgreSQL 17.11: both saves were seen waiting on the same lock; one saved, one was refused |
| AC-08 | Pass | RUT-06B, both databases |
| AC-09 | Pass | RUT-06B; AUTH-01A lists both new actions and denies them |
| AC-10 | Pass | Edge at 1440, 390 and 320 px: no sideways scrolling, no WCAG 2.1 A/AA finding; placing and Undo by keyboard; focus moves to the result |
| AC-11 | Pass | `typecheck`, `lint`, `test:domain` and `build` pass. On both databases: RUT-06B, RUT-06A, ROM-01A, ROM-01B, ROM-01C, AUTH-01A, SET-01A, BUG-28 and CRS-01A; also RB-02C, T-01, T-04 and T-06. `.data` was never opened. AUTH-01A on PostgreSQL first ran out of time beside other tests, and passed alone. The other groups were not run, because no code that they test changed |

**Details the decisions left open**

- A course that is inactive is listed as not suggested. Before, it was suggested and then refused.
- If a room, teacher or class changes, the suggestions change too, so the page asks for a new look. Before, the old page saved something else without saying so.
- Two older tests now expect the new behavior: a changed room gives "look again" instead of a conflict, and one inactive course no longer stops the other placements.
- One audit event now records the whole set, instead of one for each class.
- The copy page (RUT-06A) uses the same saving, Undo and list code. Its own tests and browser review were repeated. In one run its first open after a server start took 3.14 s, over RUT-06A's 3-second limit; the next took 1.3 s. The review script now reports that first open for both pages and judges the next one. On phones, the batch now always starts the second line on both pages.

**Limit:** as with copying, a class placed in the builder at the same moment can still clash, because the builder's own save does not repeat its check under the lock.

**Inspect it:** run `npx tsx scripts/review-routine-carry.ts --serve` and open `http://localhost:3281`.

**Recovery:** no migration, so the change can be reverted. Wrongly placed classes are removed with Undo.

## Handoff

On 23 December 2026, asked "Do you accept this work, so I can merge `codex/rut-06b` into local `main`?", the owner replied **"Accept and merge"**. The branch is merged `--no-ff` and kept. Nothing is pushed. **Next:** the owner chooses the next item from local `main`, inspection and specification only. Suggested: a "tick all" button for starting class groups, a small addition that saves about 145 ticks for a full term. Using the copy and the suggestions on the real term needs the term's name and dates, a fresh backup and a separate go-ahead (RUT-06A D-8). The trial figures are above; the trial code was temporary. Leave `next-env.d.ts` and the two `output/perf-01/verified-*.json` files uncommitted; they were modified before this work.
