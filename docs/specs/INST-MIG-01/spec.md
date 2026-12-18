# INST-MIG-01 — Back up and migrate the institutional database to 0037

Combined specification, sole checklist, verification record and handoff for a bounded operations task.

Status: **Accepted ("Accept and merge", 19 December 2026) and merged into local `main`; institutional database at `0037`**
Updated: 19 December 2026 (Asia/Dhaka)
Branch / base: `codex/inst-mig-01` from `main` (`f4fb5fe`); one checkout/writer, no additional worktrees.
Origin: every delivery since ROM-01A left "migrating the institutional database" as a separate, backed-up, owner-approved operation. On 18 December 2026 the owner chose it ("Institutional migration") from the BUG-GOV-01B-FIXTURE handoff options. No GitHub issue exists; none is created.

## Authorization and decisions

On 18 December 2026 the owner selected **"Institutional migration"** for inspection and specification (`8c78638`), then replied **"Approve as written"** to D-1–D-8, AC-01–AC-08 and T-01–T-07. This authorizes T-03–T-05 now; T-06 (migrating `.data`) still needs the separate go-ahead in D-5.

| ID | Status | Approved rule |
|---|---|---|
| **D-1** | **Approved** | **Target:** apply every pending migration up to and including `0037` in one `npm run db:migrate` run. Drizzle's PGlite migrator applies all pending migrations in one transaction, so the run either reaches `0037` or changes nothing. No partial target (for example stopping at `0021`). |
| **D-2** | **Approved** | **Inspection on a copy only:** the current migration level and a census are read from a throwaway copy of the new cold backup in an owned run under `.tmp/safe-01`, as in BUG-29 and TCH-01. Records and chat carry table names, row counts and digests only — no names, phone numbers, emails, marks or other row content. The copy is deleted afterwards. |
| **D-3** | **Approved** | **Refusal or failure stops the operation:** if any migration fails on the rehearsal copy (for example the `0013` preflight finding more than one active term, the `0017` preflight finding duplicate or double-published routine versions, or a `0015` trigger/check rejecting a legacy row), the institutional database is not touched. The record gives the failing migration, its message and counts only. Any data remediation needs a new, separately approved decision. |
| **D-4** | **Approved** | **Expected changes only:** after migration, every table that existed before has identical rows except the changes the migrations are written to make (listed under *Expected data changes*). The real run must produce exactly the same fingerprint difference as the rehearsal. |
| **D-5** | **Approved** | **Second go-ahead before touching real data:** after the backup and a clean rehearsal, work stops and the rehearsal result is shown. The owner confirms that nothing is using `.data` (no `npm run dev`, `npm start`, review or `db:*` command) and replies with a go-ahead before `db:migrate` runs on `.data/pglite-summer-2026`. |
| **D-6** | **Approved** | **Post-migration check without reading private data:** Claude checks the migration journal, the fingerprint comparison and `/api/health` on a briefly started local server, then stops it. The owner signs in and inspects the real pages (My day, Routine, Attendance, Extra load, Settings, People & Access) themselves. Claude does not browse institutional pages or capture screenshots of them. |
| **D-7** | **Approved** | **Backup and rollback:** a new cold backup `pglite-summer-2026-pre-INST-MIG-01-<yyyyMMdd-HHmm>` and its `.sha256.csv` manifest go to `F:\AI\backups\academic-operations-portal\` beside the three existing backups, which are kept. Rollback is the runbook restore: move the migrated folder aside as `.data\pglite-summer-2026-replaced-<stamp>` (never delete it) and copy the backup back after its hashes verify. |
| **D-8** | **Approved** | **Out of scope, recorded as a follow-up:** `npm run dev` / `npm start` run `src/db/prepare.ts`, which migrates the default institutional directory automatically with no backup (see finding F-1). This task does not change that; a separate bug item is proposed to make automatic preparation refuse pending migrations on the institutional directory unless an explicit, backed-up command is used. |

## Inspected baseline (18 December 2026, without opening the database)

1. **Last recorded institutional migration:** `0009` on 2 October 2026 ([TCH-01 record](../TCH-01/verification.md#institutional-migration-2-october-2026)): journal count 9 → 10, after backup `pglite-summer-2026-pre-TCH-01-20261002-1437`. No later document records an institutional migration. BUG-25 (11 November) states `0017` was not applied, and ATT-03A and CAL-01 state `0019`/`0020` were not applied. *Correction:* later handoffs that say "migrating `0022`–`00xx`" imply the database was at `0021`; no record supports that.
2. **The folder was written after that:** `.data/pglite-summer-2026` was last written on **18 November 2026 at 07:41**. It now holds 1,227 files and 60,407,903 bytes, against 1,226 files and about 57.6 MB after `0009`. On 18 November the newest migration on any branch was `0018`. So the level is somewhere from `0009` to `0018`.
3. **Why it is uncertain (F-1):** `predev`/`prestart` run `src/db/prepare.ts`, which calls `migrateDatabase()` on the default directory. `.env.local` sets neither `DATABASE_URL` nor `PGLITE_DATA_DIR`, so any `npm run dev` from this checkout targets the institutional folder and applies whatever migrations the checked-out branch has. The single extra file suggests few or no new tables, but only the journal can tell. D-2 reads it on a copy.
4. **Pending migrations:** up to 28 (`0010`–`0037`). Most are additive (new tables, columns, checks, unique indexes). Ones that act on existing rows or can refuse existing data:
   - `0013_one-active-term`: preflight refuses if more than one term is `active`.
   - `0014_term-workspace`: inserts the `term_context` singleton.
   - `0015_batch-records`: backfills `batch_term_placements` count/source/origin from legacy cohort counts; adds a validation trigger.
   - `0017_unique-publication-versions`: preflight refuses duplicated version numbers or more than one published version per term.
   - `0037_institution-profile-and-decisions`: inserts the institution profile singleton and 21 open decision-register rows.
   - After the SQL migrations, `backfillTimeGrids` creates time grids for terms that have none (already applied with RUT-04 if present).
5. **No writer at inspection time:** no `node.exe` process was running. `postmaster.pid` in the folder is PGlite's placeholder (pid `-42`), also present in all three earlier backups; it is not a crash sign. The PGlite time zone remains `Etc/GMT-6`.
6. **Working tree:** three unrelated unstaged edits (`next-env.d.ts` rewritten by `next dev`; two `output/perf-01/verified-*.json` query plans where the planner now picks `tg_term_id_uq`) are left untouched and unstaged.

## Outcome and scope

**Included:** a verified cold backup; a rehearsal of all pending migrations on a copy with a before/after census; after the owner's go-ahead, `npm run db:migrate` on `.data/pglite-summer-2026` to `0037`; post-migration verification; records, brief and handoff.

**Excluded:** any `src/` or `drizzle/` change; data remediation of any kind; `db:reset`; changing `prepare.ts` (D-8); hosted PostgreSQL; pushing or GitHub updates unless the owner asks.

**Files added:** `scripts/rehearse-institutional-migration.ts` (modelled on `scripts/rehearse-time-zone-migration.ts`: copies a source folder into an owned run, refuses to write to `.data`, prints counts and digests only) and this record.

## Expected data changes (D-4)

Pre-existing tables must be row-identical except:

- `batch_term_placements`: `student_count`, `count_source`, `count_origin` set by `0015` (only if `0015` is pending);
- rows inserted by migrations into new tables (`term_context` by `0014`; `institution_profile` and 21 `institutional_decisions` by `0037`; no other pending migration inserts rows);
- columns added with defaults (for example `meetings.revision = 1`), which change row digests of those tables in a predictable way. The rehearsal lists each such table and the real run must match it exactly.

## Acceptance criteria

| ID | Criterion | Evidence |
|---|---|---|
| AC-01 | Before any copy, no process writes to `.data` (process list, ports 3000/3100) and the owner has confirmed it. | Recorded checks |
| AC-02 | The cold backup exists outside the repository with a SHA-256 manifest, and every file matches the source by hash. | File count, bytes, manifest digest |
| AC-03 | The rehearsal reports the starting journal level, applies all pending migrations to a copy in one run, ends at 38 journal rows (`0000`–`0037`), and lists every table difference; all match *Expected data changes*. Or it fails and D-3 applies. | Rehearsal output |
| AC-04 | No private row content appears in any record, commit or chat. | Diff review |
| AC-05 | After the owner's go-ahead, `npm run db:migrate -- --show-target` names `.data/pglite-summer-2026` (PGlite, development), then `npm run db:migrate` succeeds. | Command output |
| AC-06 | The migrated database's fingerprint difference from the backup equals the rehearsal's exactly, and `/api/health` reports healthy. | Comparison output |
| AC-07 | The backup restores cleanly to a throwaway copy (hashes verify, opens, fingerprint equals the pre-migration census), proving rollback. | Rehearsal output |
| AC-08 | `npx tsc --noEmit` and `npm run lint` pass with the new script. No `src/` or `drizzle/` file changes. | Commands, diff stat |

## Checklist

- [x] **T-01** Inspect and specify (this document).
- [x] **T-02** Owner approval of D-1–D-8 ("Approve as written", 18 December 2026); approval committed.
- [x] **T-03** Confirm no writer (AC-01); take the cold backup and manifest; verify by hash (AC-02). See *Verification*.
- [x] **T-04** Write `scripts/rehearse-institutional-migration.ts`; typecheck and lint (AC-08); run it on a copy of the backup: journal level, census, migrate, compare, restore check (AC-03, AC-07). Remove the copies. See *Verification*.
- [x] **T-05** Stop and present the rehearsal result; get the owner's go-ahead (D-5): "Migrate now", 19 December 2026.
- [x] **T-06** Migrate `.data/pglite-summer-2026` (AC-05); verify (AC-06). Health check left to the owner's own server start (see N-2); owner page inspection pending (D-6).
- [x] **T-07** Record verification, update the brief, delivery plan and memory; owner acceptance ("Accept and merge", 19 December 2026); merge into local `main` (`--no-ff`, branch retained).

## Verification

### T-03 — no writer and cold backup (19 December 2026)

- **AC-01:** no `node.exe` process; nothing listening on ports 3000, 3100 or 3127; `DATABASE_URL` and `PGLITE_DATA_DIR` unset; the newest file in `.data/pglite-summer-2026` dated 18 November 2026, 07:41. The owner confirmed nothing was using `.data` ("Confirmed, take the backup").
- **AC-02:** backup `F:\AI\backups\academic-operations-portal\pglite-summer-2026-pre-INST-MIG-01-20261219-0000` with `….sha256.csv` beside it (manifest SHA-256 `A14D6A9C…0B2697`). 1,227 files, 60,407,903 bytes. The source was unchanged during the copy, and every copied file equals its source by SHA-256. The three earlier backups are kept.

### T-04 — rehearsal on copies (19 December 2026)

`npx tsx scripts/rehearse-institutional-migration.ts rehearse --backup <backup>` (20 s; copies only, under `.tmp/safe-01`, removed afterwards):

- The backup matches its manifest. The copy opens in session zone `Etc/GMT-6`.
- **Actual level: 10 migrations applied, last `0009_teacher-records`.** The 18 November write did not migrate anything. Every applied row has its journal timestamp and the SQL hash of this checkout's file (8 LF, 2 CRLF). 40 tables, 1,573 rows.
- **AC-03:** all 28 pending migrations (`0010`–`0037`) applied in one run, including the `0013` and `0017` preflights, ending at 38 journal rows and 71 tables. In 39 of the 40 pre-existing tables every pre-existing column is row-identical. The exception is `drizzle.__drizzle_migrations` (10 → 38 rows). The three `0015` backfill columns of `batch_term_placements` were excluded from the comparison, as approved. No table or column was removed. The time-grid backfill added nothing.
- Columns added to 12 pre-existing tables, with the defaults the accepted specifications chose: `rooms`, `batches` (`is_draft` false); `academic_terms` (`managed_setup` false); `attendance_sessions` (existing sessions become `draft` with `schedule_basis` `unrecorded`, per ATT-03A D-5 and ATT-03B); `external_commitments` (`lifecycle_status` `active`); `teachers` (`publish_phone`, `publish_email` true), `class_representatives` and `department_contacts` (`publish_phone` true), per AUTH-01A; `revision` counters on `rooms`, `courses`, `batches`, `academic_terms`, `batch_term_placements`, `meetings`, `external_commitments`; `class_change_id` links.
- 31 tables created. Rows inserted: `term_context` 1, `institution_profile` 1, `institutional_decisions` 21, as expected.
- **AC-07:** a fresh copy of the backup opens with the pre-migration fingerprint (schema, sequences, every table's rows).
- **AC-04:** the output and this record hold table and column names, counts and hashes only. The summary is kept in the ignored `.tmp/inst-mig-01/rehearsal.json` for the T-06 comparison.
- **AC-08:** `npx tsc --noEmit` and `npx eslint scripts/rehearse-institutional-migration.ts` pass. No `src/` or `drizzle/` file changed.

**What changes for users after T-06:** existing attendance sessions show as unsubmitted drafts. Teachers' phones and emails, and class representatives' and department contacts' phones, appear in the *next* routine publication unless opted out on the teacher page or `/publications`. Earlier publications stay as they were.

### T-06 — institutional migration (19 December 2026, about 00:06)

The owner replied **"Migrate now"** to the rehearsal result (D-5).

- **AC-01 again:** no `node.exe` process, nothing listening on ports 3000/3100/3127, newest file in the folder still 18 November 07:41.
- **AC-05:** the command run from PowerShell was `npm run db:migrate -- --show-target`, which **applied the migration instead of previewing it** (N-1). Its banner showed the intended target: `Command: db:migrate`, `Environment: development`, `Mode: pglite`, `Target: …\.data\pglite-summer-2026`. Then `Database migrations applied (pglite)`. The folder now holds 1,442 files.
- **AC-06:** `npx tsx scripts/rehearse-institutional-migration.ts verify --backup <backup> --writers-stopped`. The backup still matches its manifest. The folder was copied (unchanged during the copy) into an owned run and compared with a copy of the backup. 38 applied migrations match this checkout's files (8 LF, 30 CRLF). **The summary is identical to the rehearsal's:** same level (`0009` → `0037`), 71 tables, 39 of 40 pre-existing tables row-identical in every pre-existing column, only the journal grown (10 → 38), the same added columns, the same 31 created tables and inserted rows (`term_context` 1, `institution_profile` 1, `institutional_decisions` 21). Nothing removed. The copies were deleted.

### Notes

- **N-1 — preview skipped by accident.** In PowerShell the `--` separator is dropped before `npm` sees it, so `--show-target` went to npm, not to the script, and `db:migrate` ran. The owner had already authorized the migration, the target was the intended folder and the writer check had just passed, so the outcome is as approved, but the preview step in AC-05 did not happen. From PowerShell, preview with `npx tsx src/db/migrate.ts --show-target` (or `npm run db:migrate '--' --show-target`). This is added to the proposed D-8 follow-up.
- **N-2 — health check left to the owner.** D-6 had Claude start a local server briefly for `/api/health`. The app has no graceful PGlite close, and a hard stop has corrupted a PGlite review copy in this repository before, so Claude did not start a server on the institutional folder. The T-06 verify step opened a copy of the migrated folder and read every table, which is a stronger check than the route's `select 1`. The owner starts `npm run dev` for the page inspection, opens `/api/health`, and stops the server with Ctrl+C.

## Recovery

If `db:migrate` fails on the real folder, the transaction rolls back and nothing changes; the record names the error. If the migrated database misbehaves after T-06, restore per D-7 and the [runbook](../../operations/DATABASE_RECOVERY.md#institutional-pglite-restore-manual-not-yet-exercised); the migrated folder is kept aside, never deleted.

## Handoff

Owner acceptance: on 19 December 2026 the owner replied **"Accept and merge"** to the T-06 delivery (`78b46aa`). The owner's own page inspection and `/api/health` check (N-2) were left to the owner and were not observed by Claude. Nothing was pushed; no GitHub issue exists for this task.

Next action: none for INST-MIG-01. The next session starts from local `main`; the owner chooses the next bounded item, with inspection and specification only. Suggested: the D-8 follow-up (automatic `predev`/`prestart` preparation must refuse pending migrations on the institutional folder; a PowerShell-safe preview, N-1). From now on, any new migration reaches the institutional folder only through a separate backed-up operation like this one; until D-8 lands, `npm run dev` on a branch with a new migration would apply it automatically. Other options from the earlier handoff remain: `DEP-01A / #19`, `RUT-03 / #3` (needs D-05 answers), external-gate `AUTH-01B / #1`.
