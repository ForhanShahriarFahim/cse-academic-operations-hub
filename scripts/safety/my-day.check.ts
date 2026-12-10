/** TASK-01A: My day through the real loader on a populated database, for each role, and that it writes nothing. No migration. */
import assert from "node:assert/strict";
import path from "node:path";
import { pgliteFactory, withHandle, type DatabaseFactory } from "./database";
import { populateSummerFixture } from "./fixture";
import { setAuditInsertFault } from "./faults";
import { withDisposableCluster } from "./pg-cluster";
import { factoryFor } from "./postgres.check";
import { REPO_ROOT } from "./targets";

async function exercise(factory: DatabaseFactory) {
  const database = await factory("task01a my day");
  try {
    await withHandle(database, async h => { await database.migrate(h); await populateSummerFixture(h.db); await setAuditInsertFault(h, false); });
    const child = await database.runChild(path.join(REPO_ROOT, "scripts/safety/children/my-day-scenarios.ts"), [], {
      BETTER_AUTH_SECRET: "synthetic-task-01a-preview-test-secret-only",
    });
    assert.equal(child.status, 0, child.stderr.slice(-9000) || child.stdout.slice(-6000));
    return (child.report as { lines: string[] }).lines;
  } finally { await database.dispose(); }
}

export const checkMyDay = () => exercise(pgliteFactory);
export const checkMyDayPostgres = (bin: string | undefined) =>
  withDisposableCluster(bin, async cluster => [`Disposable PostgreSQL ${cluster.version}`, ...await exercise(factoryFor(cluster))]);
