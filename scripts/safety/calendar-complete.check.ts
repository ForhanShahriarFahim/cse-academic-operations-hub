/** CAL-01B: migration 0034, day swaps, CSV export/import, copy, expected counts, recovery & PG lock races. */
import assert from "node:assert/strict";
import path from "node:path";
import { and, eq } from "drizzle-orm";
import { pgliteFactory, withHandle, openPostgres, postgresDatabase, type DatabaseFactory, type SafetyHandle } from "./database";
import { populateSpringFixture, populateSummerFixture } from "./fixture";
import { fingerprintDatabase } from "./fingerprint";
import { withDisposableCluster, type PgCluster } from "./pg-cluster";
import { factoryFor } from "./postgres.check";
import { REPO_ROOT } from "./targets";
import { createOwnedRun, migrateOwned, openOwnedPglite, removeOwnedRun } from "./pglite";
import { createColdBackup, newBackupLocation, removeBackup, restoreColdBackup } from "./pglite-backup";
import { createEncryptedBackup, createKeyFile, restoreEncryptedBackup } from "./pg-backup";
import * as s from "../../src/db/schema";
import {
  changeCalendarInTransaction,
  copyCalendarInTransaction,
  importCalendarInTransaction,
  readTermCalendar,
  type CalendarResult,
  type CalendarTx,
} from "../../src/lib/calendar-store";
import type { Actor } from "../../src/lib/auth/policy";
import { sql } from "drizzle-orm";

const DEMIGRATE_0034 = `
  drop index if exists term_calendar_entries_day_swap_uq;
  alter table term_calendar_entries drop constraint if exists term_calendar_entries_day_swap_ck;
  alter table term_calendar_entries drop constraint if exists term_calendar_entries_kind_ck;
  alter table term_calendar_entries add constraint term_calendar_entries_kind_ck check (kind in ('public_holiday', 'university_holiday', 'class_suspension', 'midterm', 'final'));
  alter table term_calendar_entries drop column if exists follows_weekday;
  delete from drizzle.__drizzle_migrations where created_at >= 1796083200000;
`;

const EXISTING_CALENDAR_ROWS = `
  insert into term_calendars(term_id, teaching_start, teaching_end, teaching_source, revision)
    select id, start_date, end_date, 'Synthetic pre-0034 circular', 2 from academic_terms order by id limit 1;
  insert into term_calendar_entries(term_id, kind, title, start_date, end_date, regular_classes, source)
    select term_id, 'public_holiday', 'Pre-0034 Holiday', teaching_start, teaching_start, null, 'Synthetic pre-0034 notice' from term_calendars;
`;

const POPULATED_0034_ROWS = `
  ${EXISTING_CALENDAR_ROWS}
  insert into term_calendar_entries(term_id, kind, title, start_date, end_date, regular_classes, follows_weekday, source)
    select term_id, 'day_swap', 'Post-holiday swap', teaching_end, teaching_end, null, 1, 'Synthetic registrar notice' from term_calendars;
`;

async function exercise(factory: DatabaseFactory) {
  const lines: string[] = [];
  const database = await factory("cal01b calendar complete");
  try {
    await withHandle(database, async h => {
      // 1. Populated 0033 database with existing calendar rows -> 0034 upgrade preserves all rows & enforces day_swap constraints.
      await database.migrate(h);
      const summer = await populateSummerFixture(h.db);
      await populateSpringFixture(h.db, summer);
      await h.exec(DEMIGRATE_0034);
      await h.exec(EXISTING_CALENDAR_ROWS);

      const before = await fingerprintDatabase(h.client);
      await database.migrate(h);
      const after = await fingerprintDatabase(h.client);
      for (const [name, value] of Object.entries(before.tables)) {
        if (name !== "drizzle.__drizzle_migrations" && name !== "public.term_calendar_entries") {
          assert.deepEqual(after.tables[name], value, `table ${name} unchanged by 0034`);
        }
      }
      assert.equal(after.tables["public.term_calendar_entries"]?.rows, before.tables["public.term_calendar_entries"]?.rows, "existing calendar entries preserved");
      await database.migrate(h);
      assert.deepEqual(await fingerprintDatabase(h.client), after, "repeat migration 0034 is idempotent");

      // Storage constraints on day_swap.
      const [firstTerm] = await h.db.select().from(s.academicTerms).orderBy(s.academicTerms.id).limit(1);
      await assert.rejects(
        h.client.query("insert into term_calendar_entries(term_id,kind,title,start_date,end_date,follows_weekday,source) values($1,'day_swap','Multi',$2,$3,1,'S')", [firstTerm.id, firstTerm.startDate, firstTerm.endDate]),
        Error,
        "day_swap must be single date",
      );
      await assert.rejects(
        h.client.query("insert into term_calendar_entries(term_id,kind,title,start_date,end_date,follows_weekday,source) values($1,'day_swap','NullDay',$2,$2,null,'S')", [firstTerm.id, firstTerm.endDate]),
        Error,
        "day_swap requires follows_weekday",
      );
      await assert.rejects(
        h.client.query("insert into term_calendar_entries(term_id,kind,title,start_date,end_date,follows_weekday,source) values($1,'day_swap','BadDay',$2,$2,7,'S')", [firstTerm.id, firstTerm.endDate]),
        Error,
        "day_swap follows_weekday <= 6",
      );
      await assert.rejects(
        h.client.query("insert into term_calendar_entries(term_id,kind,title,start_date,end_date,regular_classes,follows_weekday,source) values($1,'day_swap','WithEffect',$2,$2,'continue',1,'S')", [firstTerm.id, firstTerm.endDate]),
        Error,
        "day_swap forbids regular_classes",
      );
      await assert.rejects(
        h.client.query("insert into term_calendar_entries(term_id,kind,title,start_date,end_date,follows_weekday,source) values($1,'public_holiday','BadHol',$2,$2,1,'S')", [firstTerm.id, firstTerm.endDate]),
        Error,
        "non-swap forbids follows_weekday",
      );
      await h.client.query("insert into term_calendar_entries(term_id,kind,title,start_date,end_date,follows_weekday,source) values($1,'day_swap','Swap One',$2,$2,1,'S')", [firstTerm.id, firstTerm.endDate]);
      await assert.rejects(
        h.client.query("insert into term_calendar_entries(term_id,kind,title,start_date,end_date,follows_weekday,source) values($1,'day_swap','Swap Two',$2,$2,2,'S')", [firstTerm.id, firstTerm.endDate]),
        Error,
        "at most one day_swap per term date",
      );
      lines.push("AC-01: populated 0033->0034 upgrade preserves all existing rows, is idempotent on repeat migrate, and enforces single-date, follows_weekday 0..6, null regular_classes, and one-swap-per-date partial unique index.");
    });

    const child = await database.runChild(path.join(REPO_ROOT, "scripts/safety/children/calendar-complete-scenarios.ts"));
    assert.equal(child.status, 0, child.stderr.slice(-9000) || child.stdout.slice(-7000));
    lines.push(...(child.report as { lines: string[] }).lines);
  } finally {
    await database.dispose();
  }
  return lines;
}

async function populated0034(h: Pick<SafetyHandle, "exec" | "db">) {
  await populateSummerFixture(h.db as never);
  await h.exec(POPULATED_0034_ROWS);
}

async function pgliteRecovery(lines: string[]) {
  const source = createOwnedRun("cal01b backup"), restored = createOwnedRun("cal01b restore"), backup = newBackupLocation("cal01b calendar");
  try {
    const h = await openOwnedPglite(source);
    try { await migrateOwned(h); await populated0034({ db: h.db as never, exec: q => h.client.exec(q).then(() => undefined) }); } finally { await h.close(); }
    const manifest = await createColdBackup(source, backup);
    assert.deepEqual((await restoreColdBackup(backup, restored)).fingerprint, manifest.fingerprint);
    const r = await openOwnedPglite(restored);
    try { await migrateOwned(r); } finally { await r.close(); }
    const again = await openOwnedPglite(restored);
    try { assert.deepEqual(await fingerprintDatabase(again.client as never), manifest.fingerprint, "reapply changes nothing"); } finally { await again.close(); }
    lines.push("Cold PGlite backup/restore/reapply of populated 0034 calendar (including day_swap) has identical full fingerprint.");
  } finally {
    removeOwnedRun(source); removeOwnedRun(restored); removeBackup(backup);
  }
}

async function postgresRecovery(cluster: PgCluster, lines: string[]) {
  const source = await cluster.createDatabase("safe01_cal01b_backup"), restored = await cluster.createDatabase("safe01_cal01b_restore");
  const backup = newBackupLocation("cal01b PG"), key = path.join(cluster.run.root, "cal01b.key");
  createKeyFile(key);
  try {
    const h = openPostgres(source);
    try { await postgresDatabase(source, async () => {}).migrate(h); await populated0034(h); } finally { await h.close(); }
    const manifest = await createEncryptedBackup(cluster, source, backup, key);
    assert.deepEqual((await restoreEncryptedBackup(cluster, backup, key, restored, source)).fingerprint, manifest.fingerprint);
    const r = openPostgres(restored);
    try { await postgresDatabase(restored, async () => {}).migrate(r); assert.deepEqual(await fingerprintDatabase(r.client), manifest.fingerprint, "reapply"); } finally { await r.close(); }
    lines.push("Encrypted PostgreSQL backup/restore/reapply of populated 0034 calendar (including day_swap) has identical full fingerprint.");
  } finally {
    await cluster.dropDatabase(source); await cluster.dropDatabase(restored); removeBackup(backup);
  }
}

const latch = () => { let release!: () => void; const promise = new Promise<void>(resolve => { release = resolve; }); return { promise, release }; };
type Work = (tx: CalendarTx) => Promise<unknown>;

async function batchRaces(cluster: PgCluster, lines: string[]) {
  const target = await cluster.createDatabase("safe01_cal01b_races"), a = openPostgres(target), b = openPostgres(target), monitor = openPostgres(target);
  try {
    await postgresDatabase(target, async () => {}).migrate(a);
    const fixture = await populateSummerFixture(a.db);
    const [admin] = await a.db.select().from(s.portalUsers).where(eq(s.portalUsers.id, fixture.adminUserId));
    const actor: Actor = { id: admin.id, email: admin.email, displayName: admin.displayName, teacherId: null, assignments: [{ role: "system_administrator", departmentId: null, activeFrom: new Date(0), activeTo: null }] };
    const [summer] = await a.db.select().from(s.academicTerms).where(eq(s.academicTerms.status, "active"));
    const [draft] = await a.db.insert(s.academicTerms).values({ name: "Spring 2027", academicYear: 2027, startDate: "2027-01-01", endDate: "2027-06-30", status: "draft", managedSetup: true }).returning();

    async function interleave(first: Work, second: Work) {
      const held = latch(), finish = latch(), entered = latch();
      const firstResult = a.db.transaction(async tx => { const result = await first(tx as unknown as CalendarTx); held.release(); await finish.promise; return result; }).then(value => ({ value }), error => { held.release(); return { error }; });
      await held.promise;
      const secondResult = b.db.transaction(async tx => { await tx.execute(sql`select set_config('application_name','cal01b-contender',true)`); entered.release(); return second(tx as unknown as CalendarTx); }).then(value => ({ value }), error => ({ error }));
      await entered.promise;
      try {
        let waiting = false; const deadline = Date.now() + 15000;
        while (!waiting && Date.now() < deadline) {
          waiting = (await monitor.client.query<{ waiting: boolean }>("select exists(select 1 from pg_stat_activity where application_name='cal01b-contender' and wait_event_type='Lock') as waiting")).rows[0].waiting;
          if (!waiting) await new Promise(resolve => setTimeout(resolve, 15));
        }
        assert.ok(waiting, "independent PostgreSQL connection observed waiting on a real lock");
      } finally { finish.release(); }
      const results = await Promise.all([firstResult, secondResult]);
      for (const result of results) if ("error" in result) throw result.error;
      return results.map(result => "value" in result ? result.value : undefined) as [unknown, unknown];
    }

    // Twin concurrent CSV imports from revision 0 -> first commits, second returns stale, single audit row.
    const imp = (title: string): Work => tx => importCalendarInTransaction(tx, actor, {
      termId: draft.id, revision: 0, fileName: "holidays.csv",
      entries: [{ kind: "public_holiday", title, startDate: "2027-02-21", endDate: "2027-02-21", source: "Circular 01" }],
    });
    const twinImport = await interleave(imp("Language Day A"), imp("Language Day B")) as [CalendarResult, CalendarResult];
    assert.equal(twinImport[0].ok, true);
    assert.equal(twinImport[1].outcome?.kind, "stale");
    assert.equal((await readTermCalendar(a.db as never, draft.id))!.entries.length, 1);

    // Concurrent copy vs single entry add at revision 1 -> first commits, second returns stale.
    const rev = (await readTermCalendar(a.db as never, draft.id))!.revision;
    const copyWork: Work = tx => copyCalendarInTransaction(tx, actor, {
      termId: draft.id, sourceTermId: summer.id, revision: rev, sharedSource: "Spring 2027 Circular",
      items: [{ kind: "public_holiday", title: "Independence Day", startDate: "2027-03-26", endDate: "2027-03-26" }],
    });
    const addSwap: Work = tx => changeCalendarInTransaction(tx, actor, {
      command: "create", termId: String(draft.id), revision: String(rev),
      kind: "day_swap", title: "Thu->Sun", startDate: "2027-03-18", endDate: "2027-03-18", followsWeekday: "1", source: "Reg 01",
    });
    const copyRace = await interleave(copyWork, addSwap) as [CalendarResult, CalendarResult];
    assert.equal(copyRace[0].ok, true);
    assert.equal(copyRace[1].outcome?.kind, "stale");
    const audits = await a.db.select().from(s.auditEvents).where(and(eq(s.auditEvents.entity, "term_calendar"), eq(s.auditEvents.entityId, draft.id)));
    assert.equal(audits.length, 2, "exactly two committed batch audits");
    lines.push("PostgreSQL lock races verified: concurrent CSV import twins and copy-vs-entry writes observe real lock waits, serialize via revision check, and leave exact audit counts.");
  } finally {
    await a.close(); await b.close(); await monitor.close(); await cluster.dropDatabase(target);
  }
}

export async function checkCalendarComplete() {
  const lines = await exercise(pgliteFactory);
  await pgliteRecovery(lines);
  return lines;
}

export async function checkCalendarCompletePostgres(bin: string | undefined) {
  return withDisposableCluster(bin, async cluster => {
    const lines = await exercise(factoryFor(cluster));
    await batchRaces(cluster, lines);
    await postgresRecovery(cluster, lines);
    return lines;
  });
}
