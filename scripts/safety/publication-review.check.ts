/** GOV-01A: forward migration 0025 from a populated database, request constraints, review scenarios and disposable recovery/reapply. */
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

const DEMIGRATE = `drop table routine_publication_requests; drop function routine_publication_requests_guard();
  delete from drizzle.__drizzle_migrations where created_at >= 1795305600000`;
const FP = "'" + "a".repeat(64) + "'";
const term = "(select min(id) from academic_terms)", user = "(select min(id) from portal_users)", other = "(select max(id) from portal_users)";
const row = (columns: string, values: string) => `insert into routine_publication_requests(term_id,content_fingerprint,change_summary,digest,submitted_by_user_id${columns}) values (${term},${FP},'Synthetic request','{}'::jsonb,${user}${values})`;
const SAMPLE = `insert into portal_users(email,display_name,status) values ('second@example.invalid','Synthetic Second','active'); ${row(",status,decided_by_user_id,decided_at,decision_note", `,'rejected',${other},now(),'Synthetic note'`)};`;

async function exercise(factory: DatabaseFactory) {
  const lines: string[] = [], database = await factory("gov01a review");
  try {
    await withHandle(database, async (h) => {
      // Populated 0024 database (both fixture terms, publications, policy, attendance) → 0025.
      await database.migrate(h); const summer = await populateSummerFixture(h.db); await populateSpringFixture(h.db, summer);
      await h.exec(DEMIGRATE);
      const before = await fingerprintDatabase(h.client);
      await database.migrate(h); const after = await fingerprintDatabase(h.client);
      for (const [name, value] of Object.entries(before.tables)) if (name !== "drizzle.__drizzle_migrations") assert.deepEqual(after.tables[name], value, name);
      for (const [name, value] of Object.entries(before.sequences)) if (!["drizzle.__drizzle_migrations_id_seq"].includes(name)) assert.equal(after.sequences[name], value, name);
      assert.equal((await h.client.query<{ n: number }>("select count(*)::int as n from routine_publication_requests")).rows[0].n, 0);
      await database.migrate(h); assert.deepEqual(await fingerprintDatabase(h.client), after, "repeat migration is identical");
      lines.push("Populated 0024→0025 adds the empty request table without changing any existing table, version, snapshot or sequence; repeat migration is identical.");

      await h.exec("insert into portal_users(email,display_name,status) values ('second@example.invalid','Synthetic Second','active')");
      const refused = async (label: string, statement: string) => { await assert.rejects(h.client.query(statement), Error, label); };
      for (const [label, statement] of [
        ["unknown status", row(",status", ",'draft'")],
        ["bad fingerprint", `insert into routine_publication_requests(term_id,content_fingerprint,change_summary,digest,submitted_by_user_id) values (${term},'abc','Synthetic request','{}'::jsonb,${user})`],
        ["short summary", `insert into routine_publication_requests(term_id,content_fingerprint,change_summary,digest,submitted_by_user_id) values (${term},${FP},'no','{}'::jsonb,${user})`],
        ["untrimmed summary", `insert into routine_publication_requests(term_id,content_fingerprint,change_summary,digest,submitted_by_user_id) values (${term},${FP},' padded ','{}'::jsonb,${user})`],
        ["self approval", row(",status,decided_by_user_id,decided_at", `,'approved',${user},now()`)],
        ["approved without decider", row(",status", ",'approved'")],
        ["rejected without note", row(",status,decided_by_user_id,decided_at", `,'rejected',${other},now()`)],
        ["published without version", row(",status,decided_by_user_id,decided_at,published_by_user_id,published_at", `,'published',${other},now(),${other},now()`)],
        ["withdrawn by someone else", row(",status,closed_by_user_id,closed_at", `,'withdrawn',${other},now()`)],
        ["closed without note", row(",status,closed_at", ",'closed',now()")],
        ["submitted with decision", row(",decided_by_user_id,decided_at", `,${other},now()`)],
      ] as const) await refused(label, statement);
      await h.exec(row("", ""));
      await refused("second open request in a term", row("", ""));
      await h.exec(row(",status,decided_by_user_id,decided_at,decision_note", `,'rejected',${other},now(),'Synthetic note'`));
      const id = (await h.client.query<{ id: number }>("select max(id) as id from routine_publication_requests")).rows[0].id;
      for (const [label, statement] of [
        ["delete", `delete from routine_publication_requests where id=${id}`],
        ["reopen a decided request", `update routine_publication_requests set status='submitted', decided_by_user_id=null, decided_at=null, decision_note=null where id=${id}`],
        ["edit the summary", `update routine_publication_requests set change_summary='Changed summary' where status='submitted'`],
        ["approve then change the approver", `update routine_publication_requests set status='published' where status='submitted'`],
      ] as const) await refused(label, statement);
      lines.push("Status, fingerprint, summary and note bounds, separation of duties, state-field consistency and one open request per term are enforced by constraints; rows cannot be deleted, edited or moved backwards.");
    });
  } finally { await database.dispose(); }
  const scenarios = await factory("gov01a scenarios");
  try {
    await withHandle(scenarios, async (h) => { await scenarios.migrate(h); await populateSummerFixture(h.db); await setAuditInsertFault(h, false); });
    const child = await scenarios.runChild(path.join(REPO_ROOT, "scripts/safety/children/publication-review-scenarios.ts"), [], {
      BETTER_AUTH_SECRET: "synthetic-gov-01a-preview-test-secret-only",
    });
    assert.equal(child.status, 0, child.stderr.slice(-9000) || child.stdout.slice(-6000));
    lines.push(...(child.report as { lines: string[] }).lines);
  } finally { await scenarios.dispose(); }
  return lines;
}

async function populated(h: Pick<SafetyHandle, "exec" | "db">) { await populateSummerFixture(h.db as never); await h.exec(SAMPLE); }

async function pgliteRecovery(lines: string[]) {
  const source = createOwnedRun("gov01a backup"), restored = createOwnedRun("gov01a restore"), backup = newBackupLocation("gov01a review");
  try {
    const h = await openOwnedPglite(source); try { await migrateOwned(h); await populated({ db: h.db as never, exec: (q) => h.client.exec(q).then(() => undefined) }); } finally { await h.close(); }
    const manifest = await createColdBackup(source, backup); assert.deepEqual((await restoreColdBackup(backup, restored)).fingerprint, manifest.fingerprint);
    const r = await openOwnedPglite(restored); try { await migrateOwned(r); } finally { await r.close(); }
    const again = await openOwnedPglite(restored); try { assert.deepEqual(await fingerprintDatabase(again.client as never), manifest.fingerprint, "reapplying migrations to the restore changes nothing"); } finally { await again.close(); }
    lines.push("Cold PGlite backup/separate restore of a database with a decided request has an identical full fingerprint, and reapplying migrations to the restore changes nothing.");
  } finally { removeOwnedRun(source); removeOwnedRun(restored); removeBackup(backup); }
}
async function postgresRecovery(cluster: PgCluster, lines: string[]) {
  const source = await cluster.createDatabase("safe01_gov01a_backup"), restored = await cluster.createDatabase("safe01_gov01a_restore"), backup = newBackupLocation("gov01a PG"), key = path.join(cluster.run.root, "gov01a.key"); createKeyFile(key);
  try {
    const h = openPostgres(source); try { await postgresDatabase(source, async () => {}).migrate(h); await populated(h); } finally { await h.close(); }
    const manifest = await createEncryptedBackup(cluster, source, backup, key); assert.deepEqual((await restoreEncryptedBackup(cluster, backup, key, restored, source)).fingerprint, manifest.fingerprint);
    const r = openPostgres(restored); try { await postgresDatabase(restored, async () => {}).migrate(r); assert.deepEqual(await fingerprintDatabase(r.client), manifest.fingerprint, "reapply"); } finally { await r.close(); }
    lines.push("Encrypted PostgreSQL backup/separate restore of a database with a decided request has an identical full fingerprint, and reapplying migrations to the restore changes nothing.");
  } finally { await cluster.dropDatabase(source); await cluster.dropDatabase(restored); removeBackup(backup); }
}

export async function checkPublicationReview() { const lines = await exercise(pgliteFactory); await pgliteRecovery(lines); return lines; }
export async function checkPublicationReviewPostgres(bin: string | undefined) {
  return withDisposableCluster(bin, async (cluster) => { const lines = [`Disposable PostgreSQL ${cluster.version}`, ...await exercise(factoryFor(cluster))]; await postgresRecovery(cluster, lines); return lines; });
}
