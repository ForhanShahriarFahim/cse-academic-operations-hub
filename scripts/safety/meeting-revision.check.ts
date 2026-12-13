/** RB-02B: migration 0035, optimistic class revisions, stale attribution, Undo, period moves & PG races. */
import assert from "node:assert/strict";
import path from "node:path";
import { pgliteFactory, withHandle, type DatabaseFactory } from "./database";
import { populateSpringFixture, populateSummerFixture } from "./fixture";
import { fingerprintDatabase } from "./fingerprint";
import { withDisposableCluster } from "./pg-cluster";
import { factoryFor } from "./postgres.check";
import { REPO_ROOT } from "./targets";
import * as s from "../../src/db/schema";

const DEMIGRATE_0035 = `
  alter table meetings drop constraint if exists meetings_revision_ck;
  alter table meetings drop column if exists revision;
  delete from drizzle.__drizzle_migrations where created_at >= 1796169600000;
`;

async function exercise(factory: DatabaseFactory) {
  const lines: string[] = [];
  const database = await factory("rb02b meeting revisions");
  try {
    await withHandle(database, async (h) => {
      // AC-01: Populated 0034 database -> 0035 upgrade preserves every row & sets revision = 1.
      await database.migrate(h);
      const summer = await populateSummerFixture(h.db);
      await populateSpringFixture(h.db, summer);
      await h.exec(DEMIGRATE_0035);

      const meetingsBefore = (
        await h.client.query(
          "select id, teaching_group_id, day_of_week, start_minutes, end_minutes, is_exception, exception_note, status from meetings order by id",
        )
      ).rows;
      assert.ok(meetingsBefore.length >= 2, "populated fixture has meetings before 0035");
      const before = await fingerprintDatabase(h.client);

      await database.migrate(h);
      const after = await fingerprintDatabase(h.client);
      for (const [name, value] of Object.entries(before.tables)) {
        if (name !== "drizzle.__drizzle_migrations" && name !== "public.meetings") {
          assert.deepEqual(after.tables[name], value, `table ${name} unchanged by 0035`);
        }
      }
      assert.equal(after.tables["public.meetings"]?.rows, before.tables["public.meetings"]?.rows, "meetings row count preserved");

      const meetingsAfter = (
        await h.client.query(
          "select id, teaching_group_id, day_of_week, start_minutes, end_minutes, is_exception, exception_note, status, revision from meetings order by id",
        )
      ).rows as Array<Record<string, unknown>>;
      assert.equal(meetingsAfter.length, meetingsBefore.length);
      for (let i = 0; i < meetingsBefore.length; i++) {
        const { revision, ...rest } = meetingsAfter[i];
        assert.equal(revision, 1, "existing meeting starts at revision 1");
        assert.deepEqual(rest, meetingsBefore[i], "existing meeting columns unchanged by 0035");
      }

      // Idempotent repeat migrate
      await database.migrate(h);
      assert.deepEqual(await fingerprintDatabase(h.client), after, "repeat migration 0035 is idempotent");

      // Storage check constraint revision > 0
      const firstId = Number(meetingsAfter[0].id);
      await assert.rejects(
        h.client.query("update meetings set revision = 0 where id = $1", [firstId]),
        Error,
        "meetings_revision_ck rejects 0",
      );
      await assert.rejects(
        h.client.query("update meetings set revision = -2 where id = $1", [firstId]),
        Error,
        "meetings_revision_ck rejects negative revision",
      );
      const [rechecked] = await h.db.select({ revision: s.meetings.revision }).from(s.meetings);
      assert.equal(rechecked.revision, 1);

      lines.push("AC-01: populated 0034->0035 upgrade preserves every table and meeting column, initializes revision=1, is idempotent on repeat migrate, and enforces meetings_revision_ck (revision > 0).");
    });

    const child = await database.runChild(path.join(REPO_ROOT, "scripts/safety/children/meeting-revision-scenarios.ts"));
    assert.equal(child.status, 0, child.stderr.slice(-9000) || child.stdout.slice(-7000));
    lines.push(...(child.report as { lines: string[] }).lines);
  } finally {
    await database.dispose();
  }
  return lines;
}

export const checkMeetingRevisions = () => exercise(pgliteFactory);
export const checkMeetingRevisionsPostgres = (binDir?: string) =>
  withDisposableCluster(binDir, (cluster) => exercise(factoryFor(cluster)));
