# CON-01 — enter the routine's contacts

Combined specification, sole checklist, verification record and handoff.

Issue: none on GitHub yet. Follows [TERM-01](../TERM-01/spec.md) D-6 and [AUTH-01A](../AUTH-01A/spec.md) D-4.
Status: **Accepted on 24 December 2026 and merged into local `main`.** Not pushed or used on the real data.
Updated: 24 December 2026 (Asia/Dhaka)
Branch / base: `codex/con-01` from local `main` (`b312cde`); one checkout/writer, no additional worktrees.

## Authorization

On 23 December 2026 the owner said "Go for the next task." The real next term waits for the owner's [fact sheet](../TERM-01/fact-sheet.html), so this is the next item that can proceed. It covers this document, the [screen sketch](mockups/index.html) and a trial on throwaway data. It does not cover code or any use of the real data.

The same day, asked "Do you approve D-1 to D-7 as written, so I can build the Routine contacts page on `codex/con-01` and test it on made-up data only?", the owner answered **"Approve as written"**. That approves D-1 to D-7 and permits T-03 to T-05 on made-up data. It does not permit use on the real data, a merge or a push.

## Problem

The last page of the official routine lists each batch's class representative and the contacts for any query. A new term starts with none, and no screen can add or correct one. The routine can be published without them, and nobody is told.

## Inspected facts (23 December 2026)

From the code, and a trial that prepared a made-up next term from the Summer 2026 source on a throwaway copy.

| ID | Finding |
|---|---|
| **F-1** | **Only the Summer import can create contacts.** The one existing control, on Publications, hides or shows a mobile number. |
| **F-2** | **A routine without any contact is accepted for approval.** The page shows "0 class representatives", but gives no warning. |
| **F-3** | **A batch without an entry disappears from the printed page.** "Not listed" is printed only when an empty entry exists, as for Diploma 23 in Summer 2026. |
| **F-4** | **An entry for a batch that has left the term would still be printed.** The trial printed one for a graduated batch. No such entry exists in the Summer source. |
| **F-5** | **Most entries can be reused.** 13 of the new term's 16 batches had a named representative in Summer 2026, and there were 3 query contacts. |
| **F-6** | **Changing a contact changes the routine's content.** A routine that was already submitted must then be submitted again. |
| **F-7** | **Your approval to publish mobiles names Summer 2026 only** ([D-02](../../decisions/INSTITUTIONAL_DECISIONS.md#d-02--public-contact-scope)). Later terms need your answer. In the code, a new entry's mobile is public unless someone hides it. |

## Decisions for the owner

| ID | Recommended rule | Alternative |
|---|---|---|
| **D-1** | **One page, "Routine contacts"**, opened from Publications and the routine preview. It lists every batch of the active term and the query contacts, with one Save. People who may edit the routine can use it. | Separate pages for the two lists |
| **D-2** | **A button fills empty rows from the earlier term.** You check and correct the names. Nothing is saved until Save. | Copy them automatically when the term starts: faster, but old names could be printed unnoticed |
| **D-3** | **Publishing mobiles is allowed in later terms too, person by person.** A "Print mobile" tick decides. Filled-in people keep their earlier setting. For a new or replaced person it starts unticked, and you tick it when they agree. | Start ticked for everyone, as the code does now; or never print students' mobiles |
| **D-4** | **Missing entries give a warning, not a stop.** Publications names the batches without a representative, and says if there is no query contact. The approver sees it too. | Refuse the submission until every batch has one |
| **D-5** | **The printed page lists exactly the batches of the term.** A batch without a name reads "Not listed", and a batch that has left is not printed. This corrects F-3 and F-4. | Leave the printed page as it is |
| **D-6** | **The history keeps names, but never numbers.** It records only that a mobile changed, as for teachers. | — |
| **D-7** | **No migration, and made-up data only.** Entering the real contacts is part of the real term (TERM-01), after its own go-ahead. | — |

**Out of scope:** teachers' contacts, which have their own page; email addresses of query contacts, which are never published; choosing representatives from the student list; earlier terms and published versions; a push.

## Required behavior

- A name needs no mobile, but a mobile needs a name. A query contact needs a name, a role and a mobile.
- Mobiles follow the rule used for teachers: digits, spaces, + and -, up to 30 characters.
- Clearing a representative's name removes the entry. No empty entry is stored, because it would block deleting a draft batch.
- When a name is replaced, its tick is cleared. Correcting a spelling clears it too, so the page says so.
- Query contacts can be added, removed and put in order. They print in that order.
- **Fill in** changes only empty rows, and only batches that are in this term. Without an earlier term that has contacts, the button is not shown.
- If someone else saved first, nothing is saved. What was typed stays, and the page offers to reload.
- A save writes everything or nothing. Saving without a change writes nothing.
- If a routine is awaiting approval or publication, the page says that a change means submitting it again.
- The hide/show list on Publications is replaced by the warning and a link.
- Someone without the right to edit the routine is refused by the page and by the server.

## Acceptance criteria

| ID | Criterion | Evidence |
|---|---|---|
| AC-01 | On the trial term the page lists 16 batches. Fill in gives 13 representatives and 3 contacts, and nothing is stored before Save. | Compiled browser review |
| AC-02 | Adding, correcting, replacing, removing and ordering are stored and printed as described. | Safety group, both databases; browser |
| AC-03 | Each rule for names and mobiles is refused beside its field, with nothing saved and the typing kept. | Domain test; browser |
| AC-04 | Two people saving at once: the second is refused, and no entry is lost or doubled. | Safety group; real race on PostgreSQL |
| AC-05 | A mobile is public only when ticked. A new or replaced person starts unticked, and an earlier "hidden" is kept. | Domain test; safety group |
| AC-06 | The printed page has a line for each of the 16 batches, and none for a batch that has left. The draft, the published page and the print agree. | Domain test; browser; print |
| AC-07 | Publications warns the submitter and the approver, and the submission still works. A change after submission needs a new one. | Safety group; browser |
| AC-08 | The history holds no mobile number. | Safety group |
| AC-09 | People without the right are refused with nothing written, and a page left open on an older term is refused. | AUTH-01A and T-04 groups, extended |
| AC-10 | Versions already published look exactly as before. | Existing publication groups |
| AC-11 | The page works by keyboard and at 1440, 390 and 320 px, with no WCAG 2.1 A/AA finding. | Compiled browser review |
| AC-12 | `typecheck`, `lint`, `test:domain` and `build` pass. `.data` is unchanged. | Command output |

## Plan

**Files:** a new page `routine/contacts` with its form; new `routine-contacts.ts` (rules), store and action files; `routine-publication.ts`, `public-contacts.ts` and `data.ts` for D-5; the Publications page and request panel; the old opt-out control and its action are removed, with their test callers moved to the new action; one new safety group and one review script. No migration, no new dependency.

- [x] **T-01** Inspect, try on throwaway data, and specify (this document and the sketch).
- [x] **T-02** Owner decided D-1 to D-7; recorded and committed.
- [x] **T-03** Rules, store and action, with tests (AC-02 to AC-05, AC-08, AC-09).
- [x] **T-04** Page, printed page and Publications warning (AC-01, AC-06, AC-07, AC-10).
- [x] **T-05** Browser and print review, and all checks (AC-11, AC-12); present for inspection.
- [x] **T-06** Owner acceptance, then merge into local `main`.

## Verification (23 December 2026)

On commit `773ec7f`, with made-up data only. The real database was not opened; its files have the same dates as on 19 December.

| ID | Result | Evidence |
|---|---|---|
| AC-01 | Pass | Edge: 16 batches; Fill in gives 13 and 3; a reload shows that nothing was stored |
| AC-02 | Pass | CON-01 group, both databases; browser |
| AC-03 | Pass | Domain test; browser: the message is beside the field, the typing stays, and the first marked field gets the focus |
| AC-04 | Pass | CON-01 group: of two saves started together, one is refused, also with separate PostgreSQL connections |
| AC-05 | Pass | Domain test; CON-01 group; browser: replacing a name clears the tick |
| AC-06 | Pass, after a correction | See below. Edge and the A4 print: 16 lines in order, "Not listed" twice, and "—" for an unticked mobile |
| AC-07 | Pass | CON-01 group: the approver sees the same warning; browser |
| AC-08 | Pass | CON-01 group: no number in any history entry |
| AC-09 | Pass | CON-01 and AUTH-01A groups, both databases; T-04 |
| AC-10 | Pass | GOV-01A and AUTH-01A, both databases; BUG-25 |
| AC-11 | Pass | Edge at 1440, 390 and 320 px: no sideways scrolling, no WCAG 2.1 A/AA finding; filling in, ordering and saving by keyboard |
| AC-12 | Pass | `typecheck`, `lint`, all 46 domain tests, `build` |

Also passed on this commit: T-03, and the older AUTH-01A browser review, which now uses the new page. Passed shortly before the last correction below, and not repeated after it: T-01, T-04 and T-06; BAT-01A and SET-01C on both databases; BUG-25 on PostgreSQL; TCH-01, BAT-01B and PERF-01 on PGlite. That correction only leaves unticked numbers out of the draft sheet. The other groups were not run.

**Found while checking**

- **Corrected: an unticked mobile was still on the draft sheet.** Only the published page hid it. The printed sheet showed it when I looked at it; the test now compares the numbers too, and failed before the correction.
- **Changed test:** the term-history check (T-03) expected a batch without an entry to be missing. It now expects the empty line of D-5.
- **Not part of this task: the weekly routine sheets still print an empty row for each graduated batch** (HSC-22B and Diploma-16B in the trial). It was so before. It should be corrected before the next term is published.
- **Not part of this task:** the draft sheet, which only signed-in people see, still shows the number of a *teacher* who is set to hidden. The published page hides it.

**Independent review:** the `code-auditor` agent was not available in this session, so the diff was reread in full instead, as the project rules allow. It found nothing more. The audit log is on `codex/audit-01`, which is not merged; add an entry there afterwards.

**Inspect it:** run `npx tsx scripts/review-routine-contacts.ts --serve` and open `http://localhost:3301`.

**Recovery:** no migration, so the change can be reverted. Entries that were saved stay readable by the earlier code.

## Handoff

On 24 December 2026, asked "Do you accept this work, so I can merge `codex/con-01` into local `main`?", the owner replied **"Accept and merge"**. The branch is merged `--no-ff` and kept. Nothing is pushed. That does not permit entering real contacts, which is part of the real term (TERM-01).

**Next:** the audit session waits for this folder with its fixes on `codex/audit-01`. Suggested next item, inspection and specification only: the empty rows of graduated batches on the weekly sheets. Separately, TERM-01 still waits for parts 1 to 4 of the fact sheet. The trial script is `.tmp/con-01/trial.ts`, which is not in Git. Leave `next-env.d.ts` and the two `output/perf-01/verified-*.json` files uncommitted; they were modified before this work.
