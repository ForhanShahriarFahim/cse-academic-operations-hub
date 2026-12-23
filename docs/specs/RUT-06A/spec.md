# RUT-06A — start the next term's class times from an earlier term

Combined specification, sole checklist, verification record and handoff.

Issue: none on GitHub yet. Follows [RUT-03](../RUT-03/spec.md), which closed the Summer 2026 routine and suggested this item.
Status: **Accepted on 23 December 2026 and merged into local `main`.** Not pushed or used on the real data.
Updated: 23 December 2026 (Asia/Dhaka)
Branch / base: `codex/rut-06a` from local `main` (`3d1f7cc`); one checkout/writer, no additional worktrees.

## Authorization

On 23 December 2026 the owner said **"Go for the next task."** The [brief](../../PROJECT_BRIEF.md) named this item, "inspection and specification only". That covers this document, the [screen sketch](mockups/index.html) and a trial on a throwaway database. It does not cover code or any change to the real database.

The same day, asked "Do you approve D-1 to D-8 as written, so I can build the page for copying class times and test it on throwaway databases only?", the owner answered **"Approve as written"**. That approves D-1 to D-8 and permits T-03 to T-06 on throwaway databases. It does not permit use on the real data (D-8), a merge or a push.

## Problem

The portal can create a new term, move the batches up and start their courses and class groups from an earlier term. The new term then has no class times. Someone must place about 180 weekly classes again, although most may be the same as last term.

## Inspected facts (23 December 2026)

From the code, and from a trial that prepared a new term from the Summer 2026 source using the portal's own actions. The trial ran on a throwaway database, since deleted. **The real database was not opened.**

| ID | Finding | Evidence |
|---|---|---|
| **F-1** | **Preparation works up to the class groups.** 16 cohorts placed, 156 course offerings and 103 class groups created, and the term activated, each in a few seconds. | Trial |
| **F-2** | **49 of the 152 class groups are not carried over.** 48 have students from other departments, and 7 have an unknown teacher code (SI, AS, MNI, HUH); 6 have both. Those 48 groups hold 60 of the 183 weekly classes. | Trial; `class-group-start-store.ts` |
| **F-3** | **The new term starts with 0 class times.** | Trial |
| **F-4** | **The Routine builder shows only the active term.** Times cannot be placed while the new term is a draft. | `data.ts`, `term-scope.ts` |
| **F-5** | **A "Suggested placements" tool exists, but does not fit a whole term.** RUT-03 did not mention it. It calculates whenever its page opens. With 103 groups it had not finished after 70 seconds; 55 groups took 17 seconds and 20 took 2. It also fills Saturday first: 46 of 65 classes. | Trial; `auto-schedule.ts` |
| **F-6** | **Last term's times mostly fit.** See the next table. | Trial; conflict checker |
| **F-7** | **Batches in semester 8 cannot be marked graduated during preparation** while the old term is active. They must be set to **Hold**, and graduated after the new term is activated. The first part was seen in the trial, the second is read from the code. | Trial; `batch-store.ts` |
| **F-8** | **The two new batches in semester 1 are not created by the preparation.** They must be added first, or their courses and groups have nowhere to go. | Trial |

### What happens to the 183 weekly classes under D-1 to D-5

| Classes | Result |
|---|---|
| **150** | Can be copied; the conflict checker reports no blocker among them |
| **21** | Need a choice: 9 pairs share a room at the same time, and 3 classes need a room of another type. One class of each pair can still be copied |
| **4** | Placed by hand: the HSC-25B classes that the import moved to Tuesday without a recorded approval (RUT-03 F-2) |
| **8** | Placed by hand: their 7 groups have an unknown teacher code |

These numbers describe the Summer 2026 import. They assume that every batch moves up one semester, that both new batches exist, and that no room reservation of another department is carried over. The real result depends on the teachers and rooms at that time.

## Decisions for the owner

| ID | Recommended rule | Alternative |
|---|---|---|
| **D-1** | **Start from the earlier term's class times and correct what changed.** This is right if the department also builds a new routine from the last one. | If a new routine document already exists, tell me: importing it may be better, and I would look at its layout first. Or place every class by hand |
| **D-2** | **Copy only into the active term**, because the builder shows only that term (F-4). Summer 2026 is over, so activating the next term first costs nothing. | Also copy into a draft term. Nobody could see or correct the times until activation |
| **D-3** | **Let a group with students from other departments be carried over, with a tick for each group** that confirms they still attend. The label is copied; the number of students starts as unknown. This changes a rule of [CRS-01D](../CRS-01D/spec.md), and is what brings the number from 103 to 145 groups. | Keep the rule, and create those 42 groups by hand |
| **D-4** | **Copy the day, the exact times and the room, and use the new group's teachers.** A class whose teachers changed is marked. Classes recorded as exceptions, and start or end dates, are not copied. | Copy last term's teachers too |
| **D-5** | **The portal never chooses between two clashing classes.** Neither is ticked. You tick one, or leave both for the builder. Saving is refused if any blocker remains, and it saves all ticked classes or none. | Copy the clashing classes too and correct them later. The routine would then start with blockers |
| **D-6** | **One Undo for the whole copy**, offered until any copied class is changed or used for attendance. | No undo; delete classes one by one |
| **D-7** | **Repair Suggested placements separately, as the next item** (F-5). It would then fill the few classes that remain. | Include it here; a larger delivery |
| **D-8** | **Using it on your real data is a separate step** with its own go-ahead. It needs the term's name and dates, a fresh backup, and the [open questions](../RUT-03/question-sheet.html) on teachers and rooms where they matter. | — |

**Out of scope:** reading a new routine document; choosing times or rooms automatically; approving and publishing; the real term; a push; database migrations (none is expected).

## Required behavior

**Class groups.** On **Start class groups from a previous term**, a group whose only problem is its outside audience can be ticked. It shows the label, for example "CSE+EEE+CE", and needs its own confirmation. Every other reason for manual review stays.

**New page: "Copy class times from an earlier term"**, opened from the Routine builder and the class-group list. See the [sketch](mockups/index.html).

- The earlier term is chosen as on the class-group page. The default is the term that this one was prepared from.
- A class is matched through its group: same course, and the same cohorts by stream and semester. The match that already exists for class groups is reused.
- Classes appear in three parts: **Needs your choice**, **Ready to copy** (ticked, by day), and **Not copied**, each with its reason.
- A class cannot be ticked when its group has no match or no teacher; when a teacher or room is inactive; when the room is unsuitable, under maintenance or reserved; when it falls outside class hours or in a break; when it was an exception; or when the group already has that class or all its weekly classes.
- Ticking a class rechecks the selection. A clash names both classes, the day and the time.
- A reason is required. One audit event records the person, both terms, the reason and every class copied.
- After saving, the page shows how many were copied and how many remain, with a link to the builder and **Undo**. Opening the page again offers only what is still missing.

**Permission:** `manage_routine`, as in the builder. Others get the usual denied page, and a direct request changes nothing.

**Safety:** the server repeats the match and the conflict check while the records are locked. If anything changed since the page was opened, nothing is saved and the page asks for a new review. The earlier term, its attendance and its publications are never changed.

**States:** no earlier term, no class groups yet, nothing left to copy, a term that is not active, saving, saved, refused, and out of date.

## Acceptance criteria

| ID | Criterion | Evidence |
|---|---|---|
| AC-01 | A group whose only problem is its outside audience can be started after its own confirmation, with the label kept and the count unknown. Without the confirmation it is refused. | Safety group, both databases |
| AC-02 | On the Summer 2026 source, the page gives the numbers in the table above, or each difference is explained. | Script on a disposable database |
| AC-03 | Copied classes have the same day, minutes and rooms as before, and the new group's teachers. | Safety group |
| AC-04 | After copying the 150 ready classes, Validation shows no blocker that the copy caused. | Safety group; browser |
| AC-05 | A selection with a clash, an unsuitable or closed room, or an inactive teacher is refused, and nothing is written. | Safety group |
| AC-06 | Two people copying at the same time cannot create a class twice or book a room twice. | PostgreSQL race test |
| AC-07 | A failed audit entry undoes the whole copy. The earlier term's records are identical before and after. | Safety group |
| AC-08 | Undo removes exactly the copied classes, and is refused once one was changed or has attendance. | Safety group |
| AC-09 | Roles without `manage_routine` cannot open the page or save. The permission checks cover the new page and actions. | Safety group |
| AC-10 | With a whole term, the page opens in under 3 seconds and saves in under 10 on this computer. | Timed browser review |
| AC-11 | The page works by keyboard, at 1440, 390 and 320 px without sideways page scrolling, and without WCAG 2.1 A/AA findings. | Compiled browser review |
| AC-12 | `typecheck`, `lint`, `test:domain`, `build` and the affected safety groups pass on both databases. `.data` is unchanged. | Command output; file list |

## Plan

**Files:** a database-free `routine-carry.ts` for matching and grouping, with a check script; a store and a server action; the page and its form; `class-group-start-store.ts` and its form (D-3); links from the builder and the group list; the permission list; one safety group; one browser review script. The conflict checker, room locks and room checks are reused, not copied. The separate overlap check of [RB-02C](../RB-02C/spec.md) is not needed: the save builds the whole review again under its locks and runs the conflict checker on the result. No new dependency.

- [x] **T-01** Inspect, run the trial and specify (this document and the sketch).
- [x] **T-02** Owner decided D-1 to D-8; recorded and committed.
- [x] **T-03** Class groups with an outside audience (AC-01).
- [x] **T-04** Matching, conflict check and saving, with Undo (AC-02 to AC-09).
- [x] **T-05** Page, links and states (AC-10, AC-11).
- [x] **T-06** Full verification (AC-12); present for inspection.
- [x] **T-07** Owner acceptance, then merge into local `main`.

## Verification (23 December 2026)

Everything ran on throwaway databases. The compiled review uses the full Summer 2026 source and a made-up next term.

| ID | Result | Evidence |
|---|---|---|
| AC-01 | Pass | Safety groups CRS-01D and RUT-06A, both databases; the confirmation also in Edge at 390 px |
| AC-02 | Pass, one difference explained | 145 groups started, 42 of them with outside students. **148 classes are ready, not 150**: BUS-3101 has two weekly classes and no named teacher, and a class without a teacher is not copied. The 21, 4 and 8 are as predicted |
| AC-03 | Pass | RUT-06A, both databases. If a group kept its teachers, each class keeps its own share of them |
| AC-04 | Pass | RUT-06A; after copying 149 classes, the compiled Validation page shows 0 blocking conflicts |
| AC-05 | Pass | RUT-06A: every refusal compared the whole database before and after |
| AC-06 | Pass | RUT-06A on PostgreSQL 17.11: both copies were seen waiting on the same lock; one saved, one was refused |
| AC-07 | Pass | RUT-06A, both databases |
| AC-08 | Pass | RUT-06A, both databases; Undo by keyboard in Edge |
| AC-09 | Pass | RUT-06A; AUTH-01A lists both new actions and denies them |
| AC-10 | Pass | First open 2.6–2.8 s, later 1.2–1.4 s; saving 5.7–7.4 s; Undo about 1–1.6 s. The computer was short of memory and partly running other tests |
| AC-11 | Pass | Edge at 1440, 390 and 320 px: no sideways scrolling, no WCAG 2.1 A/AA finding; copy and Undo by keyboard; focus moves to the result |
| AC-12 | Pass | `typecheck`, `lint`, `test:domain` and `build` pass. Safety groups pass on both databases: RUT-06A, CRS-01C, CRS-01D, RB-02C, AUTH-01A; also T-01, T-03, T-04 and T-06. `.data` was never opened. The other groups were not run, because no code that they test changed |

**Details the decisions left open**

- The printed time label (4 classes, such as "10:00–11:15 AM*") is not copied; the exact times are.
- A coordinator of one department sees the courses of another department as "not copied", because the builder does not let them schedule those either.
- If a group needs fewer classes than last term, its classes become a choice with a limit.
- A dated change recorded for a copied class also ends Undo.
- Ticking the groups on the class-group page is still one by one, as before.

**Limits**

- Two people copying at once is safe. If someone places a single class in the **builder** at the same moment as a copy, the builder's own save does not repeat its clash check under the lock. That was so before this work; Validation would show the clash.
- The portal has no `favicon.ico`, so browsers log one missing file. Also not new.

**Inspect it:** run `npx tsx scripts/review-routine-carry.ts --serve` and open `http://localhost:3281`.

**Recovery:** no migration, so the change can be reverted. A wrong copy is removed with Undo, or from the backup taken before real use (D-8).

## Handoff

On 23 December 2026, asked "Do you accept this work, so I can merge `codex/rut-06a` into local `main`?", the owner replied **"Accept and merge"**. The branch is merged `--no-ff` and kept. Nothing is pushed. **Next:** the owner chooses the next item from local `main`, inspection and specification only. Suggested: repair Suggested placements, which is too slow for a whole term (F-5, D-7). Using the copy on the real term needs the term's name and dates, a fresh backup and a separate go-ahead (D-8). Leave `next-env.d.ts` and the two `output/perf-01/verified-*.json` files uncommitted; they were modified before this work.
