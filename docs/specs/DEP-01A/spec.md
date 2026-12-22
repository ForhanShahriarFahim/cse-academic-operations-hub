# DEP-01A — make the portal safe to deploy, without deploying it

Combined specification, sole checklist, verification record and handoff.

Issue: [#19 DEP-01](https://github.com/ForhanShahriarFahim/cse-academic-operations-hub/issues/19) (stays open; this is its first slice)
Status: **Approved as written on 23 December 2026. Implementation in progress.**
Updated: 23 December 2026 (Asia/Dhaka)
Branch / base: `codex/dep-01a` from local `main` (`ce11a3f`); one checkout/writer, no additional worktrees.

## Authorization

On 22 December 2026 the owner said "Go for the next task". The handoff listed DEP-01A first, for inspection and specification only. The other two candidates are blocked: RUT-03 needs D-05 answers and AUTH-01B needs live credentials. Implementation needed the owner's approval of this document.

On 23 December 2026 the owner answered the request to approve D-1 to D-9 as written with "Approve as written". This covers implementing the scope below on this branch. It does not cover a push, a deployment, any account or credential, or opening `.data`. Merging waits for acceptance (T-09).

## Problem

The README says the portal can run on Vercel with hosted PostgreSQL, but nobody has tested that path. Inspection found faults that would expose private data, load development data into production, or break features there. All of them can be fixed and tested on this machine, before any account, credential or hosting decision exists.

## Inspected behavior (22 December 2026)

Probes ran the current production build (`.next`, built after the last source change) against a disposable PostgreSQL 17.11 cluster. The probe files and cluster are removed. The metadata fingerprint of `.data` (4,868 files) was the same before and after the main probe. No institutional database was opened.

| ID | Finding | Evidence |
|---|---|---|
| **F-1** | **The build lists the institutional database as part of the app.** 151 of 153 route traces include all 1,438 files of `.data/pglite-summer-2026`, plus `output/`, `docs/` and `scripts/`. A build made here and uploaded with `vercel deploy --prebuilt` would be expected to carry private student data. A build from GitHub would not, because `.data` is not in Git. | Read from `.next/server/**/*.nft.json` |
| **F-2** | **The traced files total about 240 MB.** Vercel's limit is [250 MB per function](https://vercel.com/docs/functions/limitations). `output/` alone is 113 MB. | Same traces, summed file sizes |
| **F-3** | **An empty production database gets the development dataset.** `db:prepare` with `NODE_ENV=production` loaded 1 term, 42 teachers and 183 classes. `npm start` runs the same preparation, and the README tells the operator to run it on the hosted database. | Probe |
| **F-4** | **Migrations started together fail with raw errors.** Of three at once, one succeeded and two stopped on `CREATE TABLE`. The database was left correct (38 journal rows). | Probe |
| **F-5** | **The health check says "ok" on an unusable database.** With no tables at all, `/api/health` returned 200 while `/public/routine` returned 500. | Probe |
| **F-6** | **One server opened 19 database connections; the limit is meant to be 10.** Compiled copies of `src/db/index.ts` each create a pool in production. | Probe |
| **F-7** | **A dropped database connection is an uncaught exception.** The pool has no error handler. `next start` survived and recovered, and no password or secret was in the log; another host may end the process instead. | Probe |
| **F-8** | **Some allowed uploads are too big for Vercel.** Its request and response limit is [4.5 MB](https://vercel.com/docs/functions/limitations). The app allows 5 MB certificate backgrounds, and leave applications with three 2 MB files (6 MB in one request). | Code and Vercel documentation |
| **F-9** | **Basic security headers are missing**, and `X-Powered-By: Next.js` is sent. The app uses no frames. | Probe, code |
| **F-10** | **`npx next build` is not recognized as a build.** Only `npm run build` is, so the direct command would select the configured database: here, the institutional folder. | Code (`src/db/index.ts`); not run |
| **F-11** | **Failures outside the signed-in area have no friendly page.** Only `(portal)` has an error page. | Code |

Already sound:

- The app refuses to start on Vercel without `DATABASE_URL`.
- Public, sign-in and health pages loaded with a database account that can read and write rows but not change tables. Saving with such an account is not yet tested.
- Locks last only for one transaction.
- Encrypted backup and restore is proven locally (SAFE-01 T-06).
- Vercel [overwrites `X-Forwarded-For`](https://vercel.com/docs/headers/request-headers), so sign-in throttling sees the real address there.

## Decisions for the owner

Below, **production PostgreSQL** means any PostgreSQL database that is opened in production mode **or** is not on this computer. Operator commands default to development mode, so the mode alone would not protect a hosted database.

| ID | Recommended rule | Alternative |
|---|---|---|
| **D-1** | **Local work only.** No hosting account, credential, deployment, push or cost. Later slices: DEP-01B (staging, backup drill, moving real data) and DEP-01C (production). | — |
| **D-2** | **Private files can never enter a build.** Exclude `.data`, `.tmp`, `.env*`, `output`, `docs`, `scripts` and tests from the traces, add `.vercelignore`, and make `npm run build` **fail** if any still appears. Recognize every kind of Next.js build, so none opens a real database (F-1, F-2, F-10). | — |
| **D-3** | **A production PostgreSQL database never gets the development data automatically.** `db:prepare` stops with an explanation if it is empty. Loading the Summer 2026 source there needs an explicit command that names the target. Local PGlite and development behavior stay as they are (F-3). | Keep automatic loading and rely on the operator |
| **D-4** | **Migrating production PostgreSQL is a deliberate step.** `npm start` and `auth:bootstrap` refuse pending migrations there; only `db:migrate --confirm "<target>"` applies them. Simultaneous runs wait for each other (F-4). This extends the BUG-AUTO-MIGRATE rule. | Only add the waiting; keep automatic migration |
| **D-5** | **Lower two upload limits everywhere.** Certificate background: 5 MB → **4 MB**. Leave attachments: still 3 files of 2 MB, but at most **4 MB per submission**; the rest can be added afterwards, as today. Stored files are kept, and larger existing backgrounds are streamed so they still open (F-8). | Keep the limits and depend on Vercel's beta 20 MB option, which needs a paid plan |
| **D-6** | **An honest health check.** 200 only when the database answers and its migrations match the app; otherwise 503 with `unreachable`, `behind` or `ahead`. No host, version or error text is shown (F-5). | — |
| **D-7** | **Safer connections and pages.** One shared pool per process, with an error handler and a connection timeout. Add `nosniff`, no framing, a referrer policy and, over HTTPS, HSTS; drop `X-Powered-By`. Add a plain error page for public and sign-in pages (F-6, F-7, F-9, F-11). A full script policy (CSP) is left out: it needs its own testing. | — |
| **D-8** | **`npm run deploy:check`**, which opens no database. It checks the settings for a deployment (database address with TLS, final HTTPS address, secret length, Google settings complete or absent, Node version) and names what is wrong without printing values. | Checklist in the documentation only |
| **D-9** | **One deployment runbook**: staging, production, rollback, first administrator, a least-privilege database account, backup drill, and the open D-07 owner names shown as blanks. | — |

**Out of scope:** creating accounts; choosing a database provider, region or monitoring service; live Google sign-in (AUTH-01B); copying the institutional data to PostgreSQL; shared throttling across server instances (the database-backed account lockout still applies); official publication (RUT-03); schema changes; any operation on `.data`.

**For DEP-01B, not needed now:** there is no tool to move the institutional PGlite data into PostgreSQL. It needs its own specification, a rehearsal on copies and your permission, because it opens private student data.

## Scope

**Expected files:** `next.config.ts`, `.vercelignore`, `package.json`, `src/db/` (`index`, `prepare`, `migrate`, `seed`, `target`), the health route, a root error page, certificate and leave size limits with their hint text, the certificate file route, two scripts (trace check, `deploy:check`), a `DEP-01A` safety group, README, a new `docs/operations/DEPLOYMENT.md`, the recovery runbook and the brief.

No permission, academic rule or stored record changes. The only visible changes are the two upload limits and the new error page.

## Acceptance criteria

| ID | Criterion | Evidence |
|---|---|---|
| AC-01 | After `npm run build`, no trace contains a file from the D-2 list, and the traced total is reported and well under 250 MB. A planted violation makes the build command fail. | Build output |
| AC-02 | `npm run build` and a direct `next build`, run in a synthetic root, open no configured database. | Safety group |
| AC-03 | `db:prepare` on an empty production PostgreSQL loads nothing and explains the next step, including for a remote host in development mode. The explicit command works only with the exact target. PGlite and local development PostgreSQL preparation behave as before. | Safety group |
| AC-04 | With a migration pending on production PostgreSQL, `db:prepare`, `prestart` and `auth:bootstrap` refuse and change nothing. Three confirmed `db:migrate` runs at once all succeed, with each migration applied once. | Safety group, both adapters where applicable |
| AC-05 | Health returns 200 only on a matching database, and 503 for unreachable, behind and ahead, with no internal details. | Safety group and compiled server |
| AC-06 | One compiled server stays within 10 connections under parallel requests, and recovers from a dropped connection without an uncaught exception. | Compiled server on PostgreSQL |
| AC-07 | A database account without table-changing rights completes sign-in, an audited edit and a publication. | Safety group on PostgreSQL |
| AC-08 | A 4 MB background is accepted and a larger one refused with a clear message; leave submissions over 4 MB in total are refused and save nothing; an existing 5 MB background still opens. | Domain and safety checks |
| AC-09 | D-7 headers are present on public, sign-in and portal pages; private pages keep their `no-store` and `no-referrer` rules. The error page works at 1440 and 390 px with no axe violations. | Compiled browser check |
| AC-10 | `deploy:check` passes a valid set, names each fault in an invalid set, prints no value and opens no database. | Safety group |
| AC-11 | `typecheck`, `lint`, `test:domain`, `build`, `test:ui` and the full `test:safety` with PostgreSQL pass; the `.data` fingerprint is unchanged. | Command output |
| AC-12 | README, runbooks and brief match the new behavior and claim no hosted verification. | Diff review |

The full safety sweep is proposed because the shared database module changes. Independent groups run side by side where the harness allows it.

## Checklist

- [x] **T-01** Inspect and specify (this document).
- [x] **T-02** Owner approval of D-1–D-9; record and commit.
- [ ] **T-03** Build contents, build detection and the trace check (AC-01, AC-02).
- [ ] **T-04** Preparation, migration and health (AC-03–AC-05).
- [ ] **T-05** Pool, headers and error page (AC-06, AC-07, AC-09).
- [ ] **T-06** Upload limits (AC-08).
- [ ] **T-07** `deploy:check`, runbook and README (AC-10, AC-12).
- [ ] **T-08** Final checks and verification record (AC-11); present for acceptance.
- [ ] **T-09** Owner acceptance, then merge into local `main`.

## Risks

- **Excluding a file the app needs.** The exclusions name whole folders the app does not read while serving, and AC-06 and AC-09 run the compiled app. The database commands that read `drizzle/` and `docs/source` run from a checkout, not from the deployed app.
- **Stricter commands.** Review and safety scripts that prepare PostgreSQL in production mode may rely on today's automatic behavior. T-04 finds and updates them rather than weakening the rule.
- **Hosted behavior stays unproven.** Passing this slice does not certify Vercel, a provider's PostgreSQL or Google sign-in.

## Handoff

D-1–D-9 are approved. Next action: the first unticked task in the checklist. Nothing is pushed.
