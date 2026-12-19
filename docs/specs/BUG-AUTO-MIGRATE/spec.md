# BUG-AUTO-MIGRATE — `npm run dev` must not migrate the institutional database

Combined specification, sole checklist, verification record and handoff for a small bug.

Status: **Accepted ("Accept and merge", 19 December 2026) and merged into local `main` (`--no-ff`, branch kept); nothing pushed.**
Updated: 19 December 2026 (Asia/Dhaka)
Branch / base: `codex/bug-auto-migrate` from local `main` (`465340b`); one checkout/writer, no additional worktrees.
Origin: [INST-MIG-01](../INST-MIG-01/spec.md) decision D-8 (finding F-1) and note N-1. The owner accepted INST-MIG-01 on 19 December 2026; its handoff suggested this item. Local bug identifier; no GitHub issue exists and none is created.

## Authorization

On 19 December 2026 the owner replied **"Approve as written"** to the specification committed at `b0b281c` (D-1–D-8, AC-01–AC-08, T-01–T-07). This authorizes T-03–T-06 on this branch without further approval for unchanged scope. Merging into local `main` (T-07) still needs the owner's acceptance after delivery.

## Problem

1. **Automatic migration of institutional data (F-1).** `predev` and `prestart` run `src/db/prepare.ts`. It calls `migrateDatabase()` (`src/db/migrate.ts`), which applies every pending migration to the selected target. With `DATABASE_URL` and `PGLITE_DATA_DIR` unset (as in `.env.local` today), the target is `defaultPgliteDirectory()` = `.data/pglite-summer-2026` (`src/db/target.ts`), the institutional database. So `npm run dev` on any branch with a new migration changes real data with no cold backup, no rehearsal and no owner go-ahead. That bypasses the rule in the [recovery runbook](../../operations/DATABASE_RECOVERY.md) and INST-MIG-01: institutional migrations are separate, backed-up, owner-approved operations.
2. **The preview is lost in PowerShell (N-1).** In PowerShell, `npm` is a `.ps1` shim and PowerShell removes the `--` separator. `npm run db:migrate -- --show-target` therefore hands `--show-target` to npm, not to the script, and the migration runs for real. That is what happened on 19 December 2026 (INST-MIG-01 T-06). The runbook and README still give the `-- --show-target` form.

## Inspected behavior (19 December 2026, code only; `.data` not opened)

- **Every caller of `migrateDatabase()`:** `src/db/prepare.ts` (`predev`, `prestart`, `db:prepare`; also `npm run ux:review` with a disposable target), `src/db/migrate.ts` (`db:migrate`), and `scripts/bootstrap-admin-implementation.ts` line 117 (`auth:bootstrap` migrates before issuing a link). `auth:bootstrap` is a third automatic path to the institutional folder.
- **Drizzle writes before it decides.** In `drizzle-orm` 0.45.2, `PgDialect.migrate` first runs `CREATE SCHEMA IF NOT EXISTS drizzle` and `CREATE TABLE IF NOT EXISTS drizzle.__drizzle_migrations`. It then reads the newest `created_at` and applies, in one transaction, every migration whose journal `when` is newer. So a pending check must be a separate read-only query that runs before `migrate()` is called.
- **What "pending" means.** Drizzle compares only `created_at` with `drizzle/meta/_journal.json` `when` (38 entries, `0000`–`0037`). It does not compare hashes. Hash comparison would also be unreliable here: INST-MIG-01 found 8 LF and 30 CRLF migration files.
- **A guard for "the institutional directory" already exists.** `overlapsDefaultPglite(directory)` (`target.ts`) is true when the directory is, contains or lies inside `.data/pglite-summer-2026`, after resolving junctions and symlinks. `db:reset` uses it to refuse the default directory, and `confirmsTarget()` to require `--confirm <target>`. Both checks run before any database import, which the BUG-24 safety group proves with an import tripwire.
- **Disposable targets are already separate.** `npm run ux:review` pins `PGLITE_DATA_DIR` to `.tmp/ux-review/pglite`. The safety harness uses owned runs under `.tmp/safe-01`. `scripts/rehearse-institutional-migration.ts` migrates copies through `scripts/safety/pglite.ts`, not through `migrateDatabase()`. None of these targets overlaps the default directory.
- **`--show-target` opens nothing** and prints a fixed four-line banner plus `Preview only; no database opened.` The BUG-24 safety group checks that text exactly.
- **The time-grid backfill** (`backfillTimeGrids`, RUT-04) runs after every `migrate()`, even when nothing is pending. It is idempotent and only fills terms with no grid. It is unchanged here.
- **Related, not in scope (F-4):** `npm run test:ui` (Playwright) starts `npm run dev` on the configured target, which is the institutional folder unless the operator sets one. Its browser test only reads pages (`/public/routine`, `/attendance`), but it still opens the institutional database while a server runs. After this fix it would refuse to start on pending migrations, like `npm run dev`. Pinning it to a disposable target is a separate item (D-8).

## Decisions for the owner

Approved as written on 19 December 2026; D-3(d) keeps the warning, not the alternative.

| ID | Status | Proposed rule |
|---|---|---|
| **D-1** | **Approved** | **Which targets are protected:** the default institutional PGlite directory, and any `PGLITE_DATA_DIR` that is, contains or lies inside it, including through a junction or symlink (the existing `overlapsDefaultPglite`). Every other PGlite directory, `memory://` and every PostgreSQL target keep migrating automatically: review copies, safety runs, rehearsal copies and disposable clusters. How hosted PostgreSQL is migrated at `prestart` stays with DEP-01. |
| **D-2** | **Approved** | **One choke point:** the check goes inside `migrateDatabase()`, so it covers `predev`, `prestart`, `db:prepare`, `auth:bootstrap` and any script that calls it. On a protected target that already holds a database, it runs a read-only query first. If any migration is pending it stops before Drizzle's `migrate()` runs, so nothing is written, not even Drizzle's journal schema. Only `db:migrate` with a valid `--confirm` (D-4) can tell it to go ahead. |
| **D-3** | **Approved** | **States of the protected directory:** (a) **absent, or a folder with no `PG_VERSION` file** → first-time setup is allowed: create, migrate, load the development dataset, as the README describes for a fresh clone; (b) **a database at the newest migration** → preparation continues as today ("Database ready"); (c) **a database with pending migrations, or with no migration journal at all** → refused (D-6), nothing changed; (d) **a database newer than this checkout** (its newest `created_at` is later than the newest journal entry, for example `main` migrated and an older branch checked out) → a one-line warning naming both levels, then continue, because Drizzle applies nothing in that case. *Alternative for (d): refuse as well.* |
| **D-4** | **Approved** | **`db:migrate` on a protected target needs `--confirm "<target path>"`**, compared after resolving the path, exactly like `db:reset`, and checked before any database import. With no `--confirm`, or a wrong one, it prints the refusal and opens nothing. This is fail-safe in PowerShell: if `--` is dropped, `--confirm` never reaches the script, so it refuses instead of migrating. Disposable targets need no confirmation, as today. *Rejected alternative:* also require `--backup <folder>` and verify its SHA-256 manifest. That is stronger but needs a backup naming and manifest convention in the product, and the runbook already orders the backup first. |
| **D-5** | **Approved** | **A preview that works from PowerShell:** a new script `npm run db:show-target` that runs `tsx src/db/migrate.ts --show-target`. The flag sits inside `package.json`, so no shell can drop it. It prints the existing banner and opens nothing. README and runbook examples change from `npm run <command> -- --show-target` to `npm run <command> '--' --show-target`, which works in PowerShell, cmd and Git Bash, and they name `npm run db:show-target` first. No change to the banner text (the BUG-24 checks stay exact). A `db:status` command that opens the database to list applied and pending migrations is not added. |
| **D-6** | **Approved** | **Plain refusal, exit code 1, so `npm run dev` / `npm start` do not start the server.** The text names the target, the database's last applied migration, the number of pending migrations and their first and last tags, and says "Nothing was changed." It then lists the steps: stop every writer; take a cold backup as in `docs/operations/DATABASE_RECOVERY.md`; run `npm run db:migrate '--' --confirm "<target>"`; start the server again. It also gives the disposable route for development work: set `PGLITE_DATA_DIR` to a copy, or use `npm run ux:review`. No stack trace and no row content. |
| **D-7** | **Approved** | **Tests on disposable data only:** a new safety group `BUG-AUTO-MIGRATE institutional guard (PGlite)`. Each case runs a child process whose working directory is a synthetic project root inside an owned run under `.tmp/safe-01`. That root has its own `.data/pglite-summer-2026`, built from a truncated copy of `drizzle/` so it is genuinely one or more migrations behind. The real `.data` is never a target, and the harness's existing "default PGlite directory metadata unchanged" line must still hold. No PostgreSQL group: the guard never applies to PostgreSQL, so a preview-level case covers that. |
| **D-8** | **Approved** | **Out of scope, kept as follow-ups:** pinning `test:ui` to a disposable target (F-4); hosted PostgreSQL migration policy (DEP-01); hash-drift detection; a `db:status` command; any change under `drizzle/`; any operation on `.data`. |

## Outcome and scope

**Included:** the guard in `migrateDatabase()` (D-1–D-3); the `--confirm` requirement for `db:migrate` on a protected target (D-4); `npm run db:show-target` and PowerShell-safe examples (D-5); the refusal text (D-6); the safety group (D-7); updates to README, `DATABASE_RECOVERY.md`, `SAFE-01-mutation-inventory.md` rows 29–30 and the brief.

**Expected files:** `src/db/migrate.ts`, `src/db/prepare.ts`, `src/db/target.ts` (a small `isProtectedTarget` helper), one new read-only helper (for example `src/db/migration-status.ts`), `scripts/bootstrap-admin-implementation.ts` (print the refusal without a stack trace), `package.json` (one script), `scripts/safety/` (new check and child), `scripts/verify-safety.ts` (register the group), the documents above and this record. No change under `drizzle/` and no Next.js API change. The installed Next.js documentation is read before any change that touches the Next runtime.

**Excluded:** see D-8. Never opening, migrating or resetting `.data` during implementation or verification. No pushes or GitHub updates unless the owner asks.

## Acceptance criteria

All database cases run on synthetic project roots in owned runs, never on `.data`.

| ID | Criterion | Evidence |
|---|---|---|
| AC-01 | A protected directory with pending migrations: `db:prepare`, `predev` (development), `prestart` (production) and `auth:bootstrap` each exit 1 with the D-6 text. The journal row count, the schema list and the folder's file-metadata fingerprint are unchanged. If the database had no `drizzle` schema, it still has none afterwards. | Safety group output |
| AC-02 | A protected directory at the newest migration: preparation succeeds ("Database ready"), the journal is unchanged and existing data is kept. | Safety group output |
| AC-03 | An absent protected directory (fresh clone): preparation creates it, applies every migration and loads the development dataset, as before. | Safety group output |
| AC-04 | Unprotected targets with pending migrations migrate automatically: a `PGLITE_DATA_DIR` elsewhere in the owned run, `memory://`, and the `ux:review` environment. A junction (or symlink) that points to the protected directory is protected. | Safety group output |
| AC-05 | `db:migrate` on a protected target with no `--confirm`, an empty one or a wrong one exits 1, prints "Nothing was changed" and imports no database module (tripwire). With the correct `--confirm` it applies every pending migration in one run, reaching 38 journal rows. A database newer than the checkout gets the D-3(d) warning. | Safety group output |
| AC-06 | `npm run db:show-target`, run from PowerShell in the repository, prints the banner for the configured target and `Preview only; no database opened.` A `db:migrate` call with the arguments PowerShell would leave after dropping `--` (none) refuses on a protected target. During verification no `npm run db:*` command except `db:show-target` runs in the repository root. | Command output, safety group |
| AC-07 | The BUG-24 environment group passes unchanged (preview banners, reset refusals, review pinning). `npm run typecheck`, `npm run lint`, `npm run test:domain` and `npm run build` pass. The full `npm run test:safety` sweep passes with `SAFE01_PG_BIN` set, and reports the default PGlite directory metadata unchanged. | Command output |
| AC-08 | README, runbook and mutation inventory describe the guard, `--confirm`, `db:show-target` and the `'--'` form. No document still recommends `npm run <command> -- --show-target` without the PowerShell note. | Diff review |

## Checklist

- [x] **T-01** Inspect and specify (this document).
- [x] **T-02** Owner approval of D-1–D-8 ("Approve as written", 19 December 2026); recorded and committed.
- [x] **T-03** Read-only pending-migration helper; guard in `migrateDatabase()`; refusal handling in `prepare.ts` and `auth:bootstrap` (AC-01–AC-04).
- [x] **T-04** `--confirm` for `db:migrate` on protected targets, checked before any import; `db:show-target` script (AC-05, AC-06).
- [x] **T-05** Safety group on synthetic roots; register it; run focused, then the full sweep and the standard checks (AC-01–AC-07).
- [x] **T-06** Update README, runbook, mutation inventory, brief and this record (AC-08); present for owner acceptance.
- [x] **T-07** Owner accepted ("Accept and merge", 19 December 2026); merged into local `main` (`--no-ff`, branch kept).

## Verification (19 December 2026)

Implementation commit: `3c9a052`. The institutional `.data/pglite-summer-2026` (at `0037`) was never opened, migrated or reset; the sweep reports its metadata unchanged. The only `npm run db:*` command run in the repository root was `npm run db:show-target`.

| AC | Result | Evidence |
| --- | --- | --- |
| AC-01 | Pass | Safety group "BUG-AUTO-MIGRATE institutional guard (PGlite)": a store one migration behind is refused by `db:prepare`, `predev`, `prestart` and `auth:bootstrap` with the plain D-6 text (no stack); schema, sequences, rows and the file fingerprint unchanged. A populated store without a journal is refused and gains no `drizzle` schema. |
| AC-02 | Pass | Same group: at the newest migration preparation prints "Database ready" and keeps every row. |
| AC-03 | Pass | Same group: an absent folder is created, migrated to 38 journal rows and seeded; `auth:bootstrap` on an absent folder also succeeds. |
| AC-04 | Pass | Same group: a disposable `PGLITE_DATA_DIR`, `memory://` and the `ux:review` environment still migrate automatically. A respelled path (`.data/../.data/PGLITE-SUMMER-2026`) is refused. Through a junction PGlite cannot open the store, so preparation exits non-zero and nothing migrates; `db:migrate` refuses before any import. |
| AC-05 | Pass | Same group: no, empty, wrong and other-path `--confirm` values exit 1 with "Nothing was changed" before any database import (tripwire, proven armed by a PostgreSQL `DATABASE_URL` case); the exact target migrates to 38 in one run; a database newer than the checkout warns and is left unchanged. |
| AC-06 | Pass | PowerShell `npm run db:show-target` in the repository printed the development banner for `.data\pglite-summer-2026` and "Preview only; no database opened." `db:migrate` with no arguments refuses on the protected target (safety group). |
| AC-07 | Pass | `npx tsc --noEmit`, `npm run lint`, `npm run test:domain` and `npm run build` passed. `verify-safety.ts BUG-24` passed (94 precedence/preview cases). Full sweep with `SAFE01_PG_BIN`: 95/95 groups passed (previously 94; PostgreSQL groups ran, none pending), exit 0, "Default PGlite directory metadata unchanged (present); it was never opened." |
| AC-08 | Pass | README (local setup, target preview, PowerShell note, commands table with `db:show-target`), runbook section "Institutional PGlite: migration" and mutation inventory rows 29–30 describe the guard, `--confirm`, `db:show-target` and the `'--'` form. |

Implementation notes (within the approved scope):

- **Empty store counts as fresh.** `auth:bootstrap` imports the database module statically, which creates an empty store before the guard runs. A store with no migration journal *and* no tables is therefore treated as fresh (D-3(a)); a populated store without a journal is still refused (D-3(c)).
- **Junctions.** PGlite cannot open a store through a Windows junction (it fails before migrating). The guard still recognises the junction as protected for `db:migrate`; for preparation the outcome is a non-zero exit with nothing migrated.
- **Warning text.** The D-3(d) warning reads "the institutional database has a migration newer than this checkout's newest (<tag>). Nothing will be migrated; check out the branch that matches it."

## Risks

- **Two processes on the protected folder.** The guard opens the institutional database only where preparation already opens it today. It adds no new process, and it never runs while the harness is under test.
- **Blocking legitimate work.** Once this lands, a branch with a new migration cannot run `npm run dev` on the institutional folder until that folder is migrated through the backed-up route. That is the intent. Feature work uses `npm run ux:review` or a `PGLITE_DATA_DIR` copy.
- **A first-time setup check that is too loose.** "No `PG_VERSION` file" is how PGlite marks an uninitialized folder. A damaged database that lost that file would be treated as new and seeded on top. That is no worse than today; restoring a damaged folder follows the runbook.

## Handoff

Delivered and merged. The owner replied "Accept and merge" on 19 December 2026 covering `3c9a052` and `7f3de67`; `codex/bug-auto-migrate` was merged into local `main` with `--no-ff` and kept; nothing is pushed. Next: the owner chooses the next bounded item from local `main` (suggested: pin `test:ui` to a disposable target, INST-MIG-01 finding F-4), inspection and specification only.
