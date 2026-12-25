# DEP-01B3 — Staging deployment on Vercel with hosted PostgreSQL

Combined specification, sole checklist, verification record and handoff.

Issue: [#19 DEP-01](https://github.com/ForhanShahriarFahim/cse-academic-operations-hub/issues/19) (stays open after this slice for `DEP-01C` production cutover and `D-07` operational owners). Third and final slice of `DEP-01B` (staging), following [DEP-01A](../DEP-01A/spec.md), [DEP-01B1](../DEP-01B1/spec.md), and [DEP-01B2](../DEP-01B2/spec.md).
Status: **Approved (D-1–D-7 as written, 25 December 2026) on `codex/dep-01b3`; staging database ready and backup drill passed; staging is live and all checks passed; waiting for the owner's acceptance.** Zero real `.data/` touched; `#19` stays open for `DEP-01C`.
Updated: 25 December 2026 (Asia/Dhaka)
Branch / base: `codex/dep-01b3` from `main` (`49e471c`); one checkout/writer, no additional worktrees.

## Authorization

On 25 December 2026, while stepping away, the owner paused `PUB-01` for later and asked to work on a task that can proceed without their presence. After reviewing this specification, the owner replied **"Approved D1 to D7. Proceed with DEP-01B."**

That approves D-1–D-7 and authorizes committing this specification (T-02) and carrying out T-03–T-07 (staging Vercel project + hosted PostgreSQL 17 setup with Summer 2026 source data via `db:load-source`, `deploy:check`, remote Git build, live smoke checks, hosted encrypted backup/restore drill, Vercel rollback drill, and runbook updates). It does **not** authorize opening or moving `.data/pglite-summer-2026`, production deployment (`DEP-01C`), merging into `main` before acceptance, or pushing unless requested. `PUB-01` (Spring 2027 v1 publication) remains queued for when the owner is available.

## Problem

`DEP-01A`, `DEP-01B1`, and `DEP-01B2` proved build safety, least-privilege database access, `deploy:check`, `db:move`, and the real-data move rehearsal on this computer only (local PostgreSQL 17.11). As [DEPLOYMENT.md](../../operations/DEPLOYMENT.md) and [DATABASE_RECOVERY.md](../../operations/DATABASE_RECOVERY.md) explicitly record:

- No Vercel project or hosted PostgreSQL database exists yet.
- Remote Linux `npm run build` (`next build && tsx scripts/check-build-files.ts`) has never run on Vercel.
- Hosted PostgreSQL TLS (`sslmode=verify-full`), pooled runtime vs direct owner operator connections, least-privilege `portal_app` writes, Better Auth HTTPS cookies on `*.vercel.app`, encrypted hosted `pg_dump` / `pg_restore`, and Vercel deployment rollback remain untested.
- `AUTH-01B` (#1 live Google OAuth) also needs a stable HTTPS staging origin (`https://<staging>/api/auth/callback/google`) before live OAuth callback testing can run.

## Inspected facts (25 December 2026)

Taken from read-only Vercel MCP queries, GitHub repo metadata, codebase inspection, and local tool checks. Nothing was created, deployed, or modified; `.data/pglite-summer-2026` was not opened.

| ID | Finding | Evidence |
|---|---|---|
| **F-1** | **Vercel account is authenticated and empty.** Vercel account `forhanfahim` (`team_hieohPPEMWzx3YavmJQ7Sj6V`, Hobby plan) currently has `0` projects, `0` installed Marketplace integrations (no Neon/Postgres provisioned), and `0` linked GitHub namespaces (`git_namespaces: []`). Local `vercel` CLI is not installed; Vercel MCP is connected. | Vercel MCP (`get_auth_user`, `list_projects`, `list_integration_configurations`, `git_namespaces`) |
| **F-2** | **GitHub repository is ready for Git-backed builds.** `ForhanShahriarFahim/cse-academic-operations-hub` is public with default branch `main` synchronized at `49e471c`. Per [DEPLOYMENT.md](../../operations/DEPLOYMENT.md), Vercel must build from Git — never `vercel deploy --prebuilt` from this machine holding `.data/`. Linking the Vercel GitHub App is a one-time owner step in the Vercel Dashboard before creating the Git-backed project. | `gh repo view`, `DEPLOYMENT.md` |
| **F-3** | **All runtime advisory locks are transaction-scoped and pool-safe.** All 16 `pg_advisory_*` call sites across `src/` use `pg_advisory_xact_lock` / `pg_advisory_xact_lock_shared` (zero session-level `pg_advisory_lock`), so PgBouncer transaction pooling works without lock leaks. `src/db/index.ts` already caps `Pool` at `max: 5` when `process.env.VERCEL` is set (`connectionTimeoutMillis: 10_000`) with pool and client error listeners. | Code search (`src/**/*.ts`), `src/db/index.ts:37` |
| **F-4** | **Strict TLS and collation rules apply to hosted PostgreSQL.** `src/db/tls.ts` requires `sslmode=verify-full` and rejects `uselibpqcompat` (many provider dashboards default to `sslmode=require`, which must be updated to `sslmode=verify-full`). Operator commands (`db:migrate`, `db:load-source`, `pg_dump`) need the **direct (unpooled)** owner URL, while Vercel runtime uses the **pooled** least-privilege `portal_app` role (`DEPLOYMENT.md`). Future `db:move` (`DEP-01C`) also requires `UTF8` with `C` / `POSIX` / `C.UTF-8` collation (`src/db/move.ts:52`), which should be verified on the staging database now. | `src/db/tls.ts`, `src/db/move.ts:47-60`, `DEPLOYMENT.md` |
| **F-5** | **Vercel build pipeline & trace guards are in place.** `package.json` runs `next build && tsx scripts/check-build-files.ts` (`tsx` is in `dependencies`). `next.config.ts` sets `poweredByHeader: false`, `serverExternalPackages: ["@electric-sql/pglite"]`, `outputFileTracingExcludes` (`.data`, `.tmp`, `output`, `docs`, `scripts`, `tests`, `.env*`), `bodySizeLimit: "6mb"`, and security/cache headers. Because `tsconfig.json` includes `**/*.ts` (`scripts/`, `tests/`), Vercel's default build install (including `devDependencies`) is required for `next build` TypeScript checking. | `package.json`, `next.config.ts`, `tsconfig.json`, `scripts/check-build-files.ts` |
| **F-6** | **Password-only staging works without Google OAuth.** `src/lib/auth/provider.ts` enables password sign-in whenever `BETTER_AUTH_URL` (`https://...`, no trailing slash) and `BETTER_AUTH_SECRET` (`>= 32` random chars) are configured, leaving Google disabled when `GOOGLE_CLIENT_ID` / `GOOGLE_CLIENT_SECRET` are unset (`deploy:check` reports `ok: not set; password sign-in only`). | `src/lib/auth/provider.ts`, `scripts/deploy-check.ts` |
| **F-7** | **Local PostgreSQL 17.11 dump/restore tools are present.** `F:\AI\tools\pgsql-17.11\pgsql\bin\pg_dump.exe` exists on this computer for executing the hosted encrypted `pg_dump` / `pg_restore` drill (choosing PostgreSQL 17 on the host ensures major-version parity with `pg_dump` 17.11). | Local path check, `DATABASE_RECOVERY.md` |
| **F-8** | **Staging must hold zero real institutional data.** `src/db/load-source.ts` loads the checked-in Summer 2026 source routine into an empty PostgreSQL database with `--confirm "<target>"` and refuses if any of 7 core tables already has rows. `.data/pglite-summer-2026` is never opened or moved during `DEP-01B3`. | `src/db/load-source.ts`, `DEPLOYMENT.md` |

## Decisions for the owner

| ID | Recommended rule | Alternative |
|---|---|---|
| **D-1** | **Use hosted PostgreSQL 17 (recommended: Neon Postgres free tier via Vercel Marketplace `neon`, or standalone Neon project) in the region closest to Vercel's function region (e.g., `sin1` Singapore or `iad1` US East).** Verify `UTF8` + `C`/`C.UTF-8` collation, create the least-privilege `portal_app` role (`DEPLOYMENT.md`), use direct owner URL for operator commands and pooled `portal_app` URL with `?sslmode=verify-full` for Vercel `DATABASE_URL`. | Use another hosted PostgreSQL 17 provider (e.g., Supabase or self-managed PG 17) matching `sslmode=verify-full` and PG 17 `pg_dump` parity |
| **D-2** | **Link GitHub (`ForhanShahriarFahim/cse-academic-operations-hub`) to Vercel (`forhanfahim`) and create a dedicated staging project (e.g., `cse-academic-ops-staging`) building strictly from Git (`main`).** Never run `vercel deploy --prebuilt` from this computer holding `.data/`. | Use a different project name or staging branch |
| **D-3** | **Populate staging strictly with checked-in Summer 2026 source data (`db:load-source`) and one staging-only admin account (`auth:bootstrap --password`).** Never open, copy, or upload `.data/pglite-summer-2026` during `DEP-01B3`. | — |
| **D-4** | **Run `DEP-01B3` with password sign-in only (no Google OAuth yet).** Once the staging HTTPS URL is live and verified, follow up with `AUTH-01B` (#1) using `https://<staging>/api/auth/callback/google`. | Provide Google OAuth credentials now and combine `AUTH-01B` into staging (widens scope; not recommended) |
| **D-5** | **Keep staging accessible at its `*.vercel.app` HTTPS URL without Vercel SSO blocking `/api/health` and `/public/routine`**, relying on Better Auth for all internal portal routes (remember: staging contains only public Summer 2026 source data and zero real student/private data). | Keep Vercel Deployment Protection enabled and verify `/api/health` + routes using a Vercel protection bypass secret |
| **D-6** | **Execute and record all staging verification drills before accepting `DEP-01B3`:** (1) `npm run deploy:check` on staging env vars (remove temp `.env.production.local` immediately), (2) clean remote Vercel Git build + `check-build-files` trace output, (3) live smoke tests (`/api/health` = `200 ready`, `/public/routine`, sign-in, audited edit, sign-out, zero-role denial, security headers, 4 MB upload rejection), (4) hosted encrypted `pg_dump` → restore into a second empty staging database → row/fingerprint parity & app check with timings, and (5) Vercel rollback drill to a prior staging deployment and back. | Defer the backup/restore or rollback drill (not recommended — `DEPLOYMENT.md` requires both on staging before production) |
| **D-7** | **Keep `#19` open after `DEP-01B3` for `DEP-01C` (production cutover, real `db:move`, and naming the 7 `D-07` production operational owners).** Optionally fill in any already-decided `D-07` owner names in `DEPLOYMENT.md` during T-07. | Record all 7 `D-07` owners now in `DEPLOYMENT.md` |

**Out of scope:** moving `.data/pglite-summer-2026` (`DEP-01C`), production custom domain/TLS, live Google OAuth (`AUTH-01B`), publishing `Spring 2027 v1` (`PUB-01`), schema migrations, paid hosting upgrades.

## Acceptance criteria

| ID | Criterion | Evidence |
|---|---|---|
| AC-01 | Staging Vercel project builds directly from GitHub `main` (`ForhanShahriarFahim/cse-academic-operations-hub`); Vercel build logs confirm `next build` and `scripts/check-build-files.ts` pass with zero private or excluded project files and largest route well under `250 MB`. | Vercel build log |
| AC-02 | Hosted PostgreSQL 17 database is provisioned (`UTF8` + `C`/`C.UTF-8` verified), migrated to `0037` via `db:migrate --confirm "<target>"` using the direct owner account, configured with the least-privilege `portal_app` role (`DEPLOYMENT.md`), and loaded via `db:load-source --confirm "<target>"` (zero real `.data/` touched). | Command output (no secrets) |
| AC-03 | `npm run deploy:check` passes with `0` problems against the exact staging environment settings (`DATABASE_URL` pooled `portal_app` with `sslmode=verify-full`, `BETTER_AUTH_URL`, `BETTER_AUTH_SECRET`, Node version); no secret values are printed or committed, and any local temporary `.env.production.local` is deleted immediately. | Command output; `git status` |
| AC-04 | Staging admin account is bootstrapped via `npm run auth:bootstrap --password` against the staging database and activated via its one-time setup link (never logged or committed). | Operator confirmation |
| AC-05 | Live staging smoke checks pass: `GET /api/health` returns `200 {"ok":true,"status":"ready"}`, `GET /public/routine` loads anonymously (`No published routine` for unpublished Summer 2026 source), security headers (`X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy`, `Strict-Transport-Security`, no `X-Powered-By`) are present, sign-in + 1 audited edit + sign-out succeed using `portal_app`, an account without roles is denied at `/forbidden`, and an oversized `>4 MB` upload is cleanly refused. | Verification script / HTTP & browser checks |
| AC-06 | Hosted encrypted `pg_dump` (`safe-01-pg-dump-aes256gcm-v1` or `pg_dump --format=custom` piped through AES-256-GCM with separate key outside repo) succeeds against the staging database, restores cleanly into a **second empty** hosted database, passes table-count/fingerprint parity, and serves `/api/health` `200 ready` — with timings recorded and the temporary restore DB cleaned up afterwards. | Drill output & timings |
| AC-07 | Vercel rollback drill succeeds: a second staging deployment (e.g., harmless doc commit) is rolled back to the prior deployment cleanly and verified via `/api/health`, then restored to latest. | Vercel deployment log |
| AC-08 | `.data/pglite-summer-2026` is completely untouched (file count, byte size, and SHA-256 manifest unchanged); zero database credentials, tokens, or secrets appear in Git, logs, or docs; `DEPLOYMENT.md` and `DATABASE_RECOVERY.md` are updated with exact hosted staging evidence and timings. | Directory/diff checks & updated runbooks |

## Checklist

- [x] **T-01** Inspect Vercel account state, GitHub repo, build/trace config, advisory locks, TLS/collation rules, and local PG 17 tools; write this specification (`docs/specs/DEP-01B3/spec.md`) on `codex/dep-01b3`.
- [x] **T-02** Owner approves D-1–D-7 (`"Approved D1 to D7. Proceed with DEP-01B."`, 25 December 2026); record approval and commit this specification (`9d234f2`).
- [x] **T-02b** Build, audit, and self-test `scripts/verify-staging.ts` (`check-db`, `smoke`, `backup-drill`, `self-test`) on disposable local PostgreSQL 17.11 + compiled Next.js server (`0` `.data/` opens; `tsc`, `eslint`, and `CIRCLE_NODE_TOTAL=4 npm run build` pass).
- [x] **T-02c** Independent `code-auditor` review of `scripts/verify-staging.ts`: 13 findings (6 Medium, 7 Low), all corrected ([audit log](../../reviews/AUDIT_LOG.md#feature-review--dep-01b3-staging-script-25-december-2026)).
- [x] **T-03** Owner links GitHub to Vercel (`forhanfahim`) and provisions hosted PostgreSQL 17 (D-1, D-2); verify collation, apply `db:migrate --confirm`, create `portal_app`, run `db:load-source --confirm`, and run `auth:bootstrap --password` (AC-02, AC-04).
- [x] **T-04** Verify staging env settings with `npm run deploy:check` (delete temp `.env.production.local`), configure Vercel env vars on the Git-backed staging project, and verify the first remote Vercel Git build + `check-build-files` log (AC-01, AC-03).
- [x] **T-05** Run live staging smoke checks (health, public route, security headers, sign-in/audited edit/sign-out, zero-role denial, upload guard) (AC-05).
- [ ] **T-06** Run hosted encrypted `pg_dump` / `pg_restore` drill into a second empty hosted database and Vercel rollback drill; record timings and clean up temporary restore DB/files (AC-06, AC-07).
- [x] **T-07** Verify `.data/` untouched and zero secrets in Git; update `docs/operations/DEPLOYMENT.md`, `docs/operations/DATABASE_RECOVERY.md`, and this verification section (AC-08); if any code fix was needed, run full required checks + read-only `code-auditor` review.
- [ ] **T-08** Owner acceptance, `--no-ff` merge into local `main` (updating `docs/PROJECT_BRIEF.md` and `docs/plans/LOCAL_DELIVERY_2026-10-26.md`); `#19` stays open for `DEP-01C`.

## Recovery

Staging uses only checked-in Summer 2026 source data and a separate hosted database; local `.data/pglite-summer-2026` is never touched. Any failed staging database setup can be dropped and recreated from scratch (`DEPLOYMENT.md` step 1). Any bad staging deployment can be rolled back or removed in Vercel without affecting local `main` or local data.

## Checkpoint & current blocker (25 December 2026)

- **Attempted T-03 project creation via Vercel MCP (`create_git_project`):** refused by Vercel API (`400 bad_request`: `"Failed to link ForhanShahriarFahim/cse-academic-operations-hub. You need to add a Login Connection to your GitHub account first."`). No Vercel Marketplace integration provisioning tool exists in MCP (`list_integration_configurations: []`).
- **Completed local staging tooling (`scripts/verify-staging.ts`):** provides `check-db` (UTF8 + C/C.UTF-8 collation, PG 17 version, migration parity, `portal_app` `USAGE`/no-`CREATE`, schema-qualified counts), `smoke` (`/api/health` `200 ready` + `no-store`, `/public/routine`, `/login` password-only form check, `/set-password` `no-referrer` + `no-store`, anonymous `/publications` -> `/login` redirect, D-7 security headers), `backup-drill` (AES-256-GCM `safe-01-pg-dump-aes256gcm-v1` encrypted dump with bundled Node CA roots for Windows `sslmode=verify-full`, restore into separate confirmed empty DB, full 71-table fingerprint parity + timings), and `self-test`.
- **Verification on disposable PG 17.11:** `npx tsx scripts/verify-staging.ts self-test` passed (`check-db`, `smoke` 5 routes / 18 ms, `backup-drill` 71 tables / 146 rows / 4.3 s, and negative refusals), `npx tsc --noEmit` passed, `npx eslint scripts/verify-staging.ts` passed, and `CIRCLE_NODE_TOTAL=4 npm run build` passed (`157` lists, `2,697` files, `63.9 MB` total, `30.7 MB` largest route, zero private files). `.data/pglite-summer-2026` untouched (`1,446` files, `63,438,943` bytes).
- **Waiting on owner (2 browser steps to unblock T-03):**
  1. Connect GitHub on Vercel (`https://vercel.com/account/login-connections`) granting access to `ForhanShahriarFahim/cse-academic-operations-hub`.
  2. Provision a hosted PostgreSQL 17 project (e.g., Neon free tier) with two databases (`staging_main` and empty `staging_restore_drill`) and keep credentials private in local shell env vars.

### After the review (T-02c, 25 December 2026)

The review is in the [audit log](../../reviews/AUDIT_LOG.md#feature-review--dep-01b3-staging-script-25-december-2026). Where the list above differs, this applies:

- `check-db` now fails unless the server is PostgreSQL 17 and `portal_app` has exactly the rights in `DEPLOYMENT.md`. `--expect-loaded` also requires the source data.
- `backup-drill` needs **direct** owner addresses, refuses a source that is empty or at other migrations, and keeps a backup only with `--keep-dir` and `--key-file` together, both outside the repository. Otherwise the encrypted copy and its key are deleted at the end.
- **Still by hand in T-05:** sign-in, one audited edit, sign-out, `/forbidden` and the upload refusal. **Still by hand in T-06:** the grants on the restored copy (`DEPLOYMENT.md`, "Backup drill"), its `/api/health`, and removing it. Keep staging idle during the drill, or the comparison reports a false difference.
- Create `portal_app` with the SQL in `DEPLOYMENT.md`, not in the Neon console, whose roles get wider rights.

Checks: `self-test` on disposable PostgreSQL 17.11, `npm run audit:checks` (50 of 50) and `CIRCLE_NODE_TOTAL=4 npm run build` pass. Nothing has run against a hosted database or Vercel.

### Hosted databases created (T-03, first part, 25 December 2026)

The owner connected the Vercel and Neon connectors. Then, through the Neon connector:

- Created the free-plan Neon project `cse-academic-ops-staging`: PostgreSQL 17.12, Singapore (`aws-ap-southeast-1`). Use Vercel's `sin1` region for the functions.
- Created `staging_main` and `staging_restore_drill` with the statement in `DEPLOYMENT.md`. Read back: UTF8, `C` order, owner `neondb_owner`, 0 objects in each.
- An older, unused project `academic-operations-portal` (PostgreSQL 18, Ohio, 26 September 2026) was left alone. It does not fit D-1.

No password was requested or shown. Migrations, `portal_app`, source data and the administrator are still to do.

### Staging database, Vercel project and backup drill (T-03, T-04 and T-06 in part, 25 December 2026)

The owner installed the Vercel app on GitHub and saved the owner address privately (`F:\AI\private\cse-staging\`, outside the repository; never print or commit its files).

- **Database:** `db:migrate` applied all 38 migrations (51 s). `portal_app` was created with the documented SQL. `db:load-source` loaded 42 teachers, 78 courses and 183 meetings (118 s). `check-db --expect-loaded` reports no problems: PostgreSQL 17.12, UTF8, code-point order, exact rights. `portal_app` signs in through the pooled address and may not create tables (42501).
- **Vercel:** project `cse-academic-ops-staging`, linked to GitHub, production branch `main`, address `https://cse-academic-ops-staging.vercel.app`. Region changed from `iad1` to `sin1` and Node.js from 26 to 22, as tested here.
- **Settings:** `deploy:check` has 0 problems with the exact values. They went in as process values, so no `.env.production.local` was written.
- **Backup drill (AC-06):** 71 tables and 1,616 rows, 453,509 bytes, full match. Fingerprint 5.3 s, dump and encrypt 20.3 s, decrypt and restore 99.2 s, compare 11.6 s, total 138.4 s from this computer to Singapore. After the documented grants, the compiled app ran on the restored database as `portal_app`: `/api/health` 200 and all five smoke routes passed. The restore database still has to be removed.

- **First Git build (AC-01):** deployment `dpl_3ttzMxriwsoJ4Txq35mD9wj4RJSm` from GitHub `main` `49e471c`, about 90 s. `check-build-files` on Vercel: 155 lists, 1,875 files, 41.5 MB, largest route 30.7 MB, no private files. The owner entered the three settings; they are limited to Production.
- **Access (D-5):** Vercel's default already gives the approved result. `https://cse-academic-ops-staging.vercel.app` opens without a Vercel sign-in; the addresses of single builds and branches redirect to Vercel's sign-in. No protection was changed.
- **Live smoke (AC-05 in part):** `smoke --password-only` passes over HTTPS: 5 routes, security headers and HSTS, first `/api/health` 1.1 s. `/public/routine` shows "No published routine"; `/access` redirects to `/login`.
- **Rollback drill (AC-07):** a second build of the same commit (`dpl_BX55GqRSoSKvKWCxh3qFy6vYKGHm`) went live, was rolled back to the first and then promoted again. The files the site served changed each time, within about 5 s for the rollback and 11 s for the return. `/api/health` answered 200 at every check, and `smoke` passed on the rolled-back build. The latest build is live.

- **Administrator (AC-04):** the owner ran `create-admin.ps1`, used the one-time link and signed in. The database shows 1 active account with the system administrator role and the matching audit events.
- **Signed-in checks (AC-05 in part), as the administrator on the live site:** a note on room NB-407 was saved and appears in the room's history with its author and as a `room.update` audit event. A 4.8 MB certificate background was refused with "Backgrounds can be up to 4 MB" and created nothing; a 5 MB request sent past the page got 413 from Vercel. Vercel shows no runtime errors.

- **Sign-out and no-role account (AC-05):** after sign-out, `/access` returned to `/login`. The staging-only account `norole@example.com` was created and its only role ended; the owner set its password. Signed in, it got "Access not granted" (`/forbidden`) on seven internal pages and 403 on a direct certificate download. It is signed out, still active and without a role.
- **Data and secrets (AC-08):** `.data/pglite-summer-2026` was not opened by this work: 1,446 files, 63,438,943 bytes, newest change 18:18:19, before this branch began (18:34). 37 files differ from the 16:56 post-ACC-01 backup; they changed at 18:17-18:18, when the portal was opened for `PUB-01`. The passwords and secret of staging are in no commit of this branch.

**Left to do:**
1. Remove `staging_restore_drill` once the owner agrees (rest of T-06). It holds only a copy of the staging data.
2. Optional: suspend `norole@example.com` when an administrator is next signed in on staging.
3. Owner review and acceptance (T-08). Merge into local `main` only after that.

## Handoff

Checkpoint committed on `codex/dep-01b3` (base `main` `49e471c`), T-01 to T-02c done; T-03 to T-05 and T-07 are done; T-06 lacks only the removal of the drill database. Waiting for the owner's acceptance (T-08). The first build is live. Waiting for the owner (see above). `PUB-01` (Spring 2027 v1 publication) remains queued for when the owner is available. Its approved specification is on `codex/pub-01` (`06bd444`); take a fresh cold backup first, because the 16:56 one no longer matches (PUB-01 D-1).

Leave `next-env.d.ts`, `output/perf-01/verified-pglite.json`, and `output/perf-01/verified-postgresql.json` uncommitted; they were modified before this work.
