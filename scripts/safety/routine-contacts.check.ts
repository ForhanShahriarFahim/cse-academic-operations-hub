/** CON-01: class representatives and query contacts: saving, refusals, races, what is printed and what the history keeps. */
import assert from "node:assert/strict";
import path from "node:path";
import { pgliteFactory, withHandle, type DatabaseFactory } from "./database";
import { populateSpringFixture, populateSummerFixture } from "./fixture";
import { withDisposableCluster } from "./pg-cluster";
import { factoryFor } from "./postgres.check";
import { REPO_ROOT } from "./targets";

async function exercise(factory: DatabaseFactory) {
  const database = await factory("con01 contacts");
  try {
    await withHandle(database, async (h) => { await database.migrate(h); await populateSpringFixture(h.db, await populateSummerFixture(h.db)); });
    const child = await database.runChild(path.join(REPO_ROOT, "scripts/safety/children/routine-contacts-scenarios.ts"));
    assert.equal(child.status, 0, child.stderr.slice(-9000) || child.stdout.slice(-7000));
    return (child.report as { lines: string[] }).lines;
  } finally { await database.dispose(); }
}
export const checkRoutineContacts = () => exercise(pgliteFactory);
export const checkRoutineContactsPostgres = (bin: string | undefined) => withDisposableCluster(bin, (cluster) => exercise(factoryFor(cluster)));
