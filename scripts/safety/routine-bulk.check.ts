/** RB-02C (#33 L3): atomic copy day/batch pattern, bulk move, Undo, permissions, audit rollback & PG races. */
import assert from "node:assert/strict";
import path from "node:path";
import { pgliteFactory, withHandle, type DatabaseFactory } from "./database";
import { setAuditInsertFault } from "./faults";
import { populateSpringFixture, populateSummerFixture } from "./fixture";
import { fingerprintDatabase, fingerprintDifferences } from "./fingerprint";
import { withDisposableCluster } from "./pg-cluster";
import { factoryFor } from "./postgres.check";
import { REPO_ROOT } from "./targets";

const SCENARIO = path.join(REPO_ROOT, "scripts/safety/children/routine-bulk-scenarios.ts");

async function exercise(factory: DatabaseFactory) {
  const lines: string[] = [];
  const database = await factory("rb02c routine bulk");
  try {
    await withHandle(database, async (h) => {
      await database.migrate(h);
      const summer = await populateSummerFixture(h.db);
      await populateSpringFixture(h.db, summer);
      await setAuditInsertFault(h, false);
    });

    // Main scenarios: permissions, historical term, copy, bulk move, chained shift, Undo, stale attribution & PG races.
    const mainRun = await database.runChild(SCENARIO, ["main"]);
    assert.equal(mainRun.status, 0, mainRun.stderr.slice(-9000) || mainRun.stdout.slice(-7000));
    lines.push(...(mainRun.report as { lines: string[] }).lines);

    // T-04 audit-fault atomicity check: injected audit failure rolls back both Copy and Bulk Move completely.
    const beforeFault = await withHandle(database, async (h) => {
      const fp = await fingerprintDatabase(h.client);
      await setAuditInsertFault(h, true);
      return fp;
    });
    const faultRun = await database.runChild(SCENARIO, ["audit-fault"]);
    assert.equal(faultRun.status, 0, faultRun.stderr.slice(-9000) || faultRun.stdout.slice(-7000));
    const afterFault = await withHandle(database, async (h) => {
      await setAuditInsertFault(h, false);
      return fingerprintDatabase(h.client);
    });
    const rowDiffs = fingerprintDifferences(beforeFault, afterFault).filter((d) => !d.startsWith("sequence "));
    assert.deepEqual(rowDiffs, [], `audit fault must leave zero row changes: ${rowDiffs.join(", ")}`);
    lines.push("T-04 atomicity: injected audit insert failure rolls back both copyRoutinePatternAction and bulkMoveMeetingsAction with zero domain writes.");
  } finally {
    await database.dispose();
  }
  return lines;
}

export const checkRoutineBulk = () => exercise(pgliteFactory);
export const checkRoutineBulkPostgres = (binDir?: string) =>
  withDisposableCluster(binDir, (cluster) => exercise(factoryFor(cluster)));
