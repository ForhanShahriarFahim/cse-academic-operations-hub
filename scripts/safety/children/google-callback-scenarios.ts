/**
 * AUTH-01B G-1: the whole Google sign-in, from the button to the session, through the real
 * route handlers and the real provider in a pinned SAFE-01 child. Only Google's token answer
 * is simulated, so no request leaves this computer. Refusals must write nothing.
 * Reports one JSON line: { lines: string[] }.
 */
import assert from "node:assert/strict";
import { and, eq, sql } from "drizzle-orm";
import { as, COOKIE, loadApp } from "./auth-runtime";
import type * as DbModule from "../../../src/db";
import type * as SchemaModule from "../../../src/db/schema";
import type * as AuthModule from "../../../src/lib/auth";
import type * as ProviderModule from "../../../src/lib/auth/provider";
import type * as StoreModule from "../../../src/lib/auth/account-store";
import type * as RouteModule from "../../../src/app/api/auth/[...all]/route";

// Synthetic, and set before the provider loads: it registers Google only when both are present.
const CLIENT_ID = "safe01-synthetic-client";
Object.assign(process.env, { GOOGLE_CLIENT_ID: CLIENT_ID, GOOGLE_CLIENT_SECRET: "safe01-synthetic-google-secret" });

const { db } = loadApp<typeof DbModule>("src/db/index.ts");
const { portalUsers, roleAssignments, authSession, authAccount, authUser, auditEvents } = loadApp<typeof SchemaModule>("src/db/schema.ts");
const { getOptionalActor } = loadApp<typeof AuthModule>("src/lib/auth/index.ts");
const { auth: provider, googleAuthConfigured } = loadApp<typeof ProviderModule>("src/lib/auth/provider.ts");
const store = loadApp<typeof StoreModule>("src/lib/auth/account-store.ts");
const route = loadApp<typeof RouteModule>("src/app/api/auth/[...all]/route.ts");
const ORIGIN = process.env.BETTER_AUTH_URL!;

interface Profile { sub: string; email: string; email_verified?: unknown; name: string }
let profile: Profile | null = null;
const part = (value: unknown) => Buffer.from(JSON.stringify(value)).toString("base64url");

/** Google's token endpoint. Any other address is a test fault, never a real request. */
globalThis.fetch = async (input) => {
  const url = input instanceof Request ? input.url : String(input);
  assert.equal(url, "https://oauth2.googleapis.com/token", "only Google's token endpoint may be called");
  assert.ok(profile, "a simulated Google account is chosen");
  const now = Math.floor(Date.now() / 1000);
  const claims = { iss: "https://accounts.google.com", aud: CLIENT_ID, iat: now, exp: now + 3600, ...profile };
  return Response.json({
    access_token: "safe01-access", expires_in: 3600, token_type: "Bearer", scope: "openid email profile",
    id_token: `${part({ alg: "RS256", kid: "safe01", typ: "JWT" })}.${part(claims)}.c2FmZTAx`,
  });
};

const cookiesOf = (response: Response) => response.headers.getSetCookie().map((cookie) => cookie.split(";")[0]);
let caller = 0;

/** Presses "Continue with Google", chooses `account` there and follows Google back to the portal. */
async function signInWithGoogle(account: Profile): Promise<{ path: string; error: string | null; session: string | null }> {
  const address = { "x-forwarded-for": `198.51.100.${++caller}`, origin: ORIGIN };
  const start = await route.POST(new Request(`${ORIGIN}/api/auth/sign-in/social`, {
    method: "POST", headers: { ...address, "content-type": "application/json" },
    body: JSON.stringify({ provider: "google", callbackURL: "/routine", errorCallbackURL: "/login?error=google" }),
  }));
  assert.equal(start.status, 200);
  const google = new URL(((await start.json()) as { url: string }).url);
  assert.equal(google.host, "accounts.google.com");
  assert.equal(google.searchParams.get("redirect_uri"), `${ORIGIN}/api/auth/callback/google`);
  profile = account;
  try {
    const query = new URLSearchParams({ state: google.searchParams.get("state")!, code: "safe01-code" });
    const back = await route.GET(new Request(`${ORIGIN}/api/auth/callback/google?${query}`, { headers: { ...address, cookie: cookiesOf(start).join("; ") } }));
    assert.equal(back.status, 302);
    const target = new URL(back.headers.get("location")!, ORIGIN);
    assert.equal(target.origin, ORIGIN);
    const session = cookiesOf(back).find((cookie) => cookie.startsWith(`${COOKIE}=`))?.slice(COOKIE.length + 1) || null;
    return { path: target.pathname, error: target.searchParams.getAll("error").at(-1) ?? null, session };
  } finally { profile = null; }
}

const TABLES = ["portal_users", "role_assignments", "auth_session", "auth_account", "auth_user", "audit_events"];
async function fingerprint(): Promise<string> {
  const parts: string[] = [];
  for (const table of TABLES) {
    const { rows } = await db.execute<{ digest: string }>(sql.raw(`select md5(coalesce(string_agg(t::text, '|' order by t::text), '')) as digest from ${table} t`));
    parts.push(`${table}:${rows[0].digest}`);
  }
  return parts.join(",");
}

let cachedPasswordHash: string | null = null;

async function person(email: string, options: { password: boolean; google: boolean; status?: string }) {
  const [user] = await db.insert(portalUsers).values({
    email, displayName: email.split("@")[0], status: options.status ?? "active", passwordEnabled: options.password, googleEnabled: options.google,
  }).returning();
  await db.insert(roleAssignments).values({ userId: user.id, role: "read_only_viewer", departmentId: null, activeFrom: new Date(Date.now() - 60_000) });
  if (options.password) {
    cachedPasswordHash ??= await (await provider.$context).password.hash("safe01 google callback phrase");
    await db.transaction((tx) => store.storePasswordHash(tx as never, user, cachedPasswordHash!, new Date()));
  }
  return user;
}

const google = (email: string): Profile => ({ sub: `sub-${email}`, email, email_verified: true, name: "Synthetic Google Person" });
/** The same person with another verified claim; undefined leaves the claim out of Google's answer. */
const claiming = (email: string, email_verified: unknown): Profile => ({ ...google(email), email_verified });

async function signedIn(email: string, userId: number, account: Profile, label: string) {
  const result = await signInWithGoogle(account);
  assert.deepEqual([result.path, result.error], ["/routine", null], `${label}: signs in and returns to the page asked for`);
  assert.ok(result.session, `${label}: a session cookie is set`);
  const actor = await as(result.session, () => getOptionalActor());
  assert.equal(actor?.id, userId, `${label}: the session belongs to the account`);
  const [user] = await db.select().from(authUser).where(eq(authUser.email, email));
  assert.equal(user.emailVerified, true, label);
  const links = await db.select().from(authAccount).where(and(eq(authAccount.userId, user.id), eq(authAccount.providerId, "google")));
  assert.equal(links.length, 1, `${label}: one Google link`);
  const [portal] = await db.select().from(portalUsers).where(eq(portalUsers.id, userId));
  assert.ok(portal.lastLoginAt && Date.now() - portal.lastLoginAt.getTime() < 60_000, `${label}: last signed in is recorded`);
  assert.equal(portal.status, "active", `${label}: the account is active`);
  return db.select().from(authSession).where(and(eq(authSession.userId, user.id), eq(authSession.signInMethod, "google")));
}

async function refused(account: Profile, code: string, label: string) {
  const before = await fingerprint();
  const result = await signInWithGoogle(account);
  assert.deepEqual([result.path, result.error, result.session], ["/login", code, null], label);
  assert.equal(await fingerprint(), before, `${label}: nothing may be written`);
}

(async () => {
  assert.equal(googleAuthConfigured, true);
  const lines: string[] = [];

  // G-1: the first Google sign-in of an account that was set up with a password.
  const withPassword = await person("gcb-password@example.invalid", { password: true, google: true });
  assert.equal((await signedIn(withPassword.email, withPassword.id, google(withPassword.email), "password account, first time")).length, 1);
  assert.equal((await signedIn(withPassword.email, withPassword.id, google(withPassword.email), "password account, second time")).length, 2);
  const invited = await person("gcb-invited@example.invalid", { password: false, google: true, status: "invited" });
  assert.equal((await signedIn(invited.email, invited.id, google(invited.email), "invited account, first time")).length, 1);
  const activations = await db.select().from(auditEvents).where(and(eq(auditEvents.action, "user.activate"), eq(auditEvents.entityId, invited.id)));
  assert.equal(activations.length, 1, "the invited account is activated once");
  lines.push("Google callback (G-1): an account set up with a password signs in with Google the first time and again; an invited Google account is activated once, with one audit row; one link, a Google session and the return page each");

  // An address Google does not vouch for: a password account, an invited one that never signed in, and a linked one.
  const unlinked = await person("gcb-unlinked@example.invalid", { password: true, google: true });
  const newcomer = await person("gcb-newcomer@example.invalid", { password: false, google: true, status: "invited" });
  const unverified: [string, unknown][] = [["false", false], ["absent", undefined], ["text", "true"]];
  for (const [name, value] of unverified) {
    // The library itself refuses to link an address it reads as unverified; text passes there and stops at the portal's own check.
    await refused(claiming(unlinked.email, value), value ? "email_not_verified" : "account_not_linked", `password account, verified flag ${name}`);
    await refused(claiming(newcomer.email, value), "email_not_verified", `invited account, verified flag ${name}`);
    await refused(claiming(withPassword.email, value), "email_not_verified", `linked account, verified flag ${name}`);
  }
  const off = await person("gcb-off@example.invalid", { password: true, google: false });
  await refused(google(off.email), "method_not_allowed", "Google turned off");
  const suspended = await person("gcb-suspended@example.invalid", { password: true, google: true, status: "suspended" });
  await refused(google(suspended.email), "account_not_invited", "suspended account");
  await refused(google("gcb-stranger@example.invalid"), "account_not_invited", "address without an account");
  lines.push(`Google callback refusals: an address Google does not verify (${unverified.length} forms; password, invited and linked accounts), Google off, suspended and unknown addresses return to sign-in and write no account, link, session or audit row`);

  // WEB-POLISH-01 D-5: mid-callback email-change / disable races (AUTH-01B open audit finding).
  // Race 1: admin renames a password account between validateUserInfo and linkAccount.
  const raceLink = await person("gcb-race-link@example.invalid", { password: true, google: true });
  const [raceLinkAuth] = await db.select().from(authUser).where(eq(authUser.email, raceLink.email));
  const origValidate = provider.options.user!.validateUserInfo!;
  let race1Fired = false;
  provider.options.user!.validateUserInfo = async (input) => {
    const verdict = await origValidate(input);
    if (!verdict && !race1Fired) {
      race1Fired = true;
      await db.update(portalUsers).set({ email: "gcb-race-link-renamed@example.invalid" }).where(eq(portalUsers.id, raceLink.id));
      await db.update(authUser).set({ email: "gcb-race-link-renamed@example.invalid", emailVerified: false }).where(eq(authUser.id, raceLinkAuth.id));
    }
    return verdict;
  };
  try {
    const res1 = await signInWithGoogle(google(raceLink.email));
    assert.equal(race1Fired, true, "race 1 fired");
    assert.equal(res1.path, "/login", "race 1 returns to sign-in");
    assert.equal(res1.error, "unable_to_link_account", "race 1 refused by account.create.before");
    assert.equal(res1.session, null, "race 1 issues no session");
  } finally {
    provider.options.user!.validateUserInfo = origValidate;
  }
  const [raceLinkAuthAfter] = await db.select().from(authUser).where(eq(authUser.id, raceLinkAuth.id));
  assert.equal(raceLinkAuthAfter.email, "gcb-race-link-renamed@example.invalid");
  assert.equal(raceLinkAuthAfter.emailVerified, false, "race 1 leaves emailVerified false");
  assert.equal((await db.select().from(authAccount).where(and(eq(authAccount.userId, raceLinkAuth.id), eq(authAccount.providerId, "google")))).length, 0, "race 1 writes no stale Google link");
  assert.equal((await db.select().from(authSession).where(eq(authSession.userId, raceLinkAuth.id))).length, 0, "race 1 writes no session");

  // Race 2: admin renames a password account right after linkAccount commits, before createSession.
  const raceSession = await person("gcb-race-session@example.invalid", { password: true, google: true });
  const [raceSessionAuth] = await db.select().from(authUser).where(eq(authUser.email, raceSession.email));
  const accountHooks = provider.options.databaseHooks!.account!.create! as unknown as {
    after?: (account: { providerId: string; userId: string; idToken?: string | null }, ctx: unknown) => Promise<void>;
  };
  const origAccountAfter = accountHooks.after;
  let race2Fired = false;
  accountHooks.after = async (acc, ctx) => {
    if (origAccountAfter) await origAccountAfter(acc, ctx);
    if (acc.providerId === "google" && acc.userId === raceSessionAuth.id && !race2Fired) {
      race2Fired = true;
      await db.delete(authAccount).where(and(eq(authAccount.userId, raceSessionAuth.id), eq(authAccount.providerId, "google")));
      await db.update(authUser).set({ email: "gcb-race-session-renamed@example.invalid", emailVerified: false }).where(eq(authUser.id, raceSessionAuth.id));
      await db.update(portalUsers).set({ email: "gcb-race-session-renamed@example.invalid" }).where(eq(portalUsers.id, raceSession.id));
    }
  };
  try {
    const res2 = await signInWithGoogle(google(raceSession.email));
    assert.equal(race2Fired, true, "race 2 fired");
    assert.equal(res2.path, "/login", "race 2 returns to sign-in");
    assert.equal(res2.error, "unable_to_create_session", "race 2 refused by session.create.before");
    assert.equal(res2.session, null, "race 2 issues no session");
  } finally {
    accountHooks.after = origAccountAfter;
  }
  const [raceSessionAuthAfter] = await db.select().from(authUser).where(eq(authUser.id, raceSessionAuth.id));
  assert.equal(raceSessionAuthAfter.email, "gcb-race-session-renamed@example.invalid");
  assert.equal(raceSessionAuthAfter.emailVerified, false, "race 2 restores emailVerified false on renamed address");
  assert.equal((await db.select().from(authAccount).where(and(eq(authAccount.userId, raceSessionAuth.id), eq(authAccount.providerId, "google")))).length, 0, "race 2 leaves no Google link");
  assert.equal((await db.select().from(authSession).where(eq(authSession.userId, raceSessionAuth.id))).length, 0, "race 2 writes no session");

  // Race 3a: admin suspends a brand-new invited account right after validateUserInfo, before createUser commits.
  const raceInvited = await person("gcb-race-invited@example.invalid", { password: false, google: true, status: "invited" });
  let race3aFired = false;
  provider.options.user!.validateUserInfo = async (input) => {
    const verdict = await origValidate(input);
    if (!verdict && !race3aFired) {
      race3aFired = true;
      await db.update(portalUsers).set({ status: "suspended" }).where(eq(portalUsers.id, raceInvited.id));
    }
    return verdict;
  };
  try {
    const res3a = await signInWithGoogle(google(raceInvited.email));
    assert.equal(race3aFired, true, "race 3a fired");
    assert.equal(res3a.path, "/login", "race 3a returns to sign-in");
    assert.equal(res3a.error, "unable_to_create_user", "race 3a refused by user.create.before");
    assert.equal(res3a.session, null, "race 3a issues no session");
  } finally {
    provider.options.user!.validateUserInfo = origValidate;
  }
  assert.equal((await db.select().from(authUser).where(eq(authUser.email, raceInvited.email))).length, 0, "race 3a leaves 0 orphan auth_user rows");

  // Race 3b: admin renames a brand-new invited account in the micro-window between createUser and createAccount.
  const raceInvitedRename = await person("gcb-race-reg-rename@example.invalid", { password: false, google: true, status: "invited" });
  const accountCreateHooks = provider.options.databaseHooks!.account!.create! as unknown as {
    before?: (account: { providerId: string; userId: string; idToken?: string | null }, ctx: unknown) => Promise<unknown>;
  };
  const origAccountBefore = accountCreateHooks.before!;
  let race3bFired = false;
  accountCreateHooks.before = async (acc, ctx) => {
    if (acc.providerId === "google" && !race3bFired) {
      const [created] = await db.select({ email: authUser.email }).from(authUser).where(eq(authUser.id, acc.userId)).limit(1);
      if (created?.email.toLowerCase() === raceInvitedRename.email) {
        race3bFired = true;
        await db.update(portalUsers).set({ email: "gcb-race-reg-renamed@example.invalid" }).where(eq(portalUsers.id, raceInvitedRename.id));
      }
    }
    return origAccountBefore(acc, ctx);
  };
  try {
    const res3b = await signInWithGoogle(google(raceInvitedRename.email));
    assert.equal(race3bFired, true, "race 3b fired");
    assert.equal(res3b.path, "/login", "race 3b returns to sign-in");
    assert.equal(res3b.error, "unable_to_create_user", "race 3b refused by account.create.before");
    assert.equal(res3b.session, null, "race 3b issues no session");
  } finally {
    accountCreateHooks.before = origAccountBefore;
  }
  assert.equal((await db.select().from(authUser).where(eq(authUser.email, raceInvitedRename.email))).length, 0, "race 3b cleans up orphan auth_user row");

  lines.push("Google callback races (WEB-POLISH-01 D-5): mid-callback email rename before linkAccount, email rename before createSession (emailVerified restored false), and suspension/rename during invited registration all refuse with 0 stale Google links, 0 sessions, and 0 orphan auth_user rows");

  console.log(JSON.stringify({ lines }));
})().then(() => process.exit(0)).catch((error) => { console.error(error); process.exit(1); });
