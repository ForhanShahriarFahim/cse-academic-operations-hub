# AUTH-01B — Live Google OAuth verification on staging (hosted PostgreSQL)

Combined specification, sole checklist, verification record and handoff.

Issue: [#1 AUTH-01](https://github.com/ForhanShahriarFahim/cse-academic-operations-hub/issues/1) (external-gate slice following [AUTH-01A](../AUTH-01A/spec.md) AC-09 and [DEP-01B3](../DEP-01B3/spec.md)).
Status: **Complete: accepted by the owner ("Accept live results", 26 December 2026) and merged into local `main`. AC-02 to AC-07 pass; AC-01 was not run and the owner accepted the live staging results in its place. Defect G-1 was found, fixed and deployed to staging.** Zero credentials in Git, `.data/pglite-summer-2026` untouched.
Updated: 26 December 2026 (Asia/Dhaka)
Branch / base: `codex/auth-01b` from local `main` (`1efc18a`); one checkout/writer, no additional worktrees.

## Authorization

On 25 December 2026, after `PUB-02` merged into local `main` (`1efc18a`), the owner replied `"Go for Auth 01B"`.

This authorizes **T-01** (read-only inspection of the auth code, Better Auth 1.7.6 OAuth internals, staging project settings, and writing this specification) only. It does **not** authorize creating or entering Google OAuth credentials, modifying Vercel environment variables, redeploying staging, opening or modifying `.data/pglite-summer-2026`, changing code, merging into `main`, or pushing to GitHub.

The same day (25 December 2026, Asia/Dhaka), after reviewing D-1–D-5, the owner replied **"Approved"**. That approves D-1–D-5 as recommended and authorizes committing this specification (T-02) and carrying out T-03–T-06 (configuring Google OAuth on staging, redeploying `origin/main` `8f58c2a`, running the live Google OAuth test matrix, verifying staging DB counts/audits and Vercel runtime logs, and updating `docs/operations/DEPLOYMENT.md` and this verification record). It does **not** authorize code changes (unless a real defect is found and separately specified), opening `.data/pglite-summer-2026`, merging into `main` before acceptance, or pushing to GitHub.

## Problem

[AUTH-01A](../AUTH-01A/spec.md) delivered D-02 public contacts, the static-guarded 150-action / 20-route adversarial authorization matrix, local Better Auth `validateUserInfo` / session lifecycle checks, and the `/forbidden` 7-role review on PGlite and local PostgreSQL 17.11, leaving **AC-09** pending for real Google OAuth credentials and hosted PostgreSQL. [DEP-01B3](../DEP-01B3/spec.md) has since brought staging live at `https://cse-academic-ops-staging.vercel.app` on Vercel (`sin1`, Node `22.x`) backed by Neon PostgreSQL 17.12 (`staging_main`, Singapore) in **password-only** mode.

What has **never** been exercised end-to-end against live Google servers and hosted PostgreSQL:

- Real Google OAuth 2.0 authorization code exchange and callback handling on `https://cse-academic-ops-staging.vercel.app/api/auth/callback/google` over HTTPS.
- `user.validateUserInfo` refusing an uninvited or Google-disabled Google account in a live browser OAuth callback with zero orphan `auth_user` / `auth_account` / `auth_session` rows.
- Linking Google onto an existing password-created account (`accountLinking: { enabled: true, requireLocalEmailVerified: false }`) and/or activating an invited Google account (`invited` → `active` + `user.activate` audit) on hosted PostgreSQL.
- `signInMethod: "google"` session stamping, `lastLoginAt` updates, `/account` Google session display, return-URL handling (`/login?next=...`), immediate revocation when Google sign-in is disabled, and clean Better Auth log scrubbing (`BUG-LOG-PRIVACY`) in Vercel runtime logs.

## Inspected facts (25 December 2026)

Taken from read-only codebase inspection, `better-auth@1.7.6` internals, read-only Vercel MCP queries (`decrypt: "false"`), and read-only filesystem metadata. Nothing was modified; `.data/pglite-summer-2026` was not opened.

| ID | Finding | Evidence |
|---|---|---|
| **F-1** | **Staging is live and currently password-only.** Vercel project `cse-academic-ops-staging` (`prj_piMxGqrfxZtgeKuqNFeaQUak26ed`, `sin1`, Node `22.x`) runs deployment `dpl_3Q75H7z24A3B9bfD9iYdcLgwcSvp` built from `origin/main` (`8f58c2a`; local `main` is 5 commits ahead with `PUB-02`). Production env vars set: `DATABASE_URL`, `BETTER_AUTH_SECRET`, `BETTER_AUTH_URL`. Neither `GOOGLE_CLIENT_ID` nor `GOOGLE_CLIENT_SECRET` is set. *(Note: `DATABASE_URL` and `BETTER_AUTH_SECRET` currently have Vercel visibility `config` / `readable-secret`; `GOOGLE_CLIENT_SECRET` should be stored as Sensitive.)* | Vercel MCP (`get_project`, `filter_project_envs` with `decrypt: "false"`) |
| **F-2** | **Better Auth 1.7.6 OAuth gates and linking match the portal's rules.** `src/lib/auth/provider.ts` registers `socialProviders.google` (`requireEmailVerification: true`, `prompt: "select_account"`) whenever `authConfigured` and both Google env vars are present. Inspection of `better-auth@1.7.6` (`internal-adapter.mjs`, `link-account.mjs`, `callback.mjs`) confirms `user.validateUserInfo` runs on all three live OAuth paths (`create-user`, `link-account`, `sign-in`) before writing `auth_user` or creating a session, and `databaseHooks.session.create.before` stamps `signInMethod: "google"` for `/callback/:id` and `/callback/google`. `accountLinking: { enabled: true, requireLocalEmailVerified: false }` permits linking a Google-verified email onto an existing password account once `validateUserInfo` admits it. | `src/lib/auth/provider.ts`, `node_modules/better-auth/dist/oauth2/link-account.mjs`, `callback.mjs`, `internal-adapter.mjs` |
| **F-3** | **Exact staging OAuth callback URI and client flow.** `BETTER_AUTH_URL` is `https://cse-academic-ops-staging.vercel.app`, so Better Auth's Google callback URI is exactly **`https://cse-academic-ops-staging.vercel.app/api/auth/callback/google`** (Authorized JavaScript origin: `https://cse-academic-ops-staging.vercel.app`). `SignInForm` passes `callbackURL: next` (`safeReturnPath`) and `errorCallbackURL: "/login?error=google"`; any callback refusal redirects back to `/login` with `query.error` set and shows a single non-enumerating notice. `SignOutButton` calls `authClient.signOut()` and replaces to `/login`. | `src/components/account/sign-in-form.tsx`, `src/app/login/page.tsx`, `src/components/login-button.tsx`, `src/lib/auth/account-policy.ts` |
| **F-4** | **Hosted log privacy and deploy preflight are already wired.** `src/lib/auth/log-privacy.ts` strips emails, query strings, and error payloads from Better Auth logs while preserving standard OAuth error codes. `scripts/deploy-check.ts` already validates that `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET` are set together and non-placeholder without printing values. `scripts/verify-staging.ts smoke` supports `--password-only` but has no `--expect-google` flag yet. | `src/lib/auth/log-privacy.ts`, `scripts/deploy-check.ts`, `scripts/verify-staging.ts` |
| **F-5** | **Institutional data is completely separate.** `.data/pglite-summer-2026` currently holds `1,447` files (`63,570,015` bytes, matching `pglite-summer-2026-post-PUB-01-20261225-2213`) and will not be opened or modified. Staging (`staging_main`) holds only Summer 2026 source data and staging accounts. Per [D-01](../../decisions/INSTITUTIONAL_DECISIONS.md#d-01--first-administrator), the owner's personal Google address stays private (never written into Git, logs, or docs). | Read-only filesystem stat; [INSTITUTIONAL_DECISIONS.md](../../decisions/INSTITUTIONAL_DECISIONS.md#d-01--first-administrator) |

## Decisions for the owner

| ID | Recommended rule | Alternative |
|---|---|---|
| **D-1** | **Create (or reuse) a Google Cloud OAuth 2.0 Web application client for staging** with Authorized JavaScript origin `https://cse-academic-ops-staging.vercel.app` and exact Authorized Redirect URI `https://cse-academic-ops-staging.vercel.app/api/auth/callback/google` (OAuth consent screen in **Testing** mode with your test Google account(s) listed, or **Internal** if Workspace). Enter `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET` (marked **Sensitive**) in Vercel (`cse-academic-ops-staging`, Production target only) — never in Git, chat, or terminal logs. | Use a combined client that also pre-registers `http://localhost:3000/api/auth/callback/google` for local testing (acceptable for staging; production should still use its own separate OAuth client in `DEP-01C`). |
| **D-2** | **Redeploy staging from current `origin/main` (`8f58c2a`)** after adding the two Vercel env vars so `AUTH-01B` changes zero GitHub state unless you explicitly ask to push. | Push local `main` (`1efc18a`, which includes `PUB-02`) to `origin/main` now so Vercel deploys both `PUB-02` and the new Google env vars together. |
| **D-3** | **Keep zero code/schema changes (`src/`, `drizzle/`) unless live Google testing uncovers a real defect.** If a real defect is found, stop, specify the bounded fix, run full required checks + read-only `code-auditor` review, and re-verify on staging. | Also add a `--expect-google` flag to `scripts/verify-staging.ts` now (requires `audit:checks`, build, and `code-auditor` review). |
| **D-4** | **Run the live Google OAuth verification matrix on staging (`https://cse-academic-ops-staging.vercel.app`):** (1) `deploy:check` passes with both Google vars; (2) `/login` shows **Continue with Google**; (3) **refusal check** — Google sign-in for a Google-disabled or uninvited Google account redirects to `/login?error=...` with the non-enumerating notice and **zero** new `auth_session` or unauthorized `auth_account` rows; (4) **permitted D-01 Google sign-in** — turn on Google for your D-01 account on staging (linking to the existing password admin if the email matches, or activating a freshly invited staging account if distinct), verify callback, `/account` showing the **Google** session + `Last signed in`, an audited action, return-URL safety (`/login?next=/routine` vs `/login?next=//evil.example`), and **Sign out**; (5) **live revocation** — turning off Google in `/access` invalidates the active Google session on the next request (then restore your preferred method); (6) **Vercel runtime logs** show zero runtime errors and zero leaked emails/codes/tokens. | Skip the live revocation or invited-activation sub-check (not recommended — revocation is a core `AUTH-01` / `AUTH-02` guarantee). |
| **D-5** | **Mark `#1` locally complete once `AUTH-01B` passes on staging (ready to close at the next agreed GitHub sync), keeping `#19` open for production cutover (`DEP-01C`) and its production-domain OAuth check.** Leave the `DEP-01B3` leftover Neon DB `staging_restore_drill` untouched here unless you also want it dropped now. | Keep `#1` open until `DEP-01C` also verifies Google sign-in on the final production origin; or also drop `staging_restore_drill` during this session. |

**Out of scope:** production OAuth client or custom domain (`DEP-01C`), moving `.data/pglite-summer-2026` (`DEP-01C`), publishing `Spring 2027 v2`, changing `D-07` production owners (unless you choose to record the Google credentials owner in `DEPLOYMENT.md`), schema migrations.

## Acceptance criteria

| ID | Criterion | Evidence |
|---|---|---|
| **AC-01** | `npm run deploy:check` passes (`0` problems, reporting `Google sign-in: both settings present`) against the staging settings without printing values or leaving `.env.production.local` behind. | Command output (no values); `git status` |
| **AC-02** | Staging redeploys cleanly on Vercel with `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET` configured on Production (`GOOGLE_CLIENT_SECRET` marked Sensitive); `GET /api/health` returns `200 ready`, security headers pass, and `GET /login` renders **Continue with Google**. | Vercel deployment log; HTTP check |
| **AC-03** | **Fail-closed live refusal:** attempting live Google sign-in on staging with a Google-disabled or uninvited Google account redirects to `/login?error=...`, shows the non-enumerating refusal notice, leaves the browser signed out, and writes **zero** `auth_session` rows or unauthorized `auth_account` / `auth_user` rows in hosted PostgreSQL. | Owner browser test + read-only DB count check |
| **AC-04** | **Live permitted Google sign-in, linking/activation, return-URL, and sign-out:** signing in via **Continue with Google** with an invited/active Google-enabled account (D-01) completes the Google callback to `https://cse-academic-ops-staging.vercel.app`, creates a `sign_in_method = 'google'` session (and `user.activate` audit if newly invited, or links onto existing `auth_user` if password-created), updates `last_login_at`, shows the **Google** session on `/account`, preserves `/login?next=/routine`, downgrades `/login?next=//evil.example` to `/`, completes an audited action, and signs out cleanly via **Sign out** (protected routes return to `/login`). | Owner browser test + read-only DB/audit check |
| **AC-05** | **Live revocation:** disabling **Google** on that account in `/access` invalidates its active Google session on the next request (and revokes the session row in hosted PostgreSQL), preventing further access until re-enabled or signed in via password. | Owner browser test + read-only DB check |
| **AC-06** | **Log privacy & runtime health:** Vercel runtime logs after both refused and successful live Google flows contain zero unhandled runtime errors and zero leaked email addresses, OAuth authorization codes, or session/access tokens. | Vercel MCP `get_runtime_errors` / `get_runtime_logs` inspection |
| **AC-07** | `.data/pglite-summer-2026` is completely untouched (`1,447` files, `63,570,015` bytes); zero credentials, emails, tokens, or secrets appear in Git or verification records; `docs/operations/DEPLOYMENT.md` and this verification record document the exact staging Google OAuth results. | Directory stat; `git diff`; updated runbook |

## Checklist

- [x] **T-01** Inspect auth code, Better Auth 1.7.6 OAuth internals, Vercel staging project/env metadata, and `.data/` baseline; write this specification (`docs/specs/AUTH-01B/spec.md`) on `codex/auth-01b`.
- [x] **T-02** Owner approves D-1–D-5 (`"Approved"`, 25 December 2026); record approval and commit this specification on `codex/auth-01b`.
- [x] **T-03** (`deploy:check` not run; see the acceptance) Owner creates/configures the Google Cloud OAuth Web client for `https://cse-academic-ops-staging.vercel.app/api/auth/callback/google`, runs `npm run deploy:check` locally with process env vars (no file written), adds `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET` (Sensitive) in Vercel, and redeploys staging (AC-01, AC-02).
- [x] **T-04** Verify `/api/health`, security headers, and `/login` **Continue with Google** on staging; guide owner through live refusal check (AC-03), live D-01 Google sign-in / linking or activation / return-URL / audited edit / sign-out (AC-04), and live revocation check (AC-05) on staging.
- [x] **T-05** Run read-only staging DB count/audit verification (zero PII printed) and inspect Vercel runtime logs/errors for privacy and cleanliness (AC-03–AC-06). If any code defect is discovered, stop, specify, fix, run full checks + read-only `code-auditor` review, and re-verify.
- [x] **T-06** Verify `.data/pglite-summer-2026` untouched and zero secrets in Git; update `docs/operations/DEPLOYMENT.md` and this verification record (AC-07).
- [x] **T-07** Present results for owner acceptance; after acceptance, merge `--no-ff` into local `main` and update `docs/PROJECT_BRIEF.md` and `docs/plans/LOCAL_DELIVERY_2026-10-26.md`.

## Recovery

Staging uses only Summer 2026 source data and staging-only accounts; `.data/pglite-summer-2026` is never opened. If Google OAuth misbehaves or credentials need rotation, remove `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET` in Vercel and redeploy (or roll back to deployment `dpl_3Q75H7z24A3B9bfD9iYdcLgwcSvp`) — staging immediately returns to password-only mode with zero data impact.

## Verification record

### T-03 — credentials and redeploy (25 December 2026, 23:10 Asia/Dhaka)

| Criterion | Result | Evidence |
|---|---|---|
| **AC-01** | **Not run; waived by the owner on 26 December 2026** | `npm run deploy:check` has not been run with the Google values; no `.env.production.local` was created. |
| **AC-02** | **Pass** | Deployment `dpl_C4KdWGri3CBfsJsLHtycieVRF1px` is `READY` from `8f58c2a`. Both Google variables are Sensitive and Production only. `/api/health` returned `200 ready`; `/login` shows **Continue with Google**; `verify-staging.ts smoke` passed (5 routes, headers included). |

- **Google client:** separate Google Cloud project `cse-academic-ops-staging`, External, Testing mode, one test user, one Web client with exactly the D-1 origin and callback.
- **Hand-off:** starting a sign-in goes to `accounts.google.com` with the right client, callback, `select_account` and PKCE; Google shows its sign-in page with no `redirect_uri_mismatch` or `invalid_client`. The client secret itself is only proved by a completed sign-in (T-04).
- **Exposed secret:** the agent's browser read captured the client's first secret in the local session log. The owner was told and added a second secret before anything was saved in Vercel. **Closed 26 December 2026, on the owner's instruction ("Remove the old secret"):** the first secret was disabled at 00:07, a Google sign-in on staging still worked at 00:20, and the secret was then permanently deleted at 00:21. Only the second secret remains. Google says such a change can take up to a few hours, so if Google sign-in fails later that day, add a new secret in Google, enter it in Vercel and redeploy; password sign-in is unaffected.
- **Runtime errors:** none from the new deployment. One `[Better Auth]: State not found` came from the previous deployment at 23:02, before the redeploy; it carries no private data.
- **Baseline before T-04 (counts only):** `auth_user` 2, Google `auth_account` 0, other `auth_account` 2, `auth_session` 0. Google sign-in is off for both staging accounts.

### T-04 — live refusal check, AC-03: pass (25 December 2026, 23:12 Asia/Dhaka)

The agent ran this in the browser pane with the owner's approval ("Run the test"), using the owner's Google account while Google sign-in was off for the staging accounts.

- **Result:** Google's account choice and consent (name, picture, email only) completed; the portal's callback then refused the sign-in and returned to `/login?error=...` with "Google sign-in was not accepted. Google must be turned on for this address in People & access."
- **Signed out:** no session from `/api/auth/get-session`; `/access` still goes to `/login`.
- **Nothing written:** `auth_user` 2, Google `auth_account` 0, other `auth_account` 2, `auth_session` 0, the same as the baseline; no `last_login_at` changed.
- **Secret works:** the refusal came from the portal's own account check, which runs only after Google has exchanged the code, so the client secret in Vercel is valid. It does not show which of the two secrets is in use.
- **Logs:** no log lines or runtime errors from the new deployment. The full AC-06 check follows the successful sign-in.
- **Observation, no change made:** the notice is the same for every refusal, but the address bar holds a reason code (`method_not_allowed`, or `account_not_invited` in the code). Only someone already signed in to that Google account can see it.

### T-04 — live permitted sign-in, AC-04: partial, one defect found (25 December 2026, 23:14–23:17 Asia/Dhaka)

The owner signed in with the administrator password and approved the run ("I've signed in, go ahead"). The agent turned Google on for that account in `/access` and then used the owner's Google account.

| Step | Result |
|---|---|
| Sign out of the password session | Pass: no session; `/access` goes to `/login` |
| **First** Google sign-in, `?next=/routine` | **Fail:** returned to `/login` with `email_not_verified`, although Google had verified the address. It still linked the Google account and marked the address verified; no session was created. |
| **Second** Google sign-in, same link | Pass: landed on `/routine`; one session with `sign_in_method = 'google'`; `last_login_at` updated |
| Account pages | Pass: `/access/1` shows a **Google** session; `/account` shows the new "Last signed in" |
| Audited action in the Google session | Pass: account details saved unchanged (`user.details`) |
| Sign out of the Google session | Pass: no session; `/access` goes to `/login` |
| Google sign-in with `?next=//evil.example` | Pass: landed on `/` |
| Runtime logs | One line from this version, `[Better Auth]: email_not_verified`; no address, code or token in it |

### Defect G-1 — the first Google sign-in fails for an account created with a password

- **Who it affects:** everyone whose account was set up with a password and later has Google turned on. Their first attempt is refused with a message saying Google is not turned on, which is wrong; the second attempt works. No access is given to anyone who should not have it.
- **Cause:** password accounts store `auth_user.email_verified = false`. On the first Google sign-in, `better-auth@1.7.6` (`oauth2/link-account.mjs`) links the account and saves `email_verified = true`, but then applies our `requireEmailVerification: true` to the copy it read before that update, and refuses.
- **Why tests missed it:** the safety scenarios create sessions directly and call `validateUserInfo` alone; none runs a full Google callback for a password-created account.

**Fix (D-6): approved by the owner ("Approve the fix", 25 December 2026); this covers the change, its tests and the review on this branch, not a push, a merge or a redeploy.** in `src/lib/auth/provider.ts`, check Google's own verified flag inside `validateUserInfo` (refuse with `email_not_verified` unless it is `true`) and remove `requireEmailVerification`. The check then runs before anything is linked, so an unverified Google address would be refused earlier than today. `getOptionalActor` keeps its separate verified check on every Google session. No schema change.

**Tests:** a safety scenario that runs the whole callback against a simulated Google for a password-created account (first attempt signs in), an unverified address (refused, nothing written), and the existing refusals. Then the required checks, a read-only `code-auditor` review, and a staging redeploy. The redeploy needs the fix on `origin/main`, so it needs a push the owner has to approve.

**Verification of the fix (25 December 2026):**

| Check | Result |
|---|---|
| New test on the old code | Fails as staging did: `email_not_verified` on the first Google sign-in of a password account |
| New test on the fixed code | Passes: first and second sign-in, invited account, and every refusal with nothing written |
| Safety groups `AUTH-02`, `AUTH-01A`, `BUG-LOG-PRIVACY`, `DEP-01A` | Pass on PGlite and PostgreSQL 17.11 |
| `npm run audit:checks` | 50 of 50 steps pass |
| `npm run build` | Passes (`CIRCLE_NODE_TOTAL=4`) |
| Independent `code-auditor` | 2 Low findings: one corrected, one left open ([audit log](../../reviews/AUDIT_LOG.md)) |
| Staging | **Not deployed.** The staging administrator is already linked to Google, so a first sign-in can only be repeated there with a second Google account |

**Acceptance (25 December 2026):** asked to accept the fix, merge it into local `main` and push `main` to GitHub with `PUB-02` so that staging updates, the owner replied **"Accept, merge and push"**. This accepts the G-1 fix only; `AUTH-01B` itself stays open for AC-01, AC-05 and the rest of T-04 to T-07.

**On staging (25 December 2026, 23:47 Asia/Dhaka):** `main` was pushed at `606404a` and deployment `dpl_CuSypV2g5PksSM1de1FRtoRBG3bs` is `READY` from it. `/api/health` returned `200 ready`, the smoke check passed (5 routes), and signing out and in again with Google landed on `/routine` with one Google session and a new `last_login_at`; no log lines from this version. This was a repeat sign-in: the administrator was already linked, so the *first* sign-in is proven by the local test and not yet on staging. `PUB-02` is deployed too, but staging has no published routine to show it on.

### AC-05 — live revocation: pass (26 December 2026, 00:00 Asia/Dhaka)

The portal does not let an administrator turn off their own sign-in methods, so the owner approved giving the staging-only account "Staging no-role test" the System administrator role for this check ("Give temporary role"). The role ends by itself after 26 December 2026.

| Step | Result |
|---|---|
| Owner signed in with Google in their own browser | One Google session for the administrator |
| Google turned off for the administrator, from the second administrator's session in the browser pane | `user.methods` audit row names the second administrator; password stays on |
| Hosted database straight after | The Google session is gone; the second administrator's password session is untouched |
| Owner's own browser | Signed out; **Continue with Google** is refused with the standard notice (owner's screenshot) |

**Restored (26 December 2026, 00:06):** Google is on again for the administrator beside the password, a Google sign-in worked again, and the temporary role is ended; the administrator is again the only account with a role.

**Not done on staging, by the owner's choice ("Skip this check"):** repeating a *first* Google sign-in of a password account on the fixed version. That case is proven by the full-callback test on PGlite and PostgreSQL.

### AC-06 and AC-07 (26 December 2026)

- **AC-06, pass:** the runtime logs of both Google-enabled versions hold only short codes (`email_not_verified`, `State not found`, `Invalid password`): no address, code, token or unhandled error. Four `State not found` lines within one second were requests to the callback address without a sign-in; all were refused.
- **AC-07, pass so far:** `.data/pglite-summer-2026` still holds `1,447` files and `63,570,015` bytes; no credential or personal address is in the branch. The [deployment runbook](../../operations/DEPLOYMENT.md) records the staging result.

## Acceptance (26 December 2026)

Asked to accept `AUTH-01B` as complete with the live staging results in place of `deploy:check`, the owner replied **"Accept live results"**. Google sign-in, the hosted database and the site address have worked together on staging, which shows the settings are present and valid. `deploy:check` itself was not run with these values.

## Handoff

`AUTH-01B` is complete. The fix (`606404a`) and its records (`1b967d0`) are on `origin/main`, and `#1` was closed on 26 December 2026 at the owner's request ("push main to GitHub and close issue #1"). Its hosted PostgreSQL gate rests on [DEP-01B3](../DEP-01B3/spec.md); recovering a lost administrator was tested on local databases only, not on the hosted one.

- **Left open:** the very narrow email-change race in the [audit log](../../reviews/AUDIT_LOG.md); the first Google sign-in of a password account is proven by the automated test, not repeated on the fixed staging version.
- **Next (owner's choice):** `DEP-01C` (`#19`, production), which needs the D-07 owners, its own Google client for the final address, and `deploy:check` run while that client's secret is still on screen.
