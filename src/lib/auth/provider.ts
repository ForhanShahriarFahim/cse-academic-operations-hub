import { betterAuth } from "better-auth";
import { nextCookies } from "better-auth/next-js";
import { drizzleAdapter } from "@better-auth/drizzle-adapter";
import { and, eq, sql } from "drizzle-orm";
import { db } from "@/db";
import { authAccount, authSession, authUser, authVerification, portalUsers } from "@/db/schema";
import { googleIdTokenEmail, isUsableStatus, normalizeEmail } from "./account-policy";
import { writeAuthLog } from "./log-privacy";
import { MAX_PASSWORD_LENGTH } from "./password-rules";

/** Sign-in of any kind needs a long secret and a base URL (AUTH-02 AC-06: password sign-in works without Google). */
export const authConfigured = Boolean(
  process.env.BETTER_AUTH_SECRET && process.env.BETTER_AUTH_SECRET.length >= 32 && process.env.BETTER_AUTH_URL,
);

export const googleAuthConfigured = authConfigured && Boolean(process.env.GOOGLE_CLIENT_ID && process.env.GOOGLE_CLIENT_SECRET);

/** Better Auth paths a session may be created from, and the method each one means. */
function methodForPath(path: string | undefined): "password" | "google" | null {
  if (path === "/sign-in/email") return "password";
  // The OAuth callback reports its route template; Google is the only social provider configured.
  if (path === "/callback/:id" || path === "/callback/google") return "google";
  return null;
}

// Even a misconfigured deployment fails closed: without a secret and URL no
// actor is ever resolved, and no internal route is allowed anonymously.
export const auth = betterAuth({
  baseURL: process.env.BETTER_AUTH_URL ?? "http://localhost:3000",
  secret: process.env.BETTER_AUTH_SECRET ?? "unconfigured-local-auth-secret-do-not-use-for-login",
  database: drizzleAdapter(db, {
    provider: "pg",
    schema: { user: authUser, session: authSession, account: authAccount, verification: authVerification },
  }),
  // Its log lines can repeat request values (BUG-LOG-PRIVACY D-3).
  logger: { log: writeAuthLog },
  // The portal sets and checks passwords through its own server actions
  // (src/lib/auth/sign-in.ts, account-actions.ts), so lockout, throttling and
  // audit always apply. The library's own HTTP routes for them stay closed.
  emailAndPassword: {
    enabled: true,
    disableSignUp: true,
    autoSignIn: false,
    minPasswordLength: 12,
    // The library counts UTF-16 units, where one emoji is two; the portal itself limits characters (password-rules.ts).
    maxPasswordLength: MAX_PASSWORD_LENGTH * 2,
  },
  disabledPaths: [
    "/sign-in/email", "/sign-up/email", "/request-password-reset", "/reset-password", "/reset-password/:token",
    "/change-password", "/set-password", "/update-user", "/change-email", "/delete-user", "/link-social", "/unlink-account",
  ],
  socialProviders: googleAuthConfigured ? {
    google: {
      clientId: process.env.GOOGLE_CLIENT_ID!,
      clientSecret: process.env.GOOGLE_CLIENT_SECRET!,
      prompt: "select_account",
    },
  } : {},
  account: {
    // Google may join an account whose password was set first (its email is an
    // administrator-entered identifier, never mailbox-verified). Google must
    // still report the address as verified, which validateUserInfo below checks; it
    // admits only invited, usable accounts with Google enabled. Reviewed in AUTH-02 T-10.
    accountLinking: { enabled: true, requireLocalEmailVerified: false },
  },
  user: {
    validateUserInfo: async ({ user, source }) => {
      if (source.method !== "oauth" || source.oauth?.providerId !== "google") return { error: "provider_not_allowed" };
      const email = user.email ? normalizeEmail(user.email) : "";
      if (!email) return { error: "email_required" };
      // Checked here, before anything is written, and not with the provider's `requireEmailVerification`:
      // that reads the account as it was before linking, so it refused the first Google sign-in of every
      // account set up with a password (AUTH-01B G-1).
      // Google's own claim is read too: since 1.7.16 the library turns the text "true" into true before
      // it gets here. Only a real true counts, and a missing profile is refused (SEC-01).
      if (user.emailVerified !== true || source.oauth.profile?.email_verified !== true) return { error: "email_not_verified" };
      const [account] = await db.select({ status: portalUsers.status, googleEnabled: portalUsers.googleEnabled })
        .from(portalUsers).where(eq(sql`lower(${portalUsers.email})`, email)).limit(1);
      if (!account || !isUsableStatus(account.status)) return { error: "account_not_invited" };
      if (!account.googleEnabled) return { error: "method_not_allowed" };
    },
  },
  session: {
    cookieCache: { enabled: false },
    additionalFields: { signInMethod: { type: "string", required: false, input: false } },
  },
  databaseHooks: {
    user: {
      create: {
        // WEB-POLISH-01 D-5: block creating an orphan auth_user if an admin suspended,
        // disabled Google, or renamed the invited account right after validateUserInfo.
        before: async (user) => {
          const email = user.email ? normalizeEmail(user.email) : "";
          if (user.emailVerified !== true || !email) throw new Error("google_email_not_verified");
          const [portal] = await db.select({ status: portalUsers.status, googleEnabled: portalUsers.googleEnabled })
            .from(portalUsers).where(eq(sql`lower(${portalUsers.email})`, email)).limit(1);
          if (!portal || !isUsableStatus(portal.status) || !portal.googleEnabled) {
            throw new Error("google_account_not_allowed");
          }
        },
      },
    },
    account: {
      create: {
        // WEB-POLISH-01 D-5 (AUTH-01B open audit finding): if an administrator changes an
        // account's email, disables Google, or suspends the account between validateUserInfo
        // and account linking, refuse the link before writing it and clean up any unlinked
        // orphan auth_user created moments earlier in a non-transactional registration.
        before: async (account) => {
          if (account.providerId !== "google") return;
          const cleanupOrphan = async () => {
            await db.delete(authUser).where(and(
              eq(authUser.id, account.userId),
              sql`not exists (select 1 from ${authAccount} where ${authAccount.userId} = ${authUser.id})`,
              sql`not exists (select 1 from ${authSession} where ${authSession.userId} = ${authUser.id})`,
            ));
          };
          const tokenEmail = googleIdTokenEmail(account.idToken);
          if (!tokenEmail) {
            await cleanupOrphan();
            throw new Error("google_email_not_verified");
          }
          const [portal] = await db.select({ status: portalUsers.status, googleEnabled: portalUsers.googleEnabled })
            .from(portalUsers).where(eq(sql`lower(${portalUsers.email})`, tokenEmail)).limit(1);
          if (!portal || !isUsableStatus(portal.status) || !portal.googleEnabled) {
            await cleanupOrphan();
            throw new Error("google_account_not_allowed");
          }
          const [existingAuthUser] = await db.select({ email: authUser.email })
            .from(authUser).where(eq(authUser.id, account.userId)).limit(1);
          if (existingAuthUser && normalizeEmail(existingAuthUser.email) !== tokenEmail) {
            await cleanupOrphan();
            throw new Error("google_email_changed");
          }
        },
      },
    },
    session: {
      create: {
        // Every session records how it was made; getOptionalActor refuses it once that method is turned off.
        before: async (session, context) => {
          const signInMethod = methodForPath(context?.path);
          if (!signInMethod) return false;
          if (signInMethod === "google") {
            // WEB-POLISH-01 D-5: re-verify the committed auth_user, its live Google account link
            // (deleted on email change), and portal_users state right before minting a session.
            const [linkedUser] = await db.select({
              email: authUser.email,
              emailVerified: authUser.emailVerified,
            }).from(authUser).where(eq(authUser.id, session.userId)).limit(1);
            if (!linkedUser || linkedUser.emailVerified !== true) return false;
            const liveEmail = normalizeEmail(linkedUser.email);
            const googleAccounts = await db.select({ idToken: authAccount.idToken })
              .from(authAccount)
              .where(and(eq(authAccount.userId, session.userId), eq(authAccount.providerId, "google")));
            if (!googleAccounts.some((acc) => googleIdTokenEmail(acc.idToken) === liveEmail)) {
              // If Better Auth's post-link updateUser(emailVerified: true) raced after an admin
              // email rename deleted the Google link, restore emailVerified = false on the unverified address.
              await db.update(authUser).set({ emailVerified: false }).where(and(
                eq(authUser.id, session.userId),
                eq(sql`lower(${authUser.email})`, liveEmail),
                sql`not exists (select 1 from ${authAccount} where ${authAccount.userId} = ${authUser.id} and ${authAccount.providerId} = 'google')`,
              ));
              return false;
            }
            const [portal] = await db.select({ status: portalUsers.status, googleEnabled: portalUsers.googleEnabled })
              .from(portalUsers).where(eq(sql`lower(${portalUsers.email})`, liveEmail)).limit(1);
            if (!portal || !isUsableStatus(portal.status) || !portal.googleEnabled) return false;
          }
          return { data: { ...session, signInMethod } };
        },
        // "Last signed in" for Google; password sign-in records it with the lockout reset.
        after: async (session) => {
          if ((session as { signInMethod?: string }).signInMethod !== "google") return;
          await db.update(portalUsers).set({ lastLoginAt: new Date() })
            .where(eq(sql`lower(${portalUsers.email})`, sql`(select lower(${authUser.email}) from ${authUser} where ${authUser.id} = ${session.userId})`));
        },
      },
    },
  },
  rateLimit: {
    enabled: true,
    storage: "memory",
    window: 60,
    max: 60,
    customRules: { "/sign-in/social": { window: 60, max: 10 }, "/callback/*": { window: 60, max: 10 } },
  },
  advanced: { disableCSRFCheck: false },
  plugins: [nextCookies()],
});
