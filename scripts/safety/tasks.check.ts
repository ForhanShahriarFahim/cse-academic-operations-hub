/** TASK-01B: forward migration 0030 from a populated database, its constraints, the task and duty scenarios through the real actions, and disposable recovery/reapply. */
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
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

// The exact 0029 state: 0030's tables removed.
const DEMIGRATE = `drop table duty_assignees; drop table duties; drop table personal_task_items; drop table personal_tasks;
  delete from drizzle.__drizzle_migrations where created_at >= 1795737600000`;
const user = "(select min(id) from portal_users)";
const term = "(select min(id) from academic_terms where status='active')";
const group = `(select min(id) from teaching_groups where term_id=${term})`;
const cse = "(select id from departments where code='CSE')";
const ROWS = `insert into personal_tasks (user_id, title, due_date, due_minutes, priority, link_kind, teaching_group_id, repeat_kind)
    values (${user}, 'Bring lab kits', '2026-06-21', 600, 'high', 'course', ${group}, 'before_class');
  insert into personal_task_items (task_id, position, text, done) values ((select max(id) from personal_tasks), 0, 'Count multimeters', true);
  insert into duties (department_id, term_id, title, due_date, created_by_user_id) values (${cse}, ${term}, 'Submit class-test marks', '2026-06-25', ${user});
  insert into duty_assignees (duty_id, teacher_id, done_at, done_by_user_id, note) values ((select max(id) from duties), (select min(id) from teachers), '2026-06-24T10:00:00Z', ${user}, 'Uploaded');
  insert into duty_assignees (duty_id, teacher_id) values ((select max(id) from duties), (select max(id) from teachers where status='active'))`;

async function rejects(h: SafetyHandle, sql: string, message: string) {
  await assert.rejects(h.client.query(sql), Error, message);
}

async function exercise(factory: DatabaseFactory) {
  const lines: string[] = [], database = await factory("task01b migration");
  try {
    await withHandle(database, async h => {
      // Populated 0029 database (both fixture terms) → 0030.
      await database.migrate(h); const summer = await populateSummerFixture(h.db); await populateSpringFixture(h.db, summer);
      await h.exec(DEMIGRATE);
      const before = await fingerprintDatabase(h.client);
      await database.migrate(h); const after = await fingerprintDatabase(h.client);
      for (const [name, value] of Object.entries(before.tables)) if (name !== "drizzle.__drizzle_migrations") assert.deepEqual(after.tables[name], value, name);
      assert.deepEqual((await h.client.query("select (select count(*)::int from personal_tasks) as t, (select count(*)::int from duties) as d")).rows[0], { t: 0, d: 0 }, "nothing preloaded");
      await database.migrate(h); assert.deepEqual(await fingerprintDatabase(h.client), after, "repeat migration is identical");
      await h.exec(ROWS);
      await rejects(h, `insert into personal_tasks (user_id, title, due_minutes) values (${user}, 'No date', 600)`, "a time needs a date");
      await rejects(h, `insert into personal_tasks (user_id, title, link_kind) values (${user}, 'Half a link', 'class')`, "a class link needs its group, date and slot");
      await rejects(h, `insert into personal_tasks (user_id, title, due_date, repeat_kind) values (${user}, 'Repeats', '2026-06-21', 'before_class')`, "before each class needs a course link");
      await rejects(h, `insert into personal_tasks (user_id, title, due_date, repeat_kind, repeat_weekdays) values (${user}, 'Weekly', '2026-06-21', 'weekly', 0)`, "weekly needs a day");
      await rejects(h, `insert into personal_tasks (user_id, title) values (${user}, ' x ')`, "titles are trimmed, 2 or more characters");
      await rejects(h, "insert into duty_assignees (duty_id, teacher_id) select duty_id, teacher_id from duty_assignees limit 1", "one row per teacher and duty");
      await rejects(h, "update duties set status = 'cancelled', ended_at = now()", "a cancelled duty needs a reason");
      await rejects(h, "update duty_assignees set note = 'x' where done_at is null", "a note needs a completion");
      await h.exec("delete from personal_tasks");
      assert.equal((await h.client.query<{ n: number }>("select count(*)::int as n from personal_task_items")).rows[0].n, 0, "checklist items go with their task");
      lines.push("Populated 0029→0030 adds empty task and duty tables without touching any other table or existing value; repeat migration is identical; the checks refuse a time without a date, an incomplete link, a repeat without its date, days or course, untrimmed titles, a second row per duty and teacher, a cancellation without a reason and a note without a completion; deleting a task removes its checklist.");
    });
  } finally { await database.dispose(); }
  const child = path.join(REPO_ROOT, "scripts/safety/children/tasks-scenarios.ts");
  if (!existsSync(child)) return lines;
  const scenarios = await factory("task01b scenarios");
  try {
    await withHandle(scenarios, async h => { await scenarios.migrate(h); await populateSummerFixture(h.db); await setAuditInsertFault(h, false); });
    const result = await scenarios.runChild(child, [], { BETTER_AUTH_SECRET: "synthetic-task-01b-preview-test-secret-only" });
    assert.equal(result.status, 0, result.stderr.slice(-9000) || result.stdout.slice(-6000));
    lines.push(...(result.report as { lines: string[] }).lines);
  } finally { await scenarios.dispose(); }
  return lines;
}

async function populated(h: Pick<SafetyHandle, "exec" | "db">) { await populateSummerFixture(h.db as never); await h.exec(ROWS); }

async function pgliteRecovery(lines: string[]) {
  const source = createOwnedRun("task01b backup"), restored = createOwnedRun("task01b restore"), backup = newBackupLocation("task01b");
  try {
    const h = await openOwnedPglite(source); try { await migrateOwned(h); await populated({ db: h.db as never, exec: q => h.client.exec(q).then(() => undefined) }); } finally { await h.close(); }
    const manifest = await createColdBackup(source, backup); assert.deepEqual((await restoreColdBackup(backup, restored)).fingerprint, manifest.fingerprint);
    const r = await openOwnedPglite(restored); try { await migrateOwned(r); } finally { await r.close(); }
    const again = await openOwnedPglite(restored); try { assert.deepEqual(await fingerprintDatabase(again.client as never), manifest.fingerprint, "reapplying migrations to the restore changes nothing"); } finally { await again.close(); }
    lines.push("Cold PGlite backup/separate restore of a database with a repeating personal task, its checklist and a duty with two assignees has an identical full fingerprint, and reapplying migrations to the restore changes nothing.");
  } finally { removeOwnedRun(source); removeOwnedRun(restored); removeBackup(backup); }
}
async function postgresRecovery(cluster: PgCluster, lines: string[]) {
  const source = await cluster.createDatabase("safe01_tasks_backup"), restored = await cluster.createDatabase("safe01_tasks_restore"), backup = newBackupLocation("task01b PG"),
    key = path.join(cluster.run.root, "task01b.key"); createKeyFile(key);
  try {
    const h = openPostgres(source); try { await postgresDatabase(source, async () => {}).migrate(h); await populated(h); } finally { await h.close(); }
    const manifest = await createEncryptedBackup(cluster, source, backup, key); assert.deepEqual((await restoreEncryptedBackup(cluster, backup, key, restored, source)).fingerprint, manifest.fingerprint);
    const r = openPostgres(restored); try { await postgresDatabase(restored, async () => {}).migrate(r); assert.deepEqual(await fingerprintDatabase(r.client), manifest.fingerprint, "reapply"); } finally { await r.close(); }
    lines.push("Encrypted PostgreSQL backup/separate restore of a database with a repeating personal task, its checklist and a duty with two assignees has an identical full fingerprint, and reapplying migrations to the restore changes nothing.");
  } finally { await cluster.dropDatabase(source); await cluster.dropDatabase(restored); removeBackup(backup); }
}

export async function checkTasks() { const lines = await exercise(pgliteFactory); await pgliteRecovery(lines); return lines; }
export async function checkTasksPostgres(bin: string | undefined) {
  return withDisposableCluster(bin, async cluster => { const lines = [`Disposable PostgreSQL ${cluster.version}`, ...await exercise(factoryFor(cluster))]; await postgresRecovery(cluster, lines); return lines; });
}
