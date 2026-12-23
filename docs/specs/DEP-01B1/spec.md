# DEP-01B1 — a safe way to move the portal's data into PostgreSQL

Combined specification, sole checklist, verification record and handoff.

Issue: [#19 DEP-01](https://github.com/ForhanShahriarFahim/cse-academic-operations-hub/issues/19), which stays open. This is the first slice of DEP-01B (staging).
Status: **Accepted on 23 December 2026 and merged into local `main`.** Not pushed or deployed.
Updated: 23 December 2026 (Asia/Dhaka)
Branch / base: `codex/dep-01b1` from `main` (`4ffb581`); one checkout/writer, no additional worktrees.

## Authorization

On 23 December 2026 the owner said "Go for the next task." The handoff listed DEP-01B first, for inspection and specification only. The rest of DEP-01B needs a hosting account and named owners (D-07), RUT-03 needs the D-05 answers, and AUTH-01B needs live credentials. This part needs none of them. Implementation needs the owner's approval of this document. Nothing here authorizes a push, a deployment, an account or opening `.data`.

On 23 December 2026, asked "Do you approve D-1 to D-8 as written so I can start building the tool on this branch, or do you want to change any of them first?", the owner answered **"Approve as written"**. That approves D-1 to D-8 and this document's scope, on synthetic data only. Moving the real data still needs separate permission (D-1), and merging waits for the owner's acceptance (T-07).

## Problem

The portal's real data is in a local PGlite folder. A hosted portal needs PostgreSQL, and [no tool copies one into the other](../../operations/DEPLOYMENT.md#before-anything-else). Without one, staging can only show the source routine, and production cannot start with the real students, attendance, history and accounts.

## Inspected behavior (23 December 2026)

Two probes used synthetic data on disposable databases: PGlite 0.5.8 and PostgreSQL 17.11. The synthetic data filled 39 of the 70 tables. The names, sizes and times of the 4,868 files in `.data` were the same before and after. No institutional database was opened.

| ID | Finding | Evidence |
|---|---|---|
| **F-1** | **A plain copy fails on four tables.** Three already hold rows that the migrations create: the institution profile (1), the decision register (21) and the term context (1). | Probe |
| **F-2** | **The fourth is refused by one of our own rules.** Migration `0015` keeps old batch records with an unusual semester or count, but its trigger refuses them when they are inserted again. The extra-load claim trigger also checks inserts. Whether the real data has such rows is not known. | Probe with one such row; migrations `0015`, `0033` |
| **F-3** | **The usual shortcut is not available.** Switching off all checks needs a PostgreSQL superuser, which hosts do not normally give. An ordinary owner account can pause our own triggers. | Probe with an ordinary account |
| **F-4** | **Tables can be filled in order.** 70 tables, 171 links between them, and no circular ones. Two tables refer to themselves. Column names, types and order are the same on both databases. | Probe |
| **F-5** | **The existing comparison cannot check a move.** The two drivers read a calendar date differently: 1 June becomes 31 May, 18:00 UTC, on PostgreSQL here. After the copy it reported four academic tables as different, and all four hold dates. The two versions also list constraints differently. One sample row read as text was exact; comparing every table as text was not run and is AC-01. | Probe; driver check |
| **F-6** | **Ordinary reading through a driver loses detail.** Times are cut to milliseconds, and a stored JSON `null` looks like an empty field. As text, both are exact. | Driver check |
| **F-7** | **Opening a PGlite folder changes it**, even only to read: 9 of 974 files. | Driver check |
| **F-8** | **Lists may be sorted differently.** PGlite sorts by character code, and every safety check runs that way. A host may use a language order: "de Silva" then comes before "Zaman" instead of after. | Probe |
| **F-9** | **Row order can matter for a routine waiting for publication.** Its fingerprint includes lists that are loaded without a fixed order. If the move changed that order, an approved routine could look changed and need approval again. | Code (`data.ts`, `publication-fingerprint.ts`); not run |

## Approaches compared

| | Approach | For | Against |
|---|---|---|---|
| **A** | **Our own command that copies every table as text in one transaction, then compares** | Exact; works with an ordinary account; no new dependency; can refuse and undo | We must write and test it |
| B | `pg_dump` from PGlite, then `pg_restore` | Standard format | PGlite needs an extra package; it is PostgreSQL 18 and the tested server is 17, and loading a newer dump into an older server is not supported; no comparison |
| C | CSV files per table | Easy to read | Private data in plain files; loses the difference between empty and missing; many manual steps |

**Recommended: A.**

## Decisions for the owner

| ID | Recommended rule | Alternative |
|---|---|---|
| **D-1** | **Build and test the tool on synthetic data only.** Moving the real data later needs your separate permission, a rehearsal on a copy, and a chosen host. | — |
| **D-2** | **Read only from a verified cold backup, never from `.data`.** The command checks the backup against its SHA-256 list, works on a temporary copy inside `.tmp`, and removes that copy afterwards. If it cannot remove it, it says so, because the copy is private. | Read `.data` directly; this changes its files (F-7) |
| **D-3** | **The destination must be new, named and safe.** The command needs the exact target in `--confirm`, the same migration level as the app and the backup, and no data except the rows from F-1. A database on another computer must use `sslmode=verify-full`. Everything happens in one transaction: any fault leaves the destination as it was. | Allow adding to a database with data |
| **D-4** | **Copy exactly.** Record numbers, times, history, files and counters stay the same, and rows keep their stored order (F-9). Links between tables are checked throughout. Only our own triggers are paused, inside the transaction, so old records are moved as they are and not corrected (F-2). | Refuse old unusual records until someone corrects them |
| **D-5** | **Leave temporary sign-in data behind:** active sessions, unfinished sign-ins, unused setup and reset links, and stored Google tokens. Accounts, passwords, roles and history move. **The effect:** everyone signs in again with the same password or Google account, and unused links must be sent again. | Move everything |
| **D-6** | **Compare before finishing.** Every table and counter is read again on both sides and compared as text. One difference cancels the move. A separate `--check` repeats the comparison later without writing. Output shows table names and counts, never contents. | Compare counts only |
| **D-7** | **Require the same sort order as today.** The destination must be UTF-8 and sort by character code (`C` or `C.UTF-8`). Otherwise the command refuses and shows how to create the database. | Accept any order with a warning; lists may then differ from what was tested |
| **D-8** | **New tables are included automatically.** The command finds tables in the database instead of using a fixed list. The safety check fails if its synthetic data leaves any table empty, so a later table cannot be forgotten. | Keep a list by hand |

**Out of scope:** hosting accounts and provider choice; the real move; moving back from PostgreSQL to PGlite; copying while people are working; automatic or repeated synchronization; changes to schema, screens or permissions; giving the lists in F-9 a fixed order; the hosted backup drill (rest of DEP-01B).

## Scope

**Command:** `npm run db:move '--' --from "<backup folder>" --confirm "<target>"`, with `--show-target` (opens nothing) and `--check` (compares only). It uses the owner account from the [runbook](../../operations/DEPLOYMENT.md#database-accounts).

**Expected files:** a new `src/db/move.ts` and a shared text comparison beside it; `src/db/command.ts` and `package.json`; a `DEP-01B1` safety group with synthetic data for every table; the deployment and recovery runbooks, README, brief and this document. No new dependency and no migration.

## Acceptance criteria

| ID | Criterion | Evidence |
|---|---|---|
| AC-01 | With at least one row in every table, a move by an ordinary owner account gives the same text for every table and the same counters, except for D-5. The next new record gets the next free number. | Safety group |
| AC-02 | Times to the microsecond, JSON `null`, empty text, Bangla text, lists and a 5 MB file arrive exactly. | Safety group |
| AC-03 | Old unusual batch records and claims move unchanged. Afterwards every trigger is on and still refuses the same faults. | Safety group |
| AC-04 | Refused with a plain message and nothing changed: no or wrong `--confirm`, a PGlite target, a destination with data, a different migration level on either side, a wrong sort order, a remote address without full TLS, a missing or altered backup file, and any folder inside `.data`. | Safety group |
| AC-05 | A lost connection, a refused row and a changed value in the copy each leave the destination as it was. | Safety group |
| AC-06 | Sessions, unfinished sign-ins, unused links and Google tokens are absent. A user signs in with the same password; an old session does not work. | Safety group |
| AC-07 | The routine fingerprint of a draft is the same before and after, so an approved routine can still be published. | Safety group |
| AC-08 | `--check` writes nothing, passes after a move, and names the table when one character differs. | Safety group |
| AC-09 | The backup folder is unchanged, the temporary copy is gone, and no output or error contains a stored value. | Safety group |
| AC-10 | The compiled app starts on the moved database with the least-privilege app account: `/api/health` is `ready`, sign-in works, and an attendance page, the public routine and a certificate file open. | Compiled server on PostgreSQL |
| AC-11 | `typecheck`, `lint`, `test:domain`, `build` and the safety groups for deployment, recovery, log privacy and this slice pass; the `.data` fingerprint is unchanged. | Command output |
| AC-12 | The runbooks describe the steps and still say that no hosted database has been tested. | Diff review |

The full safety sweep is not proposed, because no code that the running app uses should change. If that turns out to be wrong, the full sweep is added.

## Checklist

- [x] **T-01** Inspect and specify (this document).
- [x] **T-02** Owner approval of D-1–D-8; record and commit.
- [x] **T-03** Text comparison and the copy, with synthetic data for every table (AC-01–AC-03, AC-07).
- [x] **T-04** Command, refusals, backup check and `--check` (AC-04, AC-05, AC-08, AC-09).
- [x] **T-05** Sign-in data and the compiled check (AC-06, AC-10).
- [x] **T-06** Runbooks, final checks and verification record (AC-11, AC-12); present for acceptance.
- [x] **T-07** Owner acceptance, then merge into local `main`.

## Verification (23 December 2026)

Everything ran on this computer, with synthetic data on disposable databases. No institutional database was opened, and nothing was sent to another computer.

| ID | Result |
|---|---|
| AC-01 | Pass. An ordinary owner account moved 192 rows in 70 tables and 62 counters. A separate comparison written in SQL found the same rows in the same stored order. No table was empty, and new records get the next free numbers |
| AC-02 | Pass. Microseconds, JSON `null`, empty text, Bangla, tabs, line breaks and backslashes, and a 5 MB file |
| AC-03 | Pass. An old batch record and an old claim moved unchanged. Every check is on, and the same two records are refused when entered again |
| AC-04 | Pass. 13 refusals before anything is opened and 13 after, each with its reason and nothing changed |
| AC-05 | Pass. A connection lost while copying, a value altered on the way and a refused row each leave the target as it was, and the same database then takes the move |
| AC-06 | Pass. Sessions, unfinished sign-ins, unused links and Google tokens are absent. The same password signs in; the old session does not |
| AC-07 | Pass. A routine approved before the move was published after it without a new approval, through the real actions |
| AC-08 | Pass. `--check` passes after a move, writes nothing, and names the table when one character differs |
| AC-09 | Pass. The backup is unchanged, no private copy is left, and none of the 36 runs printed a stored value |
| AC-10 | Pass. The compiled app with the runbook's app account: `ready`, old session refused, password sign-in, public routine, a roll-call, students and a 5 MB certificate file |
| AC-11 | Pass. `typecheck`, `lint`, `test:domain` and `build`; the safety groups DEP-01B1, DEP-01A (3), BUG-LOG-PRIVACY (2), BUG-AUTO-MIGRATE, BUG-24, T-01, T-02 and T-06. The names, sizes and times of the 4,868 files in `.data` are unchanged |
| AC-12 | Pass. The deployment and recovery runbooks, README and mutation inventory describe the command and say that no hosted database has been tested |

The full safety sweep was not run, as planned: the running app loads none of the changed files.

**Second runs.** The first build ran out of memory because the lint check was running beside it. It passed on its own, without a change.

To repeat the compiled check after a build, with `SAFE01_PG_BIN` set: `npx tsx scripts/review-move.ts`. It saves screenshots in `.tmp/dep-01b1/browser`. To see how the command refuses without opening anything:

```powershell
npm run db:move
```

### Found and fixed while testing

- **Counters survived a cancelled move.** PostgreSQL does not undo `setval` when a transaction is cancelled. Each counter now gets new storage inside the transaction, so a cancelled move leaves it alone (AC-05).
- **The target is checked before the backup is copied**, and again once its tables are locked. An unsuitable target is refused within seconds and no private copy is made.

### Details the decisions left open

- Tables are filled with PostgreSQL's bulk copy. In a table emptied in the same transaction it only appends, which keeps the stored order (D-4).
- If the connection fails at the very last step, the command says the result is unknown instead of guessing. `--check` settles it.
- The TLS rule is now shared with `deploy:check` in `src/db/tls.ts`. That file, `move-source.ts` and `move-copy.ts` are additions to the expected list.
- The backup's hash list may name the folder where the backup was made; it can be moved afterwards. A list made with the runbook's own PowerShell commands was accepted.
- No audit event is added to the new database, because the audit history itself is moved and compared.

### Not verified

- Any hosted database, TLS connection to one, or PostgreSQL version other than 17.11.
- The real data: whether it moves without a refusal, and how long it takes. Only a rehearsal on a copy can show this, and it needs the owner's permission.
- Stopping the command with Ctrl+C was not tested. If it is killed, the target is unchanged, but the private copy may stay; a later run names it.

## Risks

- **The real data may hold something the synthetic data does not.** The move then stops and changes nothing. A rehearsal on a copy, which needs your permission, would show it first.
- **Hosts differ.** Only PostgreSQL 17.11 on this computer is tested. The sort-order rule may exclude a host that cannot create such a database.
- **Changes made after the backup are not moved.** The portal must stay stopped from the backup until the new one is in use; the runbook will say so.
- **Private data exists twice for a short time**, in the temporary copy. It stays on this computer and outside Git, but it is not encrypted, like the original.

## Handoff

On 23 December 2026, asked "Do you accept DEP-01B1 so I can merge `codex/dep-01b1` into local `main`?", the owner replied **"accepted"**. That covers the delivery (`f6d191e`, `66acf76`, `80a44ed`). `codex/dep-01b1` is merged `--no-ff` into local `main` and the branch is kept. It does not authorize a push, a hosting account or opening or moving the real data. #19 stays open.

**Next:** the owner chooses the next bounded item from local `main`, inspection and specification only (suggested: rehearse the move on a copy of the real data, which needs the owner's permission and a fresh cold backup but no host; then the rest of `DEP-01B` / #19 staging, which needs a hosting account and D-07 owners; `RUT-03` / #3 once D-05 is answered; `AUTH-01B` / #1 once live credentials exist).

`next-env.d.ts` and the two `output/perf-01/verified-*.json` files were modified before this work. Leave them uncommitted. The scripts in `.tmp/dep-01b1` are ignored by Git and not needed again.
