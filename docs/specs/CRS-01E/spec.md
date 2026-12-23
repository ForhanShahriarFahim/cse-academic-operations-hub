# CRS-01E — tick class groups together

Combined specification, sole checklist, verification record and handoff.

Issue: none on GitHub yet. Follows [CRS-01D](../CRS-01D/spec.md) and [RUT-06A](../RUT-06A/spec.md) D-3.
Status: **Accepted on 23 December 2026 and merged into local `main`.** Not pushed or used on the real data.
Updated: 23 December 2026 (Asia/Dhaka)
Branch / base: `codex/crs-01e` from local `main` (`0923905`); one checkout/writer, no additional worktrees.

## Authorization

On 23 December 2026, asked "Shall I write the short specification for the "tick all" button?", the owner said **"Write the specification"**. That covers this document, the [screen sketch](mockups/index.html) and counting on throwaway data. It does not cover code or any change to the real database.

The same day, asked "Do you approve D-1 to D-5 as written, so I can build this and test it on throwaway databases only?", the owner answered **"Approve as written"**. That approves D-1 to D-5 and permits T-03 and T-04 on throwaway databases. It does not permit use on the real data, a merge or a push.

## Problem

**Start class groups from a previous term** has no way to tick several groups at once. A full term takes 187 single ticks.

## Inspected facts (23 December 2026)

Counted on the Summer 2026 source with a made-up next term, on throwaway data since deleted.

| ID | Finding |
|---|---|
| **F-1** | **152 groups are listed in one long list**, by course code. Those that can and cannot be started are mixed. |
| **F-2** | **187 ticks:** 145 groups, and a second tick for each of the 42 with students from other departments. |
| **F-3** | **101 groups need no special attention.** They have a teacher and no outside students. |
| **F-4** | **3 groups that can be started have no teacher:** two thesis groups and BUS-3101, which also has outside students. CRS-01D asks that a group without a teacher is ticked on purpose. |
| **F-5** | **7 groups need manual review**, because their teacher code is unknown. |
| **F-6** | **The workload list hides what matters.** With everything ticked it names 36 teachers. 10 are above their advisory limit, but they are not listed first. |
| **F-7** | **The term's offerings page already has "Tick all"** for each batch, and the two routine pages have it for each day. |

## Decisions for the owner

| ID | Recommended rule | Alternative |
|---|---|---|
| **D-1** | **Four lists instead of one:** Ready, Students from other departments, No teacher yet, and Not available here (already started, or needs manual review). | Keep one list and add a button above it |
| **D-2** | **"Tick all" only for the Ready list.** Nothing is ticked when the page opens, as today. | Tick them all from the start |
| **D-3** | **One tick instead of two for a group with outside students.** The tick itself says "CSE+EEE+CE students still attend". Each of the 42 stays a separate decision, so there is no "Tick all" here. This keeps the rule you approved in RUT-06A. | Add "Tick all" here too: faster, but nobody then confirms each group |
| **D-4** | **Shorter rows, and the overloaded teachers first.** Each group takes two lines with the same facts as now: batches, teachers with units, and weekly need. Teachers above their limit lead the workload list. | Leave the rows and the list as they are |
| **D-5** | **The page only.** What is saved, the checks, the permissions and the history stay the same. No migration. Tested on throwaway data; the real term follows RUT-06A's D-8. | — |

With D-1 to D-3, a full term takes about **45 actions instead of 187**: one "Tick all", 42 confirmations and 2 thesis groups.

**Out of scope:** editing a group on this page; matching rules; the offerings page; a push.

## Required behavior

- Each list shows its number of groups. An empty list is not shown.
- **Tick all** changes to **Untick all** when every group in the list is ticked. Single groups can still be unticked.
- The selection counts, the workload totals and the "above advisory limit" notes follow every tick, as today.
- A group with outside students is sent with its confirmation, which the server still requires.
- A group without a teacher says "No teacher yet" and is never included in "Tick all".
- An out-of-date page is refused as today: nothing is saved, the selection is cleared and a reload is offered.
- Everything works by keyboard, and at 1440, 390 and 320 px.

## Acceptance criteria

| ID | Criterion | Evidence |
|---|---|---|
| AC-01 | On the Summer source the lists hold 101, 42, 2 and 7 groups, and nothing is ticked at first. | Compiled browser review |
| AC-02 | "Tick all" ticks exactly the 101, and "Untick all" clears them. The counts and workload totals match. | Compiled browser review |
| AC-03 | One "Tick all", 42 ticks and 2 ticks start 145 groups with 42 outside names, the same as the two-tick form does. | Browser review; stored records |
| AC-04 | The server still refuses a group with outside students that has no confirmation. | Existing safety group CRS-01D, both databases |
| AC-05 | Each row shows the same facts as before: earlier and new batches, teachers and units, weekly need, and any problem. | Comparison in the browser |
| AC-06 | Teachers above their limit come first in the workload list. | Browser review |
| AC-07 | Keyboard use, the three widths, and no WCAG 2.1 A/AA finding. | Compiled browser review |
| AC-08 | `typecheck`, `lint`, `test:domain` and `build` pass. `.data` is unchanged. | Command output |

## Plan

**Files:** `class-group-start-form.tsx`, one line of the page, the `--groups` mode of `review-routine-carry.ts`, and the older `review-class-groups-browser.cjs`, which used the old button. No server change.

- [x] **T-01** Inspect, count and specify (this document and the sketch).
- [x] **T-02** Owner decided D-1 to D-5; recorded and committed.
- [x] **T-03** Build the lists, ticks and rows (AC-01 to AC-06).
- [x] **T-04** Browser review and checks (AC-07, AC-08); present for inspection.
- [x] **T-05** Owner acceptance, then merge into local `main`.

## Verification (23 December 2026)

Everything ran on throwaway databases, with the full Summer 2026 source and a made-up next term in the compiled app.

| ID | Result | Evidence |
|---|---|---|
| AC-01 | Pass | The lists hold 101, 42, 2 and 7 groups, with nothing ticked |
| AC-02 | Pass | "Tick all 101" and "Untick all 101" by keyboard; the count and workload follow |
| AC-03 | Pass | 145 groups ticked in 45 actions and started together; the group list then shows 42 outside names with an unknown count, and every teacher carried |
| AC-04 | Pass | CRS-01D safety group, both databases |
| AC-05 | Pass | Each row shows the batches now and before, teachers with units and crediting, weekly need, and any problem or later change |
| AC-06 | Pass | With the 101 ticked, 8 teachers are above their limit and come first |
| AC-07 | Pass | Edge at 1440, 390 and 320 px: no sideways scrolling, no WCAG 2.1 A/AA finding; ticking and starting by keyboard |
| AC-08 | Pass | `typecheck`, `lint`, `test:domain` and `build` pass. Safety groups: CRS-01D on both databases, CRS-01C on PGlite, and T-01. The older class-group start review passes too. `.data` was never opened. The other groups were not run, because no server code changed |

An out-of-date page is still refused, with nothing saved and the ticks cleared.

**Details the decisions left open**

- "Not available here" folds its two lists: groups that need manual review, and groups that were already started. A third one names groups of this term that have no earlier match, as before.
- Projected totals of teachers within their limit stay in view while there are at most eight, and fold when there are more. The older review script showed that folding them always would hide the total of a single ticked group.
- On a computer, the selection and the Start button stay beside the list while it scrolls. On a phone they are at the end, as before.

**Inspect it:** run `npx tsx scripts/review-routine-carry.ts --serve-groups` and open `http://localhost:3281`.

**Recovery:** a page change only, so it can be reverted.

## Handoff

On 23 December 2026, asked "Do you accept this work, so I can merge `codex/crs-01e` into local `main`?", the owner replied **"Accept and merge"**. The branch is merged `--no-ff` and kept. Nothing is pushed. **Next:** the portal's own steps for preparing a term are ready. The suggested item is the real next term: it needs the term's name and dates, a fresh backup and a separate go-ahead (RUT-06A D-8). Otherwise the owner chooses another item, inspection and specification only. Leave `next-env.d.ts` and the two `output/perf-01/verified-*.json` files uncommitted; they were modified before this work.
