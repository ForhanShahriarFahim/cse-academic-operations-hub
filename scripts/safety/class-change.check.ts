/** RUT-05A: forward migration 0026 from a populated database, constraints, class-change scenarios and disposable recovery/reapply. */
import assert from "node:assert/strict";
import path from "node:path";
import { pgliteFactory, withHandle, openPostgres, postgresDatabase, type DatabaseFactory, type SafetyHandle } from "./database";
import { populateSpringFixture, populateSummerFixture } from "./fixture";
import { fingerprintDatabase } from "./fingerprint";
import { setAuditInsertFault } from "./faults";
import { withDisposableCluster, type PgCluster } from "./pg-cluster";
import { factoryFor } from "./postgres.check";
import { REPO_ROOT } from "./targets";
import { createOwnedRun, migrateOwned, openOwnedPglite, removeOwnedRun } from "./pglite";
import { createColdBackup, newBackupLocation, removeBackup, restoreColdBackup } from "./pglite-backup";
import { createEncryptedBackup, createKeyFile, restoreEncryptedBackup } from "./pg-backup";

// The exact 0025 state: 0026's tables, column, trigger function and widened basis check removed.
// RUT-05B's 0027 link to class_changes is removed first, so the 0025 state stays exact as later migrations are added.
const DEMIGRATE = `drop index if exists extra_load_classes_change_teacher_uq; alter table extra_load_classes drop column if exists class_change_id;
  alter table attendance_sessions drop constraint attendance_sessions_basis_ck; alter table attendance_sessions drop column class_change_id;
  drop table class_change_teachers; drop table class_change_rooms; drop table class_changes; drop function class_changes_guard();
  alter table attendance_sessions add constraint attendance_sessions_basis_ck check ((schedule_basis = 'routine' and meeting_id is not null and unscheduled_kind is null and unscheduled_reason is null)
    or (schedule_basis = 'unscheduled' and meeting_id is null and unscheduled_kind in ('makeup', 'extra', 'moved', 'other') and unscheduled_reason is not null)
    or (schedule_basis = 'unrecorded' and unscheduled_kind is null and unscheduled_reason is null));
  delete from drizzle.__drizzle_migrations where created_at >= 1795392000000`;
const ORIGINAL = "select id, term_id, teaching_group_id, teacher_id, meeting_id, class_date::text, phase, start_minutes, end_minutes, status, revision, schedule_basis, unscheduled_kind, unscheduled_reason from attendance_sessions order by id";
const COPY = `'{"source":"published","version":1,"dayOfWeek":0,"startMinutes":540,"endMinutes":615,"roomIds":[],"teacherIds":[]}'::jsonb`;
const target = `(select min(id) from academic_terms where status='active'), (select min(id) from teaching_groups g where g.term_id=(select min(id) from academic_terms where status='active')),
  (select min(id) from meetings), 540, 615`;
const recorder = "(select min(id) from portal_users)";
// A cancel and a stand-alone make-up with its room and teacher, written directly, for recovery fingerprints.
const CHANGE_ROWS = `insert into class_changes (term_id, teaching_group_id, meeting_id, start_minutes, end_minutes, kind, class_date, routine_copy, reason_category, note, recorded_by_user_id)
    values (${target}, 'cancel', '2026-06-20', ${COPY}, 'teacher_unavailable', 'Synthetic cancellation', ${recorder});
  insert into class_changes (term_id, teaching_group_id, meeting_id, start_minutes, end_minutes, kind, class_date, note, recorded_by_user_id)
    values (${target.replace("(select min(id) from meetings)", "null")}, 'makeup', '2026-06-21', 'Synthetic make-up', ${recorder});
  insert into class_change_rooms (change_id, room_id) values ((select max(id) from class_changes), (select min(id) from rooms));
  insert into class_change_teachers (change_id, teacher_id) values ((select max(id) from class_changes), (select min(id) from teachers));`;

async function exercise(factory: DatabaseFactory) {
  const lines: string[] = [], database = await factory("rut05a migration");
  try {
    await withHandle(database, async h => {
      // Populated 0025 database (both fixture terms, attendance with every earlier basis, publications) → 0026.
      await database.migrate(h); const summer = await populateSummerFixture(h.db); await populateSpringFixture(h.db, summer);
      await h.exec(`update attendance_sessions set schedule_basis='routine' where id=(select min(id) from attendance_sessions) and meeting_id is not null`);
      await h.exec(DEMIGRATE);
      const before = await fingerprintDatabase(h.client), originalRows = (await h.client.query(ORIGINAL)).rows;
      await database.migrate(h); const after = await fingerprintDatabase(h.client);
      for (const [name, value] of Object.entries(before.tables)) if (!["drizzle.__drizzle_migrations", "public.attendance_sessions", "public.extra_load_classes"].includes(name)) assert.deepEqual(after.tables[name], value, name);
      assert.deepEqual((await h.client.query(ORIGINAL)).rows, originalRows, "existing session values are unchanged");
      assert.ok(originalRows.length > 0, "the fixture has attendance sessions");
      // 0027 (re-applied here) only adds an empty link column to extra-load records; RUT-05B checks it in full.
      assert.deepEqual((await h.client.query("select count(*)::int as n from extra_load_classes where class_change_id is not null")).rows[0], { n: 0 });
      assert.deepEqual((await h.client.query("select count(*)::int as n from attendance_sessions where class_change_id is not null")).rows[0], { n: 0 });
      assert.deepEqual((await h.client.query("select count(*)::int as n from class_changes")).rows[0], { n: 0 }, "the migration writes no change rows");
      await database.migrate(h); assert.deepEqual(await fingerprintDatabase(h.client), after, "repeat migration is identical");
      await h.exec(CHANGE_ROWS);
      const cancelId = (await h.client.query<{ id: number }>("select min(id) as id from class_changes")).rows[0].id;
      const insert = (columns: string, values: string) => `insert into class_changes (term_id, teaching_group_id, meeting_id, start_minutes, end_minutes, ${columns}, recorded_by_user_id) values (${target}, ${values}, ${recorder})`;
      for (const [label, statement] of [
        ["unknown kind", insert("kind, class_date, routine_copy, note", `'swap', '2026-06-27', ${COPY}, 'Valid note'`)],
        ["cancel without reason", insert("kind, class_date, routine_copy, note", `'cancel', '2026-06-27', ${COPY}, 'Valid note'`)],
        ["cancel without copy", insert("kind, class_date, reason_category, note", `'cancel', '2026-06-27', 'other', 'Valid note'`)],
        ["short note", insert("kind, class_date, routine_copy, reason_category, note", `'cancel', '2026-06-27', ${COPY}, 'other', 'no'`)],
        ["untrimmed note", insert("kind, class_date, routine_copy, reason_category, note", `'cancel', '2026-06-27', ${COPY}, 'other', ' padded note '`)],
        ["second active cancel", insert("kind, class_date, routine_copy, reason_category, note", `'cancel', '2026-06-20', ${COPY}, 'other', 'Duplicate'`)],
        ["substitute without teacher", insert("kind, class_date, routine_copy, note", `'substitute', '2026-06-27', ${COPY}, 'Valid note'`)],
        ["make-up with a meeting", insert("kind, class_date, note", `'makeup', '2026-06-27', 'Valid note'`)],
        ["inverted time", `update class_changes set start_minutes=700, end_minutes=600 where id=${cancelId}`],
        ["withdrawn without reason", `update class_changes set status='withdrawn', withdrawn_at=now(), withdrawn_by_user_id=${recorder} where id=${cancelId}`],
        ["edit a recorded change", `update class_changes set note='Edited note' where id=${cancelId}`],
        ["delete a change", `delete from class_changes where id=${cancelId}`],
        ["class_change session without change", `update attendance_sessions set schedule_basis='class_change', meeting_id=null, class_change_id=null where id=(select min(id) from attendance_sessions)`],
        ["unscheduled session with change", `update attendance_sessions set schedule_basis='unscheduled', meeting_id=null, unscheduled_kind='extra', unscheduled_reason='Valid reason', class_change_id=${cancelId} where id=(select min(id) from attendance_sessions)`],
        ["unknown change link", `update attendance_sessions set class_change_id=999999 where id=(select min(id) from attendance_sessions)`],
      ]) await assert.rejects(h.client.query(statement), Error, label);
      await h.exec(`update class_changes set status='withdrawn', withdrawn_at=now(), withdrawn_by_user_id=${recorder}, withdraw_reason='Synthetic withdrawal' where id=${cancelId}`);
      lines.push("Populated 0025→0026 adds class changes without touching any other table or existing session value; no change rows or links are written; repeat migration is identical; kind, per-kind field, note, time, one-active-per-occurrence, withdraw-only, no-delete and session basis/link constraints are enforced; withdrawal with a reason is allowed.");
    });
  } finally { await database.dispose(); }
  const scenarios = await factory("rut05a scenarios");
  try {
    await withHandle(scenarios, async h => { await scenarios.migrate(h); await populateSummerFixture(h.db); await setAuditInsertFault(h, false); });
    const child = await scenarios.runChild(path.join(REPO_ROOT, "scripts/safety/children/class-change-scenarios.ts"), [], {
      BETTER_AUTH_SECRET: "synthetic-rut-05a-preview-test-secret-only",
    });
    assert.equal(child.status, 0, child.stderr.slice(-9000) || child.stdout.slice(-6000));
    lines.push(...(child.report as { lines: string[] }).lines);
  } finally { await scenarios.dispose(); }
  return lines;
}

async function populated(h: Pick<SafetyHandle, "exec" | "db">) { await populateSummerFixture(h.db as never); await h.exec(CHANGE_ROWS); }

async function pgliteRecovery(lines: string[]) {
  const source = createOwnedRun("rut05a backup"), restored = createOwnedRun("rut05a restore"), backup = newBackupLocation("rut05a changes");
  try {
    const h = await openOwnedPglite(source); try { await migrateOwned(h); await populated({ db: h.db as never, exec: q => h.client.exec(q).then(() => undefined) }); } finally { await h.close(); }
    const manifest = await createColdBackup(source, backup); assert.deepEqual((await restoreColdBackup(backup, restored)).fingerprint, manifest.fingerprint);
    const r = await openOwnedPglite(restored); try { await migrateOwned(r); } finally { await r.close(); }
    const again = await openOwnedPglite(restored); try { assert.deepEqual(await fingerprintDatabase(again.client as never), manifest.fingerprint, "reapplying migrations to the restore changes nothing"); } finally { await again.close(); }
    lines.push("Cold PGlite backup/separate restore of a database with a cancellation and a make-up (room and teacher) has an identical full fingerprint, and reapplying migrations to the restore changes nothing.");
  } finally { removeOwnedRun(source); removeOwnedRun(restored); removeBackup(backup); }
}
async function postgresRecovery(cluster: PgCluster, lines: string[]) {
  const source = await cluster.createDatabase("safe01_rut05a_backup"), restored = await cluster.createDatabase("safe01_rut05a_restore"), backup = newBackupLocation("rut05a PG"), key = path.join(cluster.run.root, "rut05a.key"); createKeyFile(key);
  try {
    const h = openPostgres(source); try { await postgresDatabase(source, async () => {}).migrate(h); await populated(h); } finally { await h.close(); }
    const manifest = await createEncryptedBackup(cluster, source, backup, key); assert.deepEqual((await restoreEncryptedBackup(cluster, backup, key, restored, source)).fingerprint, manifest.fingerprint);
    const r = openPostgres(restored); try { await postgresDatabase(restored, async () => {}).migrate(r); assert.deepEqual(await fingerprintDatabase(r.client), manifest.fingerprint, "reapply"); } finally { await r.close(); }
    lines.push("Encrypted PostgreSQL backup/separate restore of a database with a cancellation and a make-up (room and teacher) has an identical full fingerprint, and reapplying migrations to the restore changes nothing.");
  } finally { await cluster.dropDatabase(source); await cluster.dropDatabase(restored); removeBackup(backup); }
}

export async function checkClassChanges() { const lines = await exercise(pgliteFactory); await pgliteRecovery(lines); return lines; }
export async function checkClassChangesPostgres(bin: string | undefined) {
  return withDisposableCluster(bin, async cluster => { const lines = [`Disposable PostgreSQL ${cluster.version}`, ...await exercise(factoryFor(cluster))]; await postgresRecovery(cluster, lines); return lines; });
}
