/**
 * DEP-01B1 child scenarios, run against a pinned disposable database before and after a move:
 *   before                   both "before" steps below, one after the other
 *   account-before           give the administrator a password with the real store and sign in
 *   account-after <token>    the old session is refused; the same password signs in
 *   routine-before           submit and approve the draft routine with the real actions
 *   routine-after <id>       publish that approved request without asking again
 * Each reports one JSON line.
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { desc, eq } from "drizzle-orm";
import { MOVED_ACCOUNT } from "./move-account";

const [mode, argument] = process.argv.slice(2);
const { email: EMAIL, password: PASSWORD } = MOVED_ACCOUNT;
const answer = (value: unknown) => console.log(JSON.stringify(value));

async function account() {
  const { as, loadApp, signedCookie } = require("./auth-runtime") as typeof import("./auth-runtime");
  const { db } = loadApp<typeof import("../../../src/db")>("src/db/index.ts");
  const s = loadApp<typeof import("../../../src/db/schema")>("src/db/schema.ts");
  const { getOptionalActor } = loadApp<typeof import("../../../src/lib/auth")>("src/lib/auth/index.ts");
  const { attemptPasswordSignIn } = loadApp<typeof import("../../../src/lib/auth/password-sign-in")>("src/lib/auth/password-sign-in.ts");
  const signIn = async () => {
    const outcome = await as(null, () => attemptPasswordSignIn(EMAIL, PASSWORD, new Headers({ "user-agent": "SAFE-01" })));
    assert.equal(outcome.ok, true, "the password signs in");
    const [session] = await db.select().from(s.authSession).orderBy(desc(s.authSession.createdAt)).limit(1);
    assert.equal((await as(signedCookie(session.token), () => getOptionalActor()))?.email, EMAIL);
    return session.token;
  };
  if (mode === "account-before") {
    const { auth: provider } = loadApp<typeof import("../../../src/lib/auth/provider")>("src/lib/auth/provider.ts");
    const store = loadApp<typeof import("../../../src/lib/auth/account-store")>("src/lib/auth/account-store.ts");
    const [user] = await db.update(s.portalUsers).set({ passwordEnabled: true }).where(eq(s.portalUsers.email, EMAIL)).returning();
    const hash = await (await provider.$context).password.hash(PASSWORD);
    await db.transaction((tx) => store.storePasswordHash(tx as never, user, hash, new Date()));
    return answer({ token: await signIn() });
  }
  assert.equal(await as(signedCookie(argument), () => getOptionalActor()), null, "a session from before the move does not work");
  await signIn();
  answer({ ok: true });
}

async function routine() {
  const { loadApp, signInAs } = require("./controlled-runtime") as typeof import("./controlled-runtime");
  const { db } = loadApp<typeof import("../../../src/db")>("src/db/index.ts");
  const s = loadApp<typeof import("../../../src/db/schema")>("src/db/schema.ts");
  const context = loadApp<typeof import("../../../src/lib/term-context")>("src/lib/term-context.ts");
  const review = loadApp<typeof import("../../../src/lib/publication-review-actions")>("src/lib/publication-review-actions.ts");
  const APPROVER = "approver@example.invalid";
  signInAs(EMAIL);
  const token = (await context.captureActiveContext()).writeContext;
  if (mode === "routine-before") {
    const [approver] = await db.insert(s.portalUsers).values({ email: APPROVER, displayName: "Synthetic approver", status: "active" }).returning();
    await db.insert(s.roleAssignments).values({ userId: approver.id, role: "department_approver" });
    const submitted = await review.submitRoutineRequestAction("Synthetic routine before the move", token);
    assert.equal(submitted.ok, true, submitted.message);
    const [request] = await db.select().from(s.routinePublicationRequests).orderBy(desc(s.routinePublicationRequests.id)).limit(1);
    signInAs(APPROVER);
    const approved = await review.decideRoutineRequestAction(request.id, { command: "approve", fingerprint: request.contentFingerprint }, token);
    assert.equal(approved.ok, true, approved.message);
    return answer({ request: request.id });
  }
  const [request] = await db.select().from(s.routinePublicationRequests).where(eq(s.routinePublicationRequests.id, Number(argument)));
  const [latest] = await db.select().from(s.scheduleVersions).where(eq(s.scheduleVersions.termId, request.termId)).orderBy(desc(s.scheduleVersions.versionNumber)).limit(1);
  const published = await review.publishRoutineRequestAction(request.id, { fingerprint: request.contentFingerprint, expectedLatestVersionId: latest?.id ?? null }, token);
  assert.equal(published.ok, true, published.message);
  answer({ ok: true });
}

/** The two steps replace different parts of the app, so each needs a process of its own. */
async function before() {
  const answers = ["account-before", "routine-before"].map((step) => {
    const child = spawnSync(process.execPath, [...process.execArgv, __filename, step], { encoding: "utf8", env: process.env });
    assert.equal(child.status, 0, `${step}: ${child.stderr.slice(-3000)}`);
    return JSON.parse(child.stdout.trim().split(/\r?\n/).at(-1)!) as object;
  });
  answer(Object.assign({}, ...answers));
}

(mode === "before" ? before() : mode.startsWith("account") ? account() : routine()).then(() => process.exit(0)).catch((error) => { console.error(error); process.exit(1); });
