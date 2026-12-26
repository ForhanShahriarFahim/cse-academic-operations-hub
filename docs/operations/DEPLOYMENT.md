# Deployment runbook

How to put the portal on a host with PostgreSQL, change it safely and go back. Prepared under [DEP-01A](../specs/DEP-01A/spec.md) for issue #19.

> **Status: staging runs; production is open to the public on demonstration data with invented people** ([DEP-01C](../specs/DEP-01C/spec.md)): `https://cse-academic-ops.vercel.app` (the addresses of single builds stay behind Vercel's sign-in), on the free Neon and Vercel plans, following the Git branch `production`. The real data has not been moved. On 25 December 2026 the first setup, the backup drill and going back a version were done on staging ([DEP-01B3](../specs/DEP-01B3/spec.md)): Vercel in Singapore (`sin1`), Neon PostgreSQL 17 in the same region, and `https://cse-academic-ops-staging.vercel.app`. It holds the Summer 2026 source routine and no institutional data. Live Google sign-in was tested there on 25 and 26 December 2026 ([AUTH-01B](../specs/AUTH-01B/spec.md)): sign-in, refusal, sign-out, and ending open sessions by turning Google off. `db:move` was tested on a hosted database with demonstration data on 26 December 2026 (9,447 rows in 114 seconds). Moving the real data needs the owner's word, which this document does not give.

## Before anything else

**Never upload a build made on the computer that holds `.data`.** Let the host build from Git. Since DEP-01A the build leaves private folders out and `npm run build` fails if one appears, and `.vercelignore` keeps them out of a folder upload. Those are safety nets, not permission to use `vercel deploy --prebuilt`.

Owners for production, named on 26 December 2026 ([D-07](../decisions/INSTITUTIONAL_DECISIONS.md)):

| Responsibility | Owner |
|---|---|
| Hosting account and domain | Forhan Shahriar Fahim (portal owner) |
| Production PostgreSQL | Forhan Shahriar Fahim (portal owner) |
| Encrypted backups | Forhan Shahriar Fahim (portal owner) |
| Backup keys, kept apart from the backups | Forhan Shahriar Fahim (portal owner). No second holder is named yet |
| Restore drills | Forhan Shahriar Fahim (portal owner) |
| Google sign-in credentials | Forhan Shahriar Fahim (portal owner) |
| Who decides to go back a version | Forhan Shahriar Fahim (portal owner) |

These are also open:

- **Moving the institutional data.** The [command](#moving-the-data) was rehearsed on a copy of the real data on 23 December 2026 ([DEP-01B2](../specs/DEP-01B2/spec.md)), when it held no students or attendance. The real move still needs a chosen host, a new rehearsal just before it and the owner's permission.
- **Official publication** of the routine needs its own approval (RUT-03). Deploying publishes nothing.
- **Sign-in throttling** is counted separately by each server process. The lockout after 5 wrong passwords is stored in the database and always applies.

## What the portal protects by itself

"Production PostgreSQL" means any PostgreSQL database opened in production mode, or on another computer in any mode. A tunnel to another computer looks local, so set `NODE_ENV=production` when you use one.

| Situation | What happens |
|---|---|
| `npm start`, `db:prepare` or `auth:bootstrap` finds pending migrations | Refuses, names them and changes nothing |
| `db:migrate` without the exact target | Refuses and opens nothing |
| Two migrations start together | The second waits, then finds nothing to do |
| `db:prepare` or `npm start` finds no academic terms | Stops. Development data is never loaded automatically |
| The database is unreachable, behind or ahead | `/api/health` answers 503 with that one word; 200 means ready |

`db:reset` still replaces all academic data in any PostgreSQL database if the exact target is confirmed. **Never run it on staging or production.**

## Logs

When a database query fails, the app's log names the query, the error code and the table or rule, but not the values ([BUG-LOG-PRIVACY](../specs/BUG-LOG-PRIVACY/spec.md)). The reference shown on an error page is in the log too. To find the value behind a fault, repeat it on a disposable database; there is no setting that shows values.

Two other logs are outside the app:

- **PostgreSQL's own log.** By default it writes part of the failed row, such as a duplicate email. If the provider allows it, set the values below. They were tested on PostgreSQL 17.11. Even then, a value of the wrong type, such as text where a number belongs, still appears in the error message.

  | Setting | Value | Without it |
  |---|---|---|
  | `log_error_verbosity` | `terse` | Failed rows are logged |
  | `log_parameter_max_length` | `0` | Slow-query or statement logging also writes every value |
  | `log_parameter_max_length_on_error` | `0` (the default) | The values of failed queries are logged |

- **The host's logs.** They can hold addresses, account names and errors from other software. Limit who can read them.

## Settings

Set these in the host's own settings, never in Git. Staging and production each need their own values.

| Setting | Value |
|---|---|
| `DATABASE_URL` | The app account below. Use the provider's pooled address, ending in `sslmode=verify-full` |
| `BETTER_AUTH_URL` | The final address, such as `https://portal.example.edu`, with nothing after it |
| `BETTER_AUTH_SECRET` | At least 32 random characters. Changing it signs everyone out |
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` | Both, or neither for password sign-in only |

To check a set of values, put them in `.env.production.local` (ignored by Git) and run the command below. It opens no database and prints no values. Delete the file afterwards.

```powershell
npm run deploy:check
```

## Database accounts

Use two accounts. The **owner** account runs migrations, from an operator's terminal only. The **app** account, used by the host, can read and write rows but cannot create, alter, empty or drop tables.

Run the migrations first, then this once as the owner account. Replace the two capitalized values.

<!-- least-privilege -->
```sql
create role portal_app login password 'CHOOSE_A_LONG_RANDOM_PASSWORD';
revoke create on schema public from public;
grant connect on database "DATABASE_NAME" to portal_app;
grant usage on schema public, drizzle to portal_app;
grant select, insert, update, delete on all tables in schema public to portal_app;
grant usage, select on all sequences in schema public to portal_app;
grant select on all tables in schema drizzle to portal_app;
alter default privileges in schema public grant select, insert, update, delete on tables to portal_app;
alter default privileges in schema public grant usage, select on sequences to portal_app;
```

The last two lines cover tables added by later migrations, if the same owner account runs them.

## First setup (staging first, then production)

Run operator commands from a trusted terminal whose settings name the **owner** account and that database, using a direct address rather than a pooled one. In PowerShell keep the quotes around `'--'`.

1. Create an empty PostgreSQL database, in the same region as the app. It must use UTF-8 and sort by character code, as the portal does today; the data move refuses any other order. Provider snapshots help, but do not replace the backup drill.

   ```sql
   create database "DATABASE_NAME" template template0 encoding 'UTF8' lc_collate 'C' lc_ctype 'C';
   ```

2. Check the target. This opens nothing:

   ```powershell
   npm run db:show-target
   ```

3. Apply the migrations, repeating the target exactly as printed:

   ```powershell
   npm run db:migrate '--' --confirm "HOST:5432/DATABASE"
   ```

4. Create the app account with the statements above.
5. Add the data. For production this is the [data move](#moving-the-data); skip step 6 afterwards, because the accounts move too. For a staging database with no real data, load the Summer 2026 source routine. It refuses if any records exist. If it stops partway, start again from step 1 with a new empty database:

   ```powershell
   npm run db:load-source '--' --confirm "HOST:5432/DATABASE"
   ```

6. Create the first administrator. Set `PORTAL_BOOTSTRAP_ADMIN_EMAIL` and the final `BETTER_AUTH_URL` in the terminal first. The printed link works once, for 72 hours:

   ```powershell
   npm run auth:bootstrap '--' --password
   ```

7. Run `npm run deploy:check` with the host's values, enter them on the host, and let it build from Git.
8. Check the result:
   - `/api/health` answers 200 with `ready`.
   - The public routine opens without signing in.
   - Sign-in, one edit and sign-out work, and the edit appears in the history.
   - An account without a role is refused.
   - If Google is on, its client allows exactly `https://YOUR_ADDRESS/api/auth/callback/google`. While Google's consent screen is in Testing mode, only its listed test users can sign in.
   - Google shows a client secret only once: enter it on the host and run `deploy:check` before closing that window. A second administrator is needed to turn off an administrator's own sign-in method.

## Moving the data

`db:move` copies everything from a cold backup of the local PGlite database into a new PostgreSQL database ([DEP-01B1](../specs/DEP-01B1/spec.md)). It either finishes completely or changes nothing.

> **Tested on PostgreSQL 17.11 on this computer** with synthetic data and once with a copy of the real data (1,585 rows, no student records yet). On 26 December 2026 it also moved 9,447 rows of demonstration data to Neon in 114 seconds. Moving the institutional data is a separate decision of the owner. It opens private data.
>
> Just before the real move, rehearse it on that day's backup: `npx tsx scripts/rehearse-move.ts rehearse --backup "BACKUP_FOLDER"`. It needs `SAFE01_PG_BIN` and a current build, uses a temporary server on this computer and removes everything afterwards.

1. Do steps 1 to 4 of the first setup. Do not load the source routine or create an administrator.
2. **Stop the portal and leave it stopped** until the new one is in use. Anything saved after the backup is not moved.
3. Take a cold backup with its list of file hashes ([recovery runbook](DATABASE_RECOVERY.md#institutional-pglite-cold-backup-manual-not-yet-exercised)). It must be at the same migration as this version of the app.
4. With `DATABASE_URL` set to the **owner** account, check the target. This opens nothing:

   ```powershell
   npm run db:move '--' --show-target
   ```

5. Move the data, repeating the target exactly as printed:

   ```powershell
   npm run db:move '--' --from "BACKUP_FOLDER" --confirm "HOST:5432/DATABASE"
   ```

6. Continue with step 7 of the first setup.

What to expect:

- Every record keeps its number, times and history. Each table is read back and compared before the move is kept. The output shows table names and counts only.
- **Everyone signs in again**, with the same password or Google account. Sessions, unfinished sign-ins, unused setup and reset links and stored Google tokens stay behind; send new links to people who had an unused one.
- A target with any data, another sort order, missing migrations, or on another computer without `sslmode=verify-full` is refused, and so is a backup that does not match its list.
- To compare again later, use `--check` instead of `--confirm "..."`. It writes nothing. Once people use the new database, differences are normal.
- If the command says it does not know whether the move was kept, `--check` settles it.
- The command works on a private copy of the backup in `.tmp/db-move` and deletes it. If the command was killed, delete what is left there. A later run names it.

Keep the backup, encrypted and away from this computer, until the new database has its own tested backup.

## Releasing a new version

1. Take and verify a backup.
2. Rehearse the migration on a restored copy.
3. If the release has migrations, tell users the portal will be unavailable for a few minutes. Between the migration and the new version, one of them does not match the other, and `/api/health` says `ahead` or `behind`.
4. Run `db:migrate '--' --confirm`, then deploy the version that contains those migrations.
5. Repeat the checks in step 8 above.

## Uptime check

> **Off since 26 December 2026 at the owner's request** (*"I don't want to get any uptime mail … I will let you know when I need it"*). Nobody is told if the site stops. To turn it on again: `gh workflow enable uptime.yml`, then make sure that a run marked `schedule` appears; GitHub had not started one by itself before it was turned off.

[`uptime.yml`](../../.github/workflows/uptime.yml) asks `/api/health` once an hour. When it fails three times in a row, the run fails and GitHub emails the owner. To test the email: GitHub, **Actions**, **Uptime**, **Run workflow**, tick *Fail on purpose*. Keep it hourly: more often would use up the free database hours. GitHub turns scheduled checks off after 60 days without a commit in a public repository; turn it on again on the same page.

## Going back

- **No migration in the release:** roll back to the previous version in the host's history, then check `/api/health`. On staging this took a few seconds each way. Afterwards promote the version you want to keep, so that later releases go live again.
- **With a migration:** there are no reverse migrations, and the previous version may not work with the changed tables. Restore the backup into a **new, empty** database, check it, point `DATABASE_URL` at it and redeploy the previous version. Anything saved after the backup is lost, so the named owner decides.
- Never restore over a live database, and never edit the migration journal.

## Backup drill

The encrypted `pg_dump` procedure is in the [recovery runbook](DATABASE_RECOVERY.md) and is proven only on a disposable local database. Before production, one drill must be done on staging: back up, restore into a new empty database, compare, start the app on it and record how long it took. Repeat on a schedule the owner sets.

`scripts/verify-staging.ts` does the backup, restore and comparison ([DEP-01B3](../specs/DEP-01B3/spec.md)). On staging it took 138 seconds for 1,616 rows. It needs `SAFE01_PG_BIN`, the **direct** owner addresses of staging and of a new empty database in two environment variables, and staging left idle meanwhile:

```powershell
npx tsx scripts/verify-staging.ts backup-drill --source-env STAGING_OWNER_URL --restore-env RESTORE_OWNER_URL --confirm-restore "HOST:5432/DATABASE"
```

The encrypted copy and its key are deleted at the end. To keep them, add `--keep-dir` and `--key-file`, both outside the repository. The restored copy has no grants: before starting the app on it, run the statements under [Database accounts](#database-accounts) there, without the first line (`create role`). Two related commands check a database (`check-db --expect-loaded`) and a running site (`smoke --url "https://..."`). Give `smoke` the site's main address: Vercel adds its own `noindex` header to the addresses of single builds, and the check then fails.

## Host limits

- Vercel refuses requests over 4.5 MB. The portal therefore allows certificate backgrounds up to 4 MB and leave attachments up to 4 MB in one submission. Older, larger backgrounds are sent in parts.
- The app keeps up to 10 database connections per process, or 5 on Vercel, where there can be many processes. Use the provider's pooled address for the app.
- Only the host's own proxy should be able to set `X-Forwarded-For`, because throttling uses it. Vercel overwrites the header. On another host, check this first.
- Check the plan's terms before choosing one. Whether a free plan covers a university portal has not been established.
