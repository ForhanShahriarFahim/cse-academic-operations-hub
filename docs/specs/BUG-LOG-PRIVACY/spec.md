# BUG-LOG-PRIVACY — keep private values out of the server logs

Combined specification, sole checklist, verification record and handoff.

Origin: finding F-12 of [DEP-01A](../DEP-01A/spec.md#findings-during-implementation); related to [#19 DEP-01](https://github.com/ForhanShahriarFahim/cse-academic-operations-hub/issues/19), which stays open. No GitHub issue exists for it.
Status: **Accepted on 23 December 2026 and merged into `main`; synchronized to GitHub the same day. Not deployed.**
Updated: 23 December 2026 (Asia/Dhaka)
Branch / base: `codex/bug-log-privacy` from local `main` (`e650274`); one checkout/writer, no additional worktrees.

## Authorization

On 23 December 2026, after F-12 was listed as the suggested next task, the owner said "Go for the next task in a new session". That covers inspection and this specification only. Implementation needs the owner's approval of this document. Nothing here authorizes a push, a deployment or opening `.data`.

On 23 December 2026, asked "Do you approve D-1 to D-6 as written so I can start the implementation on this branch, or do you want to change any of them first?", the owner answered **"Approved"**. That approves D-1 to D-6 as written and this document's scope, including its checks. Merging into local `main` still waits for the owner's acceptance (T-07).

## Problem

When a database query fails, the server log records the values the query was using. A failure while someone saves a leave application writes their private reason to the log. On a host, logs are kept outside the database and may be read by people who have no access to the portal. This must be fixed before a staging server exists.

## Inspected behavior (23 December 2026)

Two scratch probes used synthetic values on disposable databases: one ran 13 faulty queries directly on PostgreSQL 17.11 and PGlite (one of them does not fail on PGlite); the other ran the current production build and caused faults behind real pages and forms. No institutional database was opened.

### What reached the log of the compiled app

| Value | Fault used | Times in the log |
|---|---|---|
| Session token | `/login` with a session cookie, `auth_session` missing | PostgreSQL 2, PGlite 3 |
| Email address | Sign-in form, `portal_users` missing | PostgreSQL 2, PGlite 3 |
| Leave reason | Application refused by a table constraint | PostgreSQL 3 |
| **Text of an attached file** | Attachment refused by a table constraint | PostgreSQL: the whole file, as text |
| Password hash | Setting a password, refused by a constraint | PostgreSQL 2, and its first part a third time |

The last three were run on PostgreSQL only. The direct probe shows that PGlite errors carry the same values.

**Did not reach the log:** the typed password and the setup-link token, because only their hashes are sent to the database. The page sent to the browser did not contain the session token.

The faults were made on purpose. According to the library's code, ordinary ones have the same effect, because it adds the values whatever the cause: a dropped connection, a timeout or a deadlock during a save. A dropped connection was run later (AC-05): the save's own error does carry the values, but inside a transaction the library then reports its failed `rollback` instead, which has none. Other stored values, such as phone numbers and student names, follow the same path.

### How the values get there

| ID | Path | Adapters |
|---|---|---|
| **P-1** | Drizzle's `DrizzleQueryError` puts every value in its `message`, `stack` and `params`. Every query passes through one method, `queryWithCache`, which creates this error | Both |
| **P-2** | The database's own `detail` text quotes values: `Key (email)=(…) already exists`, or `Failing row contains (…)` with much of the row | Both |
| **P-3** | The database's `message` quotes the value for wrong numbers, dates and similar input (`invalid input syntax for type integer: "…"`); for JSON the text is in `detail` and `where` | Both |
| **P-4** | PGlite also attaches `params` to the database error, so they appear once more | PGlite |
| **P-5** | A value that cannot be converted before sending can appear in the conversion error's own message | Seen on PostgreSQL |
| **P-6** | Better Auth writes its own log lines. It prints database errors in full, and also request values: a foreign `callbackURL` was logged with its query string | Both |

These errors are written by Next.js (any uncaught error in a page, action or route), by Better Auth, by three `console.error` calls (`src/lib/batch-actions.ts:37`, `src/lib/rollover-actions.ts:48`, `src/db/readiness.ts:19`) and by the database commands (`reportDatabaseError` in `src/db/migrate.ts`, `src/db/seed.ts:48`, `src/db/review-publishable.ts:160`).

### Already sound

- The query text holds placeholders (`$1`), not values. `sql.raw` is used only with fixed text.
- The app's own database triggers put only status words in their messages.
- The lost-connection message in `src/db/index.ts` logs a short reason, not a query.
- Next.js already has its logging of action arguments turned off (`next.config.ts`).

### What must keep working

Code reads `code` and `constraint` from the error or its `cause` to explain duplicates and records still in use: `db-errors`, and the calendar, class-group, course, offering, room and teacher actions. Safety checks read `cause.message` for their injected failures. Nothing in `src/` reads `detail`, `params` or `stack` of a database error.

## Approaches compared

| | Approach | For | Against |
|---|---|---|---|
| **A** | **Clean the error where it is created**, in `src/db` | One place covers pages, actions, routes, sign-in and commands on both adapters. The values never leave the database layer | Relies on an internal Drizzle method; needs a guard (D-5) |
| B | Filter the server's console output | Would also see other libraries | Must recognize private text after it is mixed into a line; misses unknown shapes; commands need it separately |
| C | Catch and clean in every action, page and route | No library internals | Many places, easy to forget one; Next.js and Better Auth still log their own |
| D | Write nothing but a reference number | Safest | Faults could no longer be diagnosed |

**Recommended: A**, with a small filter for Better Auth's own messages. A scratch version of A removed the value from 11 of 12 PGlite cases and 11 of 13 PostgreSQL cases, while `code`, `constraint` and `cause` still worked. The remaining cases were P-5, which D-2 covers, and a query with the value typed into its text, which the app does not do.

## Decisions for the owner

| ID | Recommended rule | Alternative |
|---|---|---|
| **D-1** | **Remove the values where the error is created**, once, in the shared database module (approach A). Existing log calls stay as they are and become safe. | B or C |
| **D-2** | **Keep only what is known to be safe.** Kept: query text with placeholders, how many values were hidden, error code, table, column and constraint names, the place in the code, and the reference shown on the error page. Removed: all values, `detail`, `where`, `hint` and any field not on the list. A database message is kept if its error type names only database objects; otherwise it is cut before the quoted part, and an unknown message is hidden. **The cost:** the log says "duplicate email in `portal_users`", but not which email. | Also hide the query text |
| **D-3** | **Filter Better Auth's log lines.** Its warnings and errors stay, but email addresses and the query part of web addresses are hidden, and attached data is reduced to error name, code and place. | Leave them; only the database part is fixed |
| **D-4** | **No setting to show the values again, also not in development**, because `npm run dev` opens the institutional database by default. To find the value behind a fault, repeat it on a disposable database. | Show values in development |
| **D-5** | **If a library update removes the method this relies on, the app stops at start with a clear message** instead of logging values again. The safety checks would show this before an update is accepted. | Rely on the checks only |
| **D-6** | **Logs outside the app are handled by the runbook.** The PostgreSQL server and the host keep their own logs, which the app cannot clean. The runbook will name the PostgreSQL settings that limit this, and still ask for restricted access to host logs. | — |

**Out of scope:** a log service, log retention or alerts; the audit history, which holds values on purpose and is protected by permissions; messages shown to users; the list of accounts that `db:reset` prints for its operator; scripts in `scripts/` that open a database without the shared module; cleaning logs that already exist; schema changes; any operation on `.data`.

## Scope

**Expected files:** a new `src/db/error-privacy.ts`, `src/db/index.ts`, `src/lib/auth/provider.ts`, a `BUG-LOG-PRIVACY` safety group for both adapters, `scripts/review-deployment.ts` (its `KNOWN FINDING F-12` line becomes a check that fails), `docs/operations/DEPLOYMENT.md`, the DEP-01A finding, the brief and this document.

No screen, permission, academic rule or stored record changes. No new dependency.

## Acceptance criteria

| ID | Criterion | Evidence |
|---|---|---|
| AC-01 | For each path P-1 to P-5, inside and outside a transaction, no synthetic value appears anywhere in the error: message, stack, fields, cause, or its printed form. | Safety group, both adapters |
| AC-02 | The same errors still show query text, number of hidden values, code, table, constraint and place in the code where the database gives them. | Safety group, both adapters |
| AC-03 | On the compiled app, the five faults in the table above leave none of the values in the log. The reference on the error page is also in the log, beside the query and code. | Compiled server on PostgreSQL; token and email also on PGlite |
| AC-04 | Duplicate and still-in-use refusals give the same messages as before. | Existing safety groups; direct check of `code` and `constraint` |
| AC-05 | A connection dropped during a save logs that the connection was lost, without the values. | Safety group on PostgreSQL |
| AC-06 | Better Auth's lines for a foreign `callbackURL` and for an error with attached data keep their meaning and hold no request value or email address. | Safety group |
| AC-07 | A failing database command prints the query and code, but no values. Refusals print as before. | Safety group |
| AC-08 | Without the expected library method, the database module refuses to load and says why. | Safety group |
| AC-09 | `typecheck`, `lint`, `test:domain`, `build`, `test:ui`, `review-deployment` and the full `test:safety` with PostgreSQL pass; the `.data` fingerprint is unchanged. | Command output |
| AC-10 | The runbook no longer lists F-12 as open, names the PostgreSQL log settings after they are tested on 17.11, and claims nothing about a host. | Diff review |

The full safety sweep (about 40 minutes, three groups at a time) is proposed because every query passes through the changed module.

## Checklist

- [x] **T-01** Inspect and specify (this document).
- [x] **T-02** Owner approval of D-1–D-6; record and commit.
- [x] **T-03** Clean database errors, with the start-up guard and the safety group (AC-01, AC-02, AC-04, AC-05, AC-07, AC-08).
- [x] **T-04** Better Auth filter (AC-06).
- [x] **T-05** Compiled check, runbook and PostgreSQL log settings (AC-03, AC-10).
- [x] **T-06** Final checks and verification record (AC-09); present for acceptance.
- [x] **T-07** Owner acceptance, then merge into local `main`.

## Verification (23 December 2026)

Everything ran on this computer, with synthetic values on disposable databases.

| ID | Result |
|---|---|
| AC-01, AC-02 | Pass. 10 faults on PGlite and 11 on PostgreSQL 17.11, each alone, in a transaction and in a savepoint. No value in any field, stack, cause or printed form; the query, count, code, names and place remain. A control shows that the check does find the value in an unprotected error |
| AC-03 | Pass. On the compiled app, all five faults leave no value in the log on PostgreSQL, and the token and email faults also on PGlite. The error page's reference stands directly after the query and code |
| AC-04 | Pass. `code` and `constraint` checked directly, and every existing safety group passes |
| AC-05 | Pass. A connection dropped during a save, alone and in a transaction, says so without the values |
| AC-06 | Pass. Better Auth names the refused site and hides the rest. An attached error keeps its name, code and place; attached data only its field names |
| AC-07 | Pass. `auth:bootstrap` and `db:migrate`, each refused by a constraint, print the query and code only |
| AC-08 | Pass. Without the library method the module refuses to load, says why and opens nothing |
| AC-09 | Pass. `typecheck`, `lint`, `test:domain`, `build`, `test:ui` (3 + 3), `review-deployment` and all **101 of 101** safety groups. `.data` file names, sizes and times are unchanged. Two parts needed a second run, see below |
| AC-10 | Pass. The runbook has a Logs section; its PostgreSQL settings were measured on 17.11 |

**Second runs.** The GOV-01B PostgreSQL group first failed because another test cluster took its network port at the same moment. The three browser tests for the unpublished routine did not start, because the development server missed its 120-second limit while the sweep was running. Both passed when repeated without a change to the code.

To repeat the compiled check after a build, with `SAFE01_PG_BIN` set: `npx tsx scripts/review-log-privacy.ts`. It keeps both logs in `.tmp/bug-log-privacy`.

### Details the decisions left open

- The filter for Better Auth is its own small file, `src/lib/auth/log-privacy.ts`. The compiled check is `scripts/review-log-privacy.ts`.
- The logged error is now called `DatabaseQueryError`. It is a new error built from the allowed fields, so a field added by a later library version is left out as well.
- Messages written in the app's own triggers and migrations are kept whole. A check confirms that all 48 add only a status, a count or an object name.
- For a refused web address the log keeps the site and path. Text that is not a web address is hidden completely.

### Found, not changed

- If a value cannot be converted before sending (P-5) inside a transaction, the PostgreSQL driver never answers the rollback, and the request waits. This was confirmed with the driver alone, without the app. The app sends no such values, so nothing needs to be done now.
- Two test clusters started at the same moment can choose the same port. This affects only the safety checks, and a repeat succeeds.

### Not verified

- Google sign-in errors with a real provider (AUTH-01B), and any hosted log.
- A timeout and a deadlock were not caused. They pass through the same method as the tested faults.

## Risks

- **Less detail when finding a fault.** The value itself is gone from the log. Query, code, constraint and reference remain, and the audit history still shows completed changes.
- **An internal library method.** Drizzle is pinned to exactly 0.45.2, so it changes only on purpose; D-5 and AC-08 cover that moment. AC-03 confirms it inside the compiled app.
- **Values in errors that are not from the database.** An uncaught error from other code would still be logged as written. Inspection found none under `src/` that carries private values uncaught, but this is a reading of the code, not a guarantee.
- **Google sign-in** errors cannot be tested before live credentials exist (AUTH-01B). D-3 applies to them; AC-06 uses synthetic ones.

## Handoff

On 23 December 2026 the owner replied **"Accept and merge"** to the delivery (`229e287`, `31d429c`, `6f73bef`). `codex/bug-log-privacy` is merged `--no-ff` into local `main` and the branch is kept. Later that day the owner asked: **"push main and update github also"**. That authorizes pushing `main` and updating #19 and #16, which both stay open. It authorizes no deployment.

**Next:** the owner chooses the next bounded item from `main`, inspection and specification only (suggested: `DEP-01B` / #19 staging, which needs a hosting account and D-07 owners; `RUT-03` / #3 once D-05 is answered; `AUTH-01B` / #1 once live credentials exist).

`next-env.d.ts` and the two `output/perf-01/verified-*.json` files were modified before this work. Leave them uncommitted, and restore them after builds and the PERF-01 group.
