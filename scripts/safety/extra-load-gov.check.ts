/**
 * GOV-01B (#15): forward migration 0033 from a populated 0032 database, DB
 * constraints and immutability/separation-of-duties triggers, full 7-role
 * action/route/concurrency/SET-01B/term-rollover scenarios, and disposable
 * cold PGlite + encrypted PostgreSQL 17.11 backup/restore parity.
 */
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

const DEMIGRATE = `
  drop trigger if exists extra_load_classes_claim_guard_trg on extra_load_classes;
  drop trigger if exists extra_load_manual_summaries_claim_guard_trg on extra_load_manual_summaries;
  drop table if exists extra_load_claim_items;
  drop table if exists extra_load_claims;
  drop table if exists extra_load_payment_batches;
  drop function if exists extra_load_classes_claim_guard();
  drop function if exists extra_load_manual_summaries_claim_guard();
  drop function if exists extra_load_claim_items_guard();
  drop function if exists extra_load_claims_guard();
  drop function if exists extra_load_payment_batches_guard();
  delete from drizzle.__drizzle_migrations where created_at >= 1795996800000
`;

const FP = "'" + "b".repeat(64) + "'";
const TERM = "(select min(id) from academic_terms where status='active')";
const TEACHER = "(select teacher_id from extra_load_classes order by id limit 1)";
const CLASS_ROW = "(select id from extra_load_classes order by id limit 1)";
const MANUAL_ROW = "(select id from extra_load_manual_summaries order by id limit 1)";
const USER1 = "(select min(id) from portal_users)";
const USER2 = "(select max(id) from portal_users)";

const SAMPLE_RECOVERY = `
  insert into portal_users(email, display_name, status) values ('gov01b-rev@example.invalid', 'Synthetic Reviewer', 'active');
  insert into extra_load_payment_batches(term_id, batch_number, title, status, claim_count, total_classes, total_amount, created_by_user_id, paid_date, payment_method, payment_reference, paid_by_user_id, paid_at)
    values (${TERM}, 1, 'Recovery Batch', 'paid', 1, 1, '200.00', ${USER2}, '2026-07-15', 'bank_transfer', 'ACC-REC-01', ${USER2}, now());
  insert into extra_load_claims(term_id, claim_number, source_kind, teacher_id, is_active, teacher_name_snapshot, teacher_code_snapshot, period_from, period_to, class_count, total_amount, policy_version_summary, workload_units_snapshot, has_unverified_external, content_fingerprint, status, submitted_by_user_id, reviewed_by_user_id, reviewed_at, approved_at, approved_fingerprint, payment_batch_id, paid_at)
    values (${TERM}, 1, 'recorded', ${TEACHER}, true, 'Synthetic Teacher A', 'SYA', '2026-07-04', '2026-07-04', 1, '200.00', 'Version 1 (Tk 200.00, from 2026-06-01)', '16.00', false, ${FP}, 'paid', ${USER1}, ${USER2}, now(), now(), ${FP}, (select max(id) from extra_load_payment_batches), now());
  insert into extra_load_claim_items(claim_id, extra_load_class_id, is_active, class_date, start_minutes, end_minutes, course_code_snapshot, course_title_snapshot, batch_label_snapshot, rate, policy_version)
    values ((select max(id) from extra_load_claims), ${CLASS_ROW}, true, '2026-07-04', 540, 600, 'SYN-101', 'Synthetic Course', 'HSC-26', '200.00', 1);
`;

async function exercise(factory: DatabaseFactory) {
  const lines: string[] = [];
  const database = await factory("gov01b migration");
  try {
    await withHandle(database, async (h) => {
      // Populated 0032 database (Summer + Spring fixtures) → 0033.
      await database.migrate(h);
      const summer = await populateSummerFixture(h.db);
      await populateSpringFixture(h.db, summer);
      await h.exec(DEMIGRATE);
      const before = await fingerprintDatabase(h.client);
      await database.migrate(h);
      const after = await fingerprintDatabase(h.client);
      for (const [name, value] of Object.entries(before.tables)) {
        if (name !== "drizzle.__drizzle_migrations") assert.deepEqual(after.tables[name], value, `existing table preserved: ${name}`);
      }
      for (const [name, value] of Object.entries(before.sequences)) {
        if (name !== "drizzle.__drizzle_migrations_id_seq") assert.equal(after.sequences[name], value, `sequence preserved: ${name}`);
      }
      assert.equal((await h.client.query<{ n: number }>("select count(*)::int as n from extra_load_claims")).rows[0].n, 0);
      await database.migrate(h);
      assert.deepEqual(await fingerprintDatabase(h.client), after, "repeat migration is identical");
      lines.push("Populated 0032→0033 adds extra_load_payment_batches, extra_load_claims and extra_load_claim_items with zero alterations to existing tables, rows or sequences; repeat migration is identical.");

      // DB constraints & triggers
      const secondUserId = Number((await h.client.query<{ id: number }>(
        "insert into portal_users(email, display_name, status) values ('gov01b-second@example.invalid', 'Synthetic Second', 'active') returning id",
      )).rows[0].id);
      const teacherUserId = Number((await h.client.query<{ id: number }>(
        `insert into portal_users(email, display_name, status, teacher_id) values ('gov01b-linked@example.invalid', 'Linked Teacher', 'active', ${TEACHER}) returning id`,
      )).rows[0].id);

      const refused = async (label: string, sqlText: string) => { await assert.rejects(h.client.query(sqlText), Error, label); };

      await refused("self-approval check",
        `insert into extra_load_claims(term_id, claim_number, source_kind, teacher_id, is_active, teacher_name_snapshot, period_from, period_to, class_count, total_amount, policy_version_summary, workload_units_snapshot, content_fingerprint, status, submitted_by_user_id, reviewed_by_user_id, reviewed_at, approved_at, approved_fingerprint)
         values (${TERM}, 1, 'recorded', ${TEACHER}, true, 'T', '2026-07-04', '2026-07-04', 1, '200.00', 'V1', '16.00', ${FP}, 'approved', ${USER1}, ${USER1}, now(), now(), ${FP})`);

      await refused("linked teacher reviewing own claim (DB trigger)",
        `insert into extra_load_claims(term_id, claim_number, source_kind, teacher_id, is_active, teacher_name_snapshot, period_from, period_to, class_count, total_amount, policy_version_summary, workload_units_snapshot, content_fingerprint, status, submitted_by_user_id, reviewed_by_user_id, reviewed_at, approved_at, approved_fingerprint)
         values (${TERM}, 1, 'recorded', ${TEACHER}, true, 'T', '2026-07-04', '2026-07-04', 1, '200.00', 'V1', '16.00', ${FP}, 'approved', ${USER1}, ${teacherUserId}, now(), now(), ${FP})`);

      // Insert valid submitted recorded claim + item, then test active-class lock & double-claim unique index
      const c1 = Number((await h.client.query<{ id: number }>(
        `insert into extra_load_claims(term_id, claim_number, source_kind, teacher_id, is_active, teacher_name_snapshot, period_from, period_to, class_count, total_amount, policy_version_summary, workload_units_snapshot, content_fingerprint, status, submitted_by_user_id)
         values (${TERM}, 1, 'recorded', ${TEACHER}, true, 'T', '2026-07-04', '2026-07-04', 1, '200.00', 'V1', '16.00', ${FP}, 'submitted', ${USER1}) returning id`,
      )).rows[0].id);
      await h.exec(
        `insert into extra_load_claim_items(claim_id, extra_load_class_id, is_active, class_date, start_minutes, end_minutes, course_code_snapshot, course_title_snapshot, batch_label_snapshot, rate, policy_version)
         values (${c1}, ${CLASS_ROW}, true, '2026-07-04', 540, 600, 'SYN-101', 'Synthetic', 'HSC', '200.00', 1)`,
      );

      await refused("delete claimed extra_load_class blocked by trigger", `delete from extra_load_classes where id = ${CLASS_ROW}`);
      // AUDIT-02 E4: the same class in a second claim. Inside one claim another index refuses it, which would prove nothing here.
      await h.exec("begin");
      try {
        const second = Number((await h.client.query<{ id: number }>(
          `insert into extra_load_claims(term_id, claim_number, source_kind, teacher_id, is_active, teacher_name_snapshot, period_from, period_to, class_count, total_amount, policy_version_summary, workload_units_snapshot, content_fingerprint, status, submitted_by_user_id)
           values (${TERM}, 99, 'recorded', ${TEACHER}, true, 'T', '2026-07-04', '2026-07-04', 1, '200.00', 'V1', '16.00', ${FP}, 'submitted', ${USER1}) returning id`,
        )).rows[0].id);
        await assert.rejects(h.client.query(
          `insert into extra_load_claim_items(claim_id, extra_load_class_id, is_active, class_date, start_minutes, end_minutes, course_code_snapshot, course_title_snapshot, batch_label_snapshot, rate, policy_version)
           values (${second}, ${CLASS_ROW}, true, '2026-07-04', 540, 600, 'SYN-101', 'Synthetic', 'HSC', '200.00', 1)`), /extra_load_claim_items_active_class_uq/, "a class in two active claims is refused by its own index");
      } finally { await h.exec("rollback"); }
      await refused("delete claim blocked by trigger", `delete from extra_load_claims where id = ${c1}`);
      await refused("edit frozen total_amount blocked by trigger", `update extra_load_claims set total_amount = '999.00' where id = ${c1}`);

      // Reject claim -> is_active flips false -> class row can now be deleted while claim snapshot remains intact
      await h.exec(`update extra_load_claims set status='rejected', is_active=false, reviewed_by_user_id=${secondUserId}, reviewed_at=now(), review_note='Fix row', revision=2 where id=${c1}`);
      await h.exec(`update extra_load_claim_items set is_active=false where claim_id=${c1}`);
      await refused("reopen rejected claim blocked", `update extra_load_claims set status='submitted', is_active=true where id=${c1}`);
      await h.exec(`delete from extra_load_classes where id = ${CLASS_ROW}`);
      const itemAfter = (await h.client.query<{ extra_load_class_id: number | null; course_code_snapshot: string }>(`select extra_load_class_id, course_code_snapshot from extra_load_claim_items where claim_id=${c1}`)).rows[0];
      assert.deepEqual(itemAfter, { extra_load_class_id: null, course_code_snapshot: "SYN-101" });

      // Manual claim active guard & post-rejection ON DELETE SET NULL preservation
      const mClaim = Number((await h.client.query<{ id: number }>(
        `insert into extra_load_claims(term_id, claim_number, source_kind, manual_summary_id, is_active, teacher_name_snapshot, class_count, total_amount, policy_version_summary, content_fingerprint, status, submitted_by_user_id)
         values (${TERM}, 2, 'manual', ${MANUAL_ROW}, true, 'Manual T', 4, '1000.00', 'Manual override', ${FP}, 'submitted', ${USER1}) returning id`,
      )).rows[0].id);
      await refused("delete claimed manual summary blocked by trigger", `delete from extra_load_manual_summaries where id = ${MANUAL_ROW}`);
      await h.exec(`update extra_load_claims set status='rejected', is_active=false, reviewed_by_user_id=${secondUserId}, reviewed_at=now(), review_note='Bad count', revision=2 where id=${mClaim}`);
      await h.exec(`delete from extra_load_manual_summaries where id = ${MANUAL_ROW}`);
      const mAfter = (await h.client.query<{ manual_summary_id: number | null; teacher_name_snapshot: string }>(`select manual_summary_id, teacher_name_snapshot from extra_load_claims where id=${mClaim}`)).rows[0];
      assert.deepEqual(mAfter, { manual_summary_id: null, teacher_name_snapshot: "Manual T" });

      lines.push("DB constraints and triggers enforce separation of duties (submitter != reviewer and linked teacher != reviewer), immutability of final/paid rows, double-claim prevention, active-claim deletion blocks and post-rejection snapshot preservation.");
    });
  } finally {
    await database.dispose();
  }

  const scenarios = await factory("gov01b scenarios");
  try {
    await withHandle(scenarios, async (h) => {
      await scenarios.migrate(h);
      await populateSummerFixture(h.db);
      await setAuditInsertFault(h, false);
    });
    const child = await scenarios.runChild(path.join(REPO_ROOT, "scripts/safety/children/extra-load-gov-scenarios.ts"), [], {
      BETTER_AUTH_SECRET: "synthetic-gov-01b-preview-test-secret-only",
    });
    assert.equal(child.status, 0, child.stderr.slice(-9000) || child.stdout.slice(-6000));
    lines.push(...(child.report as { lines: string[] }).lines);
  } finally {
    await scenarios.dispose();
  }
  return lines;
}

async function populated(h: Pick<SafetyHandle, "exec" | "db">) {
  await populateSummerFixture(h.db as never);
  await h.exec(SAMPLE_RECOVERY);
}

async function pgliteRecovery(lines: string[]) {
  const source = createOwnedRun("gov01b backup"), restored = createOwnedRun("gov01b restore"), backup = newBackupLocation("gov01b claims");
  try {
    const h = await openOwnedPglite(source);
    try { await migrateOwned(h); await populated({ db: h.db as never, exec: (q) => h.client.exec(q).then(() => undefined) }); } finally { await h.close(); }
    const manifest = await createColdBackup(source, backup);
    assert.deepEqual((await restoreColdBackup(backup, restored)).fingerprint, manifest.fingerprint);
    const r = await openOwnedPglite(restored);
    try { await migrateOwned(r); } finally { await r.close(); }
    const again = await openOwnedPglite(restored);
    try { assert.deepEqual(await fingerprintDatabase(again.client as never), manifest.fingerprint, "reapply migrations changes nothing"); } finally { await again.close(); }
    lines.push("Cold PGlite backup/separate restore of a database with a paid extra-load batch and claim has an identical full fingerprint, and reapplying migrations changes nothing.");
  } finally {
    removeOwnedRun(source); removeOwnedRun(restored); removeBackup(backup);
  }
}

async function postgresRecovery(cluster: PgCluster, lines: string[]) {
  const source = await cluster.createDatabase("safe01_gov01b_backup"), restored = await cluster.createDatabase("safe01_gov01b_restore");
  const backup = newBackupLocation("gov01b PG"), key = path.join(cluster.run.root, "gov01b.key");
  createKeyFile(key);
  try {
    const h = openPostgres(source);
    try { await postgresDatabase(source, async () => {}).migrate(h); await populated(h); } finally { await h.close(); }
    const manifest = await createEncryptedBackup(cluster, source, backup, key);
    assert.deepEqual((await restoreEncryptedBackup(cluster, backup, key, restored, source)).fingerprint, manifest.fingerprint);
    const r = openPostgres(restored);
    try { await postgresDatabase(restored, async () => {}).migrate(r); assert.deepEqual(await fingerprintDatabase(r.client), manifest.fingerprint, "reapply"); } finally { await r.close(); }
    lines.push("Encrypted PostgreSQL backup/separate restore of a database with a paid extra-load batch and claim has an identical full fingerprint, and reapplying migrations changes nothing.");
  } finally {
    await cluster.dropDatabase(source); await cluster.dropDatabase(restored); removeBackup(backup);
  }
}

export async function checkExtraLoadGovernance() {
  const lines = await exercise(pgliteFactory);
  await pgliteRecovery(lines);
  return lines;
}

export async function checkExtraLoadGovernancePostgres(bin: string | undefined) {
  return withDisposableCluster(bin, async (cluster) => {
    const lines = [`Disposable PostgreSQL ${cluster.version}`, ...await exercise(factoryFor(cluster))];
    await postgresRecovery(cluster, lines);
    return lines;
  });
}
