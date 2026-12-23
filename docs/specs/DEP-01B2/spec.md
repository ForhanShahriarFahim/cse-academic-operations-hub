# DEP-01B2 — rehearse the data move on a copy of the real data

Combined specification, sole checklist, verification record and handoff.

Issue: [#19 DEP-01](https://github.com/ForhanShahriarFahim/cse-academic-operations-hub/issues/19), which stays open. Second slice of DEP-01B (staging), after [DEP-01B1](../DEP-01B1/spec.md).
Status: **Accepted on 23 December 2026 and merged into local `main`.** Not pushed or deployed.
Updated: 23 December 2026 (Asia/Dhaka)
Branch / base: `codex/dep-01b2` from local `main` (`a8d341e`); one checkout/writer, no additional worktrees.

## Authorization

On 23 December 2026, asked "Should I write the specification for rehearsing the move on a copy of your real data?", the owner said "Write the specification". That covers this document only. The script needs approval of this document. The backup and the rehearsal also need the separate go-ahead in D-2.

The same day, asked "Do you approve D-1 to D-7 as written, so I can write the rehearsal script and test it on made-up data only?", the owner answered **"Approved."** That approves D-1 to D-7 and this document's scope, and permits T-03. It does not permit T-05.

Later that day, asked "Is the portal stopped, and may I back up your real data and run the rehearsal on a copy of it?", the owner answered **"Stopped, go ahead"**. That permits T-05: one backup and the rehearsal on a copy.

## Problem

`db:move` has only moved synthetic data. Before the real move, we need to know that the real records pass through it, and the [runbook](../../operations/DEPLOYMENT.md#before-anything-else) requires a rehearsal on a copy.

## Inspected facts (23 December 2026)

Taken from code, earlier records, and file names, sizes and times. No database was opened.

| ID | Finding | Evidence |
|---|---|---|
| **F-1** | **The real database is small and holds no student records yet.** At the last count it had 0 students, enrollments, attendance sessions and extra-load classes. It had 42 teachers, 78 courses, 183 weekly classes, 16 class representatives, 3 department contacts and 1 portal account: 1,586 rows in 35 of the 70 tables. | Counts recorded by [INST-MIG-01](../INST-MIG-01/spec.md), 19 December |
| **F-2** | **Those counts should still be right.** No file in the folder has been written since that migration (19 December, 00:06). | File times |
| **F-3** | **It is still private.** Teachers, class representatives and contacts can have phone numbers, and the account has sign-in data. | `schema.ts` |
| **F-4** | **None of the four existing backups can be used.** The newest was taken just before that migration, at level `0009`. The app is at `0037`, and `db:move` refuses an older backup. | Backup folder; INST-MIG-01; `move.ts` |
| **F-5** | **PostgreSQL's own log can record a failed row.** The test server uses the default setting, which does this. | `pg-cluster.ts`; runbook, Logs |
| **F-6** | **The existing compiled-app check cannot be reused as it is.** It expects synthetic records and saves screenshots. | `review-move.ts` |
| **F-7** | **There is enough space.** The data is 63 MB in 1,442 files; the drive has 61 GB free. | File sizes |

**What this means.** The rehearsal can show that today's real records move correctly. It cannot show how student records, attendance or a large database behave, because there are none. Its time will also not predict the time to a hosted database.

## Decisions for the owner

| ID | Recommended rule | Alternative |
|---|---|---|
| **D-1** | **Rehearse now, with a script that can be run again.** It covers the real teachers, routine and account today. The same script is run again on a fresh backup just before the real move, when there is more data. | Wait until students and attendance are entered; nothing is lost by waiting, but a problem in today's records would be found later |
| **D-2** | **Two separate permissions.** Approving this document lets me write the script and test it on synthetic data. I then ask you to confirm that the portal is stopped, and only after your yes do I take the backup and open a copy. | One approval for everything |
| **D-3** | **Take a fresh cold backup and keep it** with the other four in `F:\AI\backups\academic-operations-portal`, named `pglite-summer-2026-pre-DEP-01B2-<date-time>`, with its SHA-256 list. | Delete it after the rehearsal |
| **D-4** | **Everything stays on this computer and is temporary.** The target is a PostgreSQL 17.11 server that accepts connections only from this computer, with a random password and with failed rows kept out of its log (F-5). The server, its database and every working copy are deleted at the end, also after a failure. | — |
| **D-5** | **Show and record no contents.** The output has table names, row counts, times and pass or fail. Git gets totals only. No names, numbers, screenshots or page text. | — |
| **D-6** | **Open the compiled app on the moved copy**, with a temporary administrator that exists only there. A script requests the pages, checks that each one works, and saves nothing. No real account is used. | Compare the data only, without opening the app |
| **D-7** | **If a real record is refused, stop.** I may count rows on the copy to find the cause, and I report the table and rule. No real record is corrected and `db:move` is not changed without a new decision. A fault in the rehearsal script itself may be fixed and the script run again on the same backup. | — |

**Out of scope:** any change to `.data`; the real move; a hosted database; a push; changes to `src/`, migrations or screens; correcting data; testing with large amounts of data.

## How it works

1. **Backup.** Check that no portal, `db:*` or test process is running. Copy the folder, write the hash list, and confirm that the copy equals the source and that the source did not change meanwhile.
2. **Prepare.** Start the temporary server. Follow the [runbook](../../operations/DEPLOYMENT.md#first-setup-staging-first-then-production): create the database, run `db:migrate` with an ordinary owner account, create the app account.
3. **Move.** Run `db:move` as an operator would, then `db:move --check`.
4. **Open.** Start the compiled app with the app account and request the pages (D-6).
5. **Clean up.** Stop the app and server, delete them and every copy, and confirm that nothing is left.

**Expected files:** `scripts/rehearse-move.ts`; the deployment and recovery runbooks; the brief, delivery plan and this document. No new dependency.

## Acceptance criteria

| ID | Criterion | Evidence |
|---|---|---|
| AC-01 | On synthetic data the script passes. When a move is made to fail, it reports the failure and still removes everything. | Two synthetic runs |
| AC-02 | The owner has confirmed that the portal is stopped, and no process is using it. | Recorded reply; process list |
| AC-03 | The backup equals the source and its hash list. | Script output |
| AC-04 | `db:move` finishes with an ordinary owner account. Each table's count equals the count from 19 December, except for the sign-in data that stays behind. Any other difference is explained. | Script output |
| AC-05 | `--check` reports every table and counter the same, before the app is opened. | Script output |
| AC-06 | `/api/health` is `ready`. The 61 pages that need no record number, and one page each for a teacher, course, batch, room and term, open or redirect as designed. The app logs no error. | Script output |
| AC-07 | Times for the backup, move, comparison and first page are recorded. | Script output |
| AC-08 | No output, app log or PostgreSQL log contains a stored name, phone number or email. The script checks this and never prints a match. | Script output |
| AC-09 | The server and all copies except the backup are gone. The names, sizes and times of the files in `.data` are the same as before. | Script output |
| AC-10 | `typecheck` and `lint` pass, and nothing in `src/` or `drizzle/` changes. The runbooks state what the rehearsal did and did not show. | Command output; diff |

The other safety groups are not proposed again, because no code they test should change. If a shared test file has to change, the groups that use it are run.

## Checklist

- [x] **T-01** Inspect and specify (this document).
- [x] **T-02** Owner approval of D-1–D-7; record and commit.
- [x] **T-03** Write the script and test it on synthetic data (AC-01, AC-10).
- [x] **T-04** Owner confirms that the portal is stopped and gives the go-ahead (D-2, AC-02).
- [x] **T-05** Take the backup and rehearse (AC-03–AC-09).
- [x] **T-06** Record the result and update the runbooks (AC-10); present for acceptance.
- [x] **T-07** Owner acceptance, then merge into local `main`.

## Verification

### T-03 — synthetic data only (23 December 2026)

Four runs of `npx tsx scripts/rehearse-move.ts rehearse --synthetic`, one after another, on PostgreSQL 17.11:

| Run | Result |
|---|---|
| No fault | Passes in 96 s. 186 rows in 70 tables moved, `--check` the same, 61 + 5 pages work |
| `--fault refused-row`: an account address used twice | `db:move` stops and names the table and rule, not the address |
| `--fault open-log`: the same, without the runbook's log settings | The address is found in PostgreSQL's log, so the search works and the settings matter (F-5) |
| `--fault page`: the app may not read rooms | 31 pages are reported as failing |

- **AC-01: pass.** Every run removed the server and all copies, and the files in `.data` kept their names, sizes and times.
- **Refusals:** no command, no destination, a destination inside the project, no `--portal-stopped`, no backup, the live folder and an unknown fault. A stand-in process named like the portal also stops the backup.
- **AC-10, first part:** `typecheck` and `lint` pass. Nothing in `src/`, `drizzle/` or the shared test files changed.

**Found while testing.** The first version linked only some of the app's logged errors to a page, because Next.js cuts a page's data into pieces. The script now joins the pieces and also watches the app's log after each page. Two invented records had a shape that the app never stores, and their pages failed; the script gives them a valid shape in its own copy.

**Details the decisions left open.** The script reads the backup once itself, so the counts are checked by something other than `db:move`. The comparison with the counts of 19 December (AC-04) uses the counts that it saves in the ignored `.tmp/dep-01b2/rehearsal.json`. Values shorter than five characters, such as initials, are not searched for. Pages are requested without a browser, so faults that appear only in a browser are not covered.

### T-05 — a copy of the real data (23 December 2026, 14:13)

| ID | Result |
|---|---|
| AC-02 | Pass. The owner confirmed it. No Node process belonged to the project, and nothing was listening on the portal's ports |
| AC-03 | Pass. `pglite-summer-2026-pre-DEP-01B2-20261223-1413`: 1,442 files, 63,070,303 bytes, equal to the source, which did not change. Hash list SHA-256 `1874E5CF…7A4297`. It still matched its list after the rehearsal |
| AC-04 | Pass. 1,586 rows in the backup, 1 unfinished sign-in left behind, 1,585 rows moved; 34 of 70 tables hold records. Every other table has the count of 19 December |
| AC-05 | Pass. 70 tables and every counter are the same, before the app was opened |
| AC-06 | Pass. `ready`; 61 pages without a record number and 5 record pages work. `/leave` redirects as designed. No error in the app's log |
| AC-07 | Backup 9.1 s, move 9.3 s, comparison 5.8 s, app ready in 2.9 s, first page 0.7 s; the rehearsal took 70 s in all |
| AC-08 | Pass. None of 150 stored names, numbers and addresses is in the output, the app's log or PostgreSQL's log |
| AC-09 | Pass. The server and all copies are gone. The names, sizes and times of the files in `.data` are the same as before the backup |
| AC-10 | Pass. See T-03; the runbooks, README and mutation inventory are updated |

No real record was refused, so D-7 was not needed.

### Not verified

- Student records, attendance, extra load, leave, certificates and large amounts of data: the real database has none yet (F-1).
- A hosted database, a TLS connection, or PostgreSQL other than 17.11. The times are for this computer only.
- What the pages show. The script checks that they work, not that they look right, and does not use a browser.
- Signing in with the real account. Only the temporary administrator was used.

## Risks

- **A clean result may be trusted too much.** It covers 1,586 rows and no students. The real move still needs its own rehearsal at that time (D-1).
- **Private data exists in more places for a short time:** the working copy and the temporary database, both inside the ignored `.tmp` folder. They are deleted normally, not securely erased, and are not encrypted, like the original.
- **If the computer stops during the run,** copies may remain. The next run finds and names them, and nothing in `.data` is affected.
- **The backups are on the same drive as the original.** A drive failure would lose both. An encrypted copy elsewhere is your decision and not part of this work.

## Recovery

`.data` is only copied, never opened or written. If the backup step fails, its incomplete folder is reported and not used. If the rehearsal fails, the temporary server is discarded; there is nothing to restore.

## Handoff

On 23 December 2026, asked "Do you accept DEP-01B2, so I can merge `codex/dep-01b2` into local `main`?", the owner replied **"Accept and merge"**. `codex/dep-01b2` is merged `--no-ff` into local `main` and the branch is kept. This does not permit a push, a hosting account or the real move. #19 stays open.

**Next:** the owner chooses the next bounded item from local `main`, inspection and specification only (suggested: the rest of `DEP-01B` / #19 staging, which needs a hosting account and D-07 owners; `RUT-03` / #3 once D-05 is answered; `AUTH-01B` / #1 once live credentials exist).

**To repeat the rehearsal** just before the real move, with the portal stopped, the owner's permission and `SAFE01_PG_BIN` set:

1. `npx tsx scripts/rehearse-move.ts backup --to "<new folder outside the project>" --portal-stopped`
2. `npx tsx scripts/rehearse-move.ts rehearse --backup "<that folder>"`

`next-env.d.ts` and the two `output/perf-01/verified-*.json` files were modified before this work. Leave them uncommitted.
