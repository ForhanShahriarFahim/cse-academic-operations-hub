# Development guide

Setup details, database targets, commands and code layout. For the short version, see the [README](../README.md); for how the parts work together, see the [architecture overview](architecture/OVERVIEW.md).

## Installation

### Requirements

- Node.js
- npm
- Optional: PostgreSQL for a shared or deployed environment

### Local setup

```bash
git clone https://github.com/ForhanShahriarFahim/cse-academic-operations-hub.git
cd cse-academic-operations-hub
npm install
npm run dev
```

Open [http://localhost:3000](http://localhost:3000). The public routine is available without a login. Internal pages require an account created by the portal administrator.

Without `DATABASE_URL`, the first development start creates `.data/pglite-summer-2026`, applies the checked-in migrations, and loads the verified Summer 2026 source dataset. Later starts preserve changes. Once that folder exists it holds institutional data, and `npm run dev`, `npm start`, `db:prepare` and `auth:bootstrap` never migrate it: if the checkout has migrations the folder lacks, they stop with a plain refusal and nothing is changed ([BUG-AUTO-MIGRATE](specs/BUG-AUTO-MIGRATE/spec.md)). Migrate it through the backed-up route in the [recovery runbook](operations/DATABASE_RECOVERY.md#institutional-pglite-migration), or work on a disposable copy (`PGLITE_DATA_DIR`, or `npm run ux:review`).

### Enable sign-in

Sign-in needs `BETTER_AUTH_URL` (the exact origin of this app) and `BETTER_AUTH_SECRET` (at least 32 random characters) in `.env.local`. Email/password sign-in then works; Google is optional ([AUTH-02](specs/AUTH-02/spec.md)). Keep secrets out of Git.

**First administrator with a password** (no Google needed):

1. Set `PORTAL_BOOTSTRAP_ADMIN_EMAIL` (and optionally `PORTAL_BOOTSTRAP_ADMIN_NAME`), then run `npm run auth:bootstrap -- --password` **once**. It creates the administrator with Password sign-in and prints a one-time setup link (72 hours) to the terminal. The link is not stored or logged anywhere; only its hash is kept.
2. Open the link, choose a password, and you are signed in. Use **People & access** to create accounts. Each new Password account gets its own setup link, which you send to the person yourself.

**Google sign-in** (optional): also set `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET` from a Google OAuth **Web application** client that authorizes `http://localhost:3000/api/auth/callback/google` ([Google's server-side OAuth setup](https://developers.google.com/identity/protocols/oauth2/web-server)). Turn Google on per account in People & access. `npm run auth:bootstrap` without `--password` creates a Google-only first administrator as before.

**Recovery:** if an administrator is locked out or has forgotten the password, run `npm run auth:bootstrap -- --reset-link <administrator email>` from a terminal with access to the database. It turns Password on, clears any lockout, and prints a setup or reset link. It works only for a current, unsuspended system administrator, and writes a system audit event. Other people get reset links from People & access.

No public sign-up is enabled. Without `BETTER_AUTH_URL` and `BETTER_AUTH_SECRET`, internal access stays closed and `/login` shows a setup notice. Password sign-in locks for 15 minutes after 5 wrong passwords in a row, and is throttled per client address. Behind a proxy, the client address comes from `X-Forwarded-For`; trusting that header is a deployment decision (DEP-01).

Local PGlite has one owning process per data directory. Stop the app before running database preparation, migrations, backups or another server against that directory. Compiled local production routes share one runtime client inside that process; changing its database target requires a restart. Builds use isolated in-memory clients. Use PostgreSQL for shared or multi-process hosting.

> **Stored times.** Every database time is `timestamp with time zone`, so it is one exact instant whatever the server or session time zone ([BUG-29](specs/BUG-29/spec.md)). Screens and prints show instants in Asia/Dhaka.
>
> Migration 0007 converts the times in an existing database by how each was written. Back up first, and migrate from a session in the zone that stamped the data: the migration refuses, and changes nothing, if old times would land in the future. A PGlite data folder keeps the time zone it was created with (in its `postgresql.conf`).

### PostgreSQL setup

Create `.env.local` from `.env.example` and provide a real connection string:

```env
DATABASE_URL=postgresql://USER:PASSWORD@HOST:5432/DATABASE
```

Then run:

```bash
npm run db:prepare
npm run dev
```

This prepares a development database on this computer. A PostgreSQL database on another computer, or opened with `NODE_ENV=production`, counts as **production PostgreSQL** ([DEP-01A](specs/DEP-01A/spec.md)): preparation never loads the development dataset into it and never migrates it. Use the confirmed commands in the [deployment runbook](operations/DEPLOYMENT.md). `DATABASE_URL` must hold its host and port in the address, not as parameters.

Do not commit database credentials.

### Database environment and target preview

The app and operator commands use Next's environment precedence from the project root: process values, `.env.<mode>.local`, `.env.local`, `.env.<mode>`, then `.env`. Test mode skips `.env.local`. Expansion (`$NAME`) and escaping (`\$`) follow Next. Explicit process values, including empty values used by disposable checks, take precedence. Files under `src/` are not loaded.

Standalone `db:prepare`, `db:migrate`, `db:load-source`, `db:move`, `db:reset`, `db:check-terms` and `auth:bootstrap` default to **development** when `NODE_ENV` is absent; set it explicitly to `production` for production files or `test` for test files. `npm run dev` preparation uses development and `npm start` preparation uses production; a contradictory explicit `NODE_ENV` is refused before opening a database. Next manages environment loading within its runtime.

Each operator command prints its command, environment, adapter and safe target before loading database code. PostgreSQL banners show only host, port and database. `npm run db:show-target` previews the selected target from any shell without opening it. Each command also accepts `--show-target` to preview without opening a database, migrating, seeding or changing accounts; bootstrap preview needs no email and prints no setup link. For example, `npm run db:migrate '--' --show-target`. A preview does not check connectivity or authorize reset. Reset still requires an exact `--confirm` and refuses the institutional directory, including aliases, parents and children. Safe, pinned inspection commands are in [BUG-24 verification](specs/BUG-24/verification.md#owner-inspection).

In PowerShell, **quote the separator (`'--'`) or use `npm.cmd` when forwarding flags**, for example `npm run db:migrate '--' --show-target` or `npm.cmd run db:migrate -- --show-target`. The installed `npm.ps1` wrapper consumes a bare `--` and drops the flag; on 19 December 2026 that turned a preview into a real migration ([INST-MIG-01 N-1](specs/INST-MIG-01/spec.md#notes)). Since BUG-AUTO-MIGRATE a dropped flag cannot migrate the institutional folder: `db:migrate` there needs `--confirm`, so it refuses instead. The linked pinned inspection block uses Node directly to avoid that wrapper.

### Vercel deployment path

The Next.js application can run on Vercel, but **the local PGlite file cannot be the production database**. Set up a persistent PostgreSQL service (for example a [Vercel Marketplace Postgres integration](https://vercel.com/docs/marketplace-storage)), then set `DATABASE_URL` in Vercel. The app intentionally refuses to start on Vercel without it. Use a pooled Postgres connection string and place the database near the Functions region.

**Do not upload a build made on a computer that holds `.data`;** let the host build from Git. The [deployment runbook](operations/DEPLOYMENT.md) has the full procedure: database accounts, setup, releases, going back and the open ownership questions. In short:

1. Set `DATABASE_URL`, `BETTER_AUTH_URL` (the final HTTPS origin), `BETTER_AUTH_SECRET`, `GOOGLE_CLIENT_ID`, and `GOOGLE_CLIENT_SECRET` as Vercel environment variables. The Google OAuth Web client must authorize `https://YOUR_DOMAIN/api/auth/callback/google` exactly. A separate fixed preview domain/client is easiest for preview login.
2. Check the settings with `npm run deploy:check`. From a trusted local terminal pointing at that hosted database, run `npm run db:migrate '--' --confirm "<target>"`, then either move the local data with [`npm run db:move`](operations/DEPLOYMENT.md#moving-the-data), which includes the accounts, or start without it and run `npm run auth:bootstrap` with the approved administrator email. Vercel's build does not run these database setup commands. Do not use `db:reset` on the hosted database.
3. Deploy the repository as a Next.js project, then verify that `/api/health` answers 200 `ready`, anonymous public routine pages, Google sign-in, staff permissions, and sign-out against the production domain.
4. Review the remaining institutional decisions and source-routine blockers before treating the public routine as official. No routine is automatically published by this deployment.

**Current state (26 December 2026):** staging is live at <https://cse-academic-ops-staging.vercel.app>. Production is built and tested on demonstration data, but it stays behind Vercel's own sign-in until the owner approves moving the real data and opening it. See [DEP-01C](specs/DEP-01C/spec.md).

## Commands

| Command | Purpose |
|---|---|
| `npm run dev` | Prepare and run the development server. Preparation refuses, and the server does not start, when the institutional `.data/pglite-summer-2026` has pending migrations |
| `npm run build` | Create an optimized production build, then fail if it lists private or unneeded project files. A build never opens a real database |
| `npm run deploy:check` | Check the production settings without opening a database or printing values |
| `npm start` | Prepare and run the production server (same refusal as `npm run dev`) |
| `npm run db:migrate` | Apply checked-in migrations. On the institutional `.data/pglite-summer-2026` it runs only as `npm run db:migrate '--' --confirm "<target>"`, after every writer is stopped and a verified cold backup is taken ([runbook](operations/DATABASE_RECOVERY.md#institutional-pglite-migration)); without the exact target it refuses and opens nothing. Production PostgreSQL also needs the exact target ([deployment runbook](operations/DEPLOYMENT.md)). Other targets need no confirmation. |
| `npm run db:load-source` | Load the Summer 2026 source routine into an empty PostgreSQL database, only as `npm run db:load-source '--' --confirm "<target>"`. Refuses if any records exist |
| `npm run db:move` | Move all data from a verified PGlite backup into a new, empty PostgreSQL database, only as `npm run db:move '--' --from "<backup folder>" --confirm "<target>"`; `--check` compares without writing ([runbook](operations/DEPLOYMENT.md#moving-the-data)) |
| `npm run db:show-target` | Print the selected database target (environment, adapter, path or host) without opening it; works unchanged in PowerShell |
| `npm run db:check-terms` | Read-only active-term diagnostic; exits 0 for zero/one, 2 for duplicates, 1 for failure. Add `-- --show-target` for a database-free preview. See [active-term recovery](operations/ACTIVE_TERM_RECOVERY.md); duplicate migration refuses without automatically choosing a term. |
| `npm run db:prepare` | Migrate and seed only when the database is empty. Refuses pending migrations on the institutional folder, like `npm run dev`. On production PostgreSQL it only checks: it refuses pending migrations and stops if there are no terms |
| `npm run auth:bootstrap` | Create the first administrator (explicit email required; `-- --password` prints a setup link; `-- --reset-link <email>` recovers a system administrator) |
| `npm run db:reset` | Replace a development database's academic data with the Summer-2026 seed, keeping portal users, passwords, roles and setup links. It prints its target and runs only with `npm run db:reset -- --confirm "<target>"`. It refuses the default `.data/pglite-summer-2026` directory (the institutional database): point `PGLITE_DATA_DIR` at a disposable copy. See the [recovery runbook](operations/DATABASE_RECOVERY.md). |
| `npm run typecheck` | Run TypeScript validation |
| `npm run lint` | Run ESLint |
| `npm run test:domain` | Verify academic rules, routine projection, source data, role policy, and the action result contract |
| `npm run test:routine` | Run focused routine projection and CSV regression checks |
| `npm run test:ui` | Run the Playwright routine view/export/print browser tests (Microsoft Edge on Windows), once with nothing published and once with a published routine. It rebuilds its own disposable databases in `.tmp/ux-review/ui-test` and starts its own server on `http://localhost:3200`; it never opens the configured or the `ux:review` database. It refuses to run while `DATABASE_URL` is set or another dev server of this checkout is running, so stop `npm run dev` or `npm run ux:review` first. `npx playwright test` on its own stops with a pointer to this command. |
| `npm run test:safety` | SAFE-01 checks on synthetic data under `.tmp/safe-01` only: target isolation, PGlite backup/restore, two-term history, and audit atomicity. It never opens the institutional database. Add a task prefix to run one group, e.g. `npm run test:safety -- T-03`. The PostgreSQL groups (T-06 and the BUG-29, AUTH-02 and BUG-48 PostgreSQL groups) run only when `SAFE01_PG_BIN` points at a PostgreSQL bin directory; otherwise they report PENDING. The full suite takes more than ten minutes, so run it in the background or one group at a time rather than under a short `timeout`. Disposable clusters are stopped even when a run is killed (see the [recovery runbook](operations/DATABASE_RECOVERY.md)). |
| `npm run ux:review` | UX-01 review server on `http://localhost:3100` against a disposable PGlite database in `.tmp/ux-review`. It is seeded from the source fixture, or copied with `-- --from-copy <dir>` after stopping that directory's server. A synthetic signed-in reviewer is added, so internal screens can be reviewed without Google OAuth, plus a second account with the teacher role linked to the teacher with the most classes, for My routine. It refuses `DATABASE_URL` and `.data`, and pins database and auth variables so `.env` files cannot redirect it. `-- --role <role>` changes the reviewer role; `-- --print-cookie` prints a browser sign-in snippet. `-- --fresh --publishable` rebuilds the copy, moves the classes behind the 13 Summer 2026 room blockers to free rooms at the same times (review data only), publishes it, and leaves one draft change for the linked teacher, so published views can be reviewed. `-- --long-teacher-list` (review data only) resolves the four placeholder codes and adds synthetic teachers up to 72 listed, so the official package's contacts appendix continues over sheets (BUG-54); combine it with `--fresh` and, for the public package, `--publishable`. |
| `npm run test:ux` | UX baseline checks against a running `npm run ux:review` server: no page-wide overflow at 360/390/768 px, WCAG 2 A/AA axe checks at desktop and phone widths, skip link, navigation drawer keyboard flow, and no native `confirm()`. Feature specs add flows for the builder, Days & periods, the official package and teacher routines (print fit and page counts). It never starts a server itself. |

## Project structure

```text
cse-academic-operations-hub/
├── drizzle/                       # SQL migrations and migration metadata
├── docs/
│   ├── architecture/              # Overview and architecture decision records
│   ├── plans/                     # Workflow setup plan and delivery evidence
│   ├── specs/                     # Selected issue specifications and task plans
│   ├── source/                    # Summer 2026 routine transcription
│   ├── screenshots/               # README product screenshots
│   ├── templates/                 # Issue planning and extra-load print references
│   ├── WORKFLOW.md                # Shared development lifecycle and Git practices
│   ├── PROJECT_BRIEF.md           # Current-state agent/operator handoff
│   ├── USER_GUIDE.md              # Main workflows, clash rules and pages
│   ├── DEVELOPMENT.md             # Setup, database targets, commands and layout
│   ├── media/                     # README header, video and preview; YouTube text and thumbnail
│   ├── ROADMAP.md                 # Issue order and dependencies
│   ├── decisions/                # Institutional approvals and unresolved gates
│   └── PRODUCT_REQUIREMENTS.md    # Product behavior and feature rationale
├── scripts/
│   ├── verify-domain.ts           # Academic-operations domain smoke checks
│   └── verify-routine-projection.ts # Routine projection/export regression checks
├── tests/                         # Playwright browser acceptance tests
├── src/
│   ├── app/
│   │   ├── (portal)/              # Authenticated staff pages, including Access
│   │   ├── api/auth/              # Sign-in/session routes (Better Auth)
│   │   ├── login/                 # Email/password and Google sign-in
│   │   ├── api/health/            # Database health endpoint
│   │   └── public/routine/        # Published routine viewer
│   ├── components/                # Interactive UI modules
│   ├── db/
│   │   ├── index.ts               # PostgreSQL/PGlite connection selection
│   │   ├── schema.ts              # Relational domain schema
│   │   ├── prepare.ts             # Migrate and seed-if-empty startup
│   │   └── seed.ts                # Summer 2026 source-routine development import
│   └── lib/
│       ├── academic-actions.ts     # Attendance, policy, and extra-load mutations
│       ├── auth/                  # Session provider, roles, resource checks, admin actions
│       ├── academic-operations.ts  # Attendance/extra-load read adapters
│       ├── actions.ts              # Routine, OD, and publication mutations
│       ├── attendance.ts           # CSV parsing and attendance calculations
│       ├── auto-schedule.ts        # Pure deterministic scheduling engine
│       ├── conflicts.ts            # Pure exact-time validation engine
│       ├── data.ts                 # Main portal read model
│       ├── public-routine.ts       # Snapshot-only public read model and contact redaction
│       ├── extra-load.ts           # Eligibility and payment calculations
│       ├── routine-projection.ts   # Shared Day/Week screen, print, and export projection
│       ├── routine-csv.ts          # Deterministic CSV serialization
│       ├── routine-sources.ts      # Draft/published source adapters
│       ├── schedule-automation.ts  # Scheduler database adapter
│       ├── serialize.ts            # Meeting views and immutable snapshots
│       └── workload.ts             # Workload calculations
├── AGENTS.md                       # Agent entry point and Next.js rule
├── CONTEXT.md                      # Domain glossary
└── README.md
```

## Current development baseline

A fresh `db:prepare` imports the Summer 2026 source routine: 42 teacher records,
78 courses, and 183 meetings. Validation currently reports 13 blockers; no
routine is published automatically. The public page therefore shows “No
published routine” until those blockers are resolved and an approver publishes
a version. The imported routine reflects source material, while inferred or
incomplete details still require institutional verification. Treat the seed as
development data, not as an approved official schedule.

## What is still open

- **Production launch ([#19](https://github.com/ForhanShahriarFahim/cse-academic-operations-hub/issues/19)):** moving the real data and opening the site each need the owner's separate go-ahead ([DEP-01C](specs/DEP-01C/spec.md)). No second holder of the backup keys is named yet.
- **Institutional decisions ([#14](https://github.com/ForhanShahriarFahim/cse-academic-operations-hub/issues/14)):** the original v2.0 specification is missing, so the pending decisions shown in Settings must be reconciled with the institution, not inferred ([register](decisions/INSTITUTIONAL_DECISIONS.md)).
- **Summer 2026 source data:** its 13 blockers are historical. The term is over and its routine will not be published ([RUT-03](specs/RUT-03/spec.md)). Treat the seed as development data only.
