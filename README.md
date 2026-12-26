<div align="center">

<img src="docs/media/header.svg" alt="Animation: a class lands on a taken slot in the timetable, turns red, then moves to a free slot and turns green" width="100%">

# Pundra Academic Operations Portal

**The class routine, attendance, teaching load and leave of one university department, in one portal.**

[![Next.js 16](https://img.shields.io/badge/Next.js-16-101d16?logo=nextdotjs&logoColor=white)](https://nextjs.org)
[![React 19](https://img.shields.io/badge/React-19-134228?logo=react&logoColor=white)](https://react.dev)
[![TypeScript 5.9](https://img.shields.io/badge/TypeScript-5.9-134228?logo=typescript&logoColor=white)](https://www.typescriptlang.org)
[![PostgreSQL](https://img.shields.io/badge/PostgreSQL-Drizzle_ORM-134228?logo=postgresql&logoColor=white)](https://orm.drizzle.team)
[![Tailwind CSS 4](https://img.shields.io/badge/Tailwind_CSS-4-134228?logo=tailwindcss&logoColor=white)](https://tailwindcss.com)

[Live staging site](https://cse-academic-ops-staging.vercel.app) · [User guide](docs/USER_GUIDE.md) · [Development guide](docs/DEVELOPMENT.md) · [Architecture](docs/architecture/OVERVIEW.md) · [Report a problem](https://github.com/ForhanShahriarFahim/cse-academic-operations-hub/issues)

</div>

[![Short preview of the portal: a class is moved, the clash is caught, and the approved routine is published. Click to watch the full video on YouTube.](docs/media/preview.gif)](https://youtu.be/Y6Wc3Ybfma8)

<div align="center">

**[▶ Watch the full video on YouTube (1 min 27 s, with music)](https://youtu.be/Y6Wc3Ybfma8)** · [video file](docs/media/demo.mp4)

</div>

The people in the video and screenshots are invented. The music was composed for the video.

## Contents

- [About](#about)
- [Features](#features)
- [Screenshots](#screenshots)
- [Tech stack](#tech-stack)
- [Architecture](#architecture)
- [Getting started](#getting-started)
- [Configuration](#configuration)
- [Commands](#commands)
- [Project structure](#project-structure)
- [Testing](#testing)
- [Deployment](#deployment)
- [Project status](#project-status)
- [Documentation](#documentation)
- [Contributing](#contributing)
- [License](#license)
- [Contact](#contact)

## About

Moving one class can affect a teacher, a room, several merged batches, another department's booking and the routine students already have. Spreadsheets do not show that until someone finds the clash.

This portal keeps those links in one database. A coordinator plans the week on a grid and sees a clash before saving. A second person approves the result, and students see only the approved version. Attendance, teaching load, extra-class payment, leave and certificates use the same records.

It was built for the Department of Computer Science & Engineering at Pundra University of Science & Technology. **It is an independent project, not an official website of the university.**

## Features

**Routine**

- Day and week grids for HSC and Diploma batches, with exact class times, merged batches and per-term periods.
- Clash checks for teachers, rooms, students, breaks, room type, capacity and bookings by other departments.
- Suggested places for classes without a time, bulk moves, copying from an earlier term, and undo.
- Dated changes: cancel a class, add a make-up, or assign a substitute.

**Publishing**

- One person submits and a different person approves. Published versions never change.
- A public routine page for desktop and phone, with print, PDF and CSV output.

**Teaching**

- My day and My routine for each teacher, with tasks and assigned duties.
- Roll-call, CSV or Excel rosters, attendance marks, ledgers and exports.
- Workload against each teacher's limit, and extra-class claims from record to payment.
- Leave applications, balances, a month calendar, and who is away.

**Administration**

- Records for teachers, rooms, courses, batches, students and the academic calendar, with change history.
- Term rollover from Spring to Summer and back, without changing past terms.
- Certificate templates, single and bulk issue, and a register.
- Seven roles, email and password or Google sign-in, one-time setup links, lockout and session control.

## Screenshots

| Routine builder: a clash is caught before saving | Approval by a second person |
|---|---|
| ![Routine builder with a red message naming a double-booked room and a student clash](docs/screenshots/routine-builder.png) | ![A routine draft waiting for approval, with its one changed class listed](docs/screenshots/publication-review.png) |

| Public routine | Roll-call |
|---|---|
| ![Published weekly routine as students see it](docs/screenshots/weekly-routine.png) | ![Roll-call with one student absent and one late](docs/screenshots/attendance.png) |

<details>
<summary>More screens: phone, dashboard, validation, workload, extra classes and leave</summary>

![Public routine, My day and My routine on a phone](docs/screenshots/phone.png)

| Dashboard | Validation |
|---|---|
| ![Dashboard with the state of the published routine](docs/screenshots/dashboard.png) | ![Validation page listing blocking conflicts and warnings](docs/screenshots/validation.png) |

| Teacher workload | Extra class load |
|---|---|
| ![Workload of each teacher against the limit](docs/screenshots/workload.png) | ![Extra classes recorded for a claim](docs/screenshots/extra-load.png) |

![Leave calendar for one month](docs/screenshots/leave-calendar.png)

</details>

## Tech stack

| Area | Technology |
|---|---|
| Application | [Next.js 16](https://nextjs.org) App Router, [React 19](https://react.dev), TypeScript |
| Styling | [Tailwind CSS 4](https://tailwindcss.com), [Lucide](https://lucide.dev) icons |
| Database | [PostgreSQL](https://www.postgresql.org) in production, [PGlite](https://pglite.dev) for local development, [Drizzle ORM](https://orm.drizzle.team) |
| Sign-in | [Better Auth](https://www.better-auth.com) with email and password, and optional Google |
| Tests | TypeScript check scripts, [Playwright](https://playwright.dev), [axe-core](https://github.com/dequelabs/axe-core) |
| Hosting | [Vercel](https://vercel.com) and [Neon](https://neon.com) |

## Architecture

One Next.js application serves the public pages and the staff portal, with one PostgreSQL database behind it.

```mermaid
flowchart TB
  Visitors["Students and visitors"] --> Public["Public pages"]
  Staff["Signed-in staff"] --> Portal["Staff pages"]
  Portal --> Actions["Server actions<br/>permission and input checks"]
  Actions --> Rules["Domain rules<br/>clashes, attendance, workload, leave"]
  Actions -->|"change and audit record,<br/>saved together"| DB[("PostgreSQL")]
  Portal -->|"read"| DB
  DB -->|"published copy only"| Public
```

- **Checked twice.** The routine builder shows a clash in the browser, and the server checks again before saving.
- **Drafts stay private.** Publishing stores a complete copy of the routine, and the public pages read the routine only from that copy.
- **Changes are traceable.** Staff changes to academic records are saved in one transaction with an audit record of who made them and when.
- **Rules are separate from storage.** Many are plain functions, so they are tested without a database.

The [architecture overview](docs/architecture/OVERVIEW.md) follows one saved change and one publication from start to finish.

## Getting started

### Requirements

- [Node.js](https://nodejs.org) 22 and npm
- PostgreSQL only for a shared or hosted site. Local development needs no database server.

### Install and run

```bash
git clone https://github.com/ForhanShahriarFahim/cse-academic-operations-hub.git
cd cse-academic-operations-hub
npm install
npm run dev
```

Open <http://localhost:3000>. The first start creates a local database in `.data/` and loads the Summer 2026 source routine as development data. The public page says "No published routine" until a version is approved.

### Create the first administrator

1. Copy `.env.example` to `.env.local`.
2. In `.env.local`, set `BETTER_AUTH_URL`, `BETTER_AUTH_SECRET` and `PORTAL_BOOTSTRAP_ADMIN_EMAIL`.
3. Stop the development server. The local database allows one process at a time.
4. Run the command below. It prints a one-time link for choosing a password.

```bash
npm run auth:bootstrap -- --password
```

5. Run `npm run dev` again, open the link within 72 hours and choose a password.

In PowerShell, use `npm.cmd` instead of `npm` when a command has `--` in it; otherwise the flags are dropped.

### Look around without an account

This starts a disposable copy with a test reviewer. Stop `npm run dev` first.

```bash
npm run ux:review -- --print-cookie
```

Open <http://localhost:3100>, then paste the printed `document.cookie` line into the browser console and reload the page.

## Configuration

| Variable | Needed for | Value |
|---|---|---|
| `DATABASE_URL` | PostgreSQL | Connection string. Leave it out to use the local database |
| `BETTER_AUTH_URL` | Any sign-in | The exact address of the site, such as `http://localhost:3000` |
| `BETTER_AUTH_SECRET` | Any sign-in | At least 32 random characters |
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` | Google sign-in | From a Google OAuth web client |
| `PORTAL_BOOTSTRAP_ADMIN_EMAIL`, `PORTAL_BOOTSTRAP_ADMIN_NAME` | First administrator | Read only by `auth:bootstrap` |

Never commit `.env.local`, credentials or student data. The [development guide](docs/DEVELOPMENT.md#enable-sign-in) explains sign-in, recovery and how environment files are chosen.

## Commands

| Command | Purpose |
|---|---|
| `npm run dev` | Prepare the local database and start the development server |
| `npm run build` | Build for production and check that no private files are included |
| `npm start` | Start the production build |
| `npm run audit:checks` | Type check, lint and all domain checks together |
| `npm run test:safety` | Database, permission and recovery checks on disposable data |
| `npm run test:ui` | Browser tests of the routine views, exports and print |
| `npm run ux:review` | Start a disposable review copy on port 3100 with test accounts |
| `npm run db:show-target` | Show which database would be used, without opening it |

[All commands and their safeguards](docs/DEVELOPMENT.md#commands)

## Project structure

```text
├── src/
│   ├── app/            # Pages and routes: (portal) for staff, public/ for students
│   ├── components/     # Interface modules, grouped by feature
│   ├── db/             # Schema, connection, migration and data-move commands
│   └── lib/            # Domain rules: clashes, attendance, workload, access, exports
├── drizzle/            # SQL migrations
├── scripts/            # Domain checks, safety checks and operator tools
├── tests/              # Playwright browser tests
└── docs/               # Guides, runbooks, decisions and issue specifications
```

## Testing

```bash
npm run audit:checks
npm run test:safety
npm run test:ui
```

These commands use disposable data. The browser tests use Microsoft Edge on Windows; elsewhere, run `npx playwright install chromium` first. The PostgreSQL safety groups also need `SAFE01_PG_BIN` set to a PostgreSQL 17 `bin` folder; without it they report `PENDING`. The full safety suite takes more than ten minutes, so the [guide](docs/DEVELOPMENT.md#commands) shows how to run one group.

## Deployment

The portal runs on Vercel with a hosted PostgreSQL database. The local database cannot be used there. Migrations never run during a build: they are started by hand and need the exact target to be confirmed.

Follow the [deployment runbook](docs/operations/DEPLOYMENT.md) for settings, database accounts, releases, backups and going back a version. The [recovery runbook](docs/operations/DATABASE_RECOVERY.md) covers restoring data.

## Project status

The planned features are built. Staging is live. Production is ready on demonstration data and is not open to the public yet.

| Open item | Waiting for |
|---|---|
| [Production launch](https://github.com/ForhanShahriarFahim/cse-academic-operations-hub/issues/19) | The owner's go-ahead to move the real data and open the site |
| [Institutional decisions](https://github.com/ForhanShahriarFahim/cse-academic-operations-hub/issues/14) | Answers from the department |

The [project roadmap](https://github.com/ForhanShahriarFahim/cse-academic-operations-hub/issues/16) lists everything delivered so far.

## Documentation

| Document | Contents |
|---|---|
| [User guide](docs/USER_GUIDE.md) | Main workflows, clash rules and pages |
| [Development guide](docs/DEVELOPMENT.md) | Setup, databases, commands and code layout |
| [Deployment](docs/operations/DEPLOYMENT.md) and [recovery](docs/operations/DATABASE_RECOVERY.md) runbooks | Hosting, releases, backups and restore |
| [Product requirements](docs/PRODUCT_REQUIREMENTS.md) | Expected behaviour and the reasons for it |
| [Architecture overview](docs/architecture/OVERVIEW.md) | Layers, saving, publishing, accounts and hosting |
| [Architecture decision](docs/architecture/ADR-001-academic-operations-boundaries.md) | Why the domain is divided this way |
| [Glossary](CONTEXT.md) | Terms used in the code and documents |
| [Project brief](docs/PROJECT_BRIEF.md) | Current work and handoff, for maintainers |

## Contributing

1. Open an issue that describes the problem or idea before writing code.
2. Read the [development workflow](docs/WORKFLOW.md). Work on one issue per branch.
3. Run `npm run audit:checks` and the safety checks for the area you changed.
4. Open a pull request that links the issue and lists what you checked.

Do not put real names, phone numbers, student records or secrets in issues, tests or screenshots. Report a security problem privately by email, not in a public issue.

## License

No open-source license has been chosen yet, so all rights are reserved. Please ask before reusing the code.

## Contact

Created and maintained by **Forhan Shahriar Fahim** · [dfahim432@gmail.com](mailto:dfahim432@gmail.com) · [@ForhanShahriarFahim](https://github.com/ForhanShahriarFahim)
