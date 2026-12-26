# Architecture overview

How the portal is built and why its records can be trusted. For setup and commands, see the [development guide](../DEVELOPMENT.md). For the reasons behind the domain split, see [ADR-001](ADR-001-academic-operations-boundaries.md).

## The system

One Next.js application serves the public pages and the staff portal. It talks to one PostgreSQL database. There is no separate API server, message queue or file storage: uploaded files are kept in the database.

```mermaid
flowchart LR
  Students["Students and visitors"] -->|"published routine only"| App
  Staff["Teachers, coordinators,<br/>approvers, administrators"] -->|"sign in"| App
  Google["Google sign-in<br/>(optional)"] <--> App
  App["Next.js app<br/>on Vercel"] <--> DB[("PostgreSQL<br/>on Neon")]
```

On a developer's computer, the same code uses PGlite, a PostgreSQL that runs inside the app's own process. It keeps its files in `.data/`, and only one process may open that folder at a time. [`src/db/index.ts`](../../src/db/index.ts) chooses between the two: with `DATABASE_URL` set it is PostgreSQL, without it PGlite.

## Inside the app

| Layer | Where | Job |
|---|---|---|
| Pages | [`src/app`](../../src/app) | Server-rendered routes. `(portal)/` needs a signed-in staff account; `public/`, `about`, `privacy` and `terms-of-use` do not |
| Interface | [`src/components`](../../src/components) | Forms, grids and dialogs, grouped by feature |
| Server actions | `src/lib/actions.ts`, `*-actions.ts`, `student-directory.ts` | The way staff screens change academic records: check the person, check the input, save |
| Reading and saving | `src/lib/*-data.ts`, `*-store.ts` | Database queries for one area |
| Rules | Other files in [`src/lib`](../../src/lib) | Clashes, attendance marks, workload, claims, leave, certificates |
| Database | [`src/db`](../../src/db), [`drizzle`](../../drizzle) | Tables, connection, migrations and data-move commands |

Many of the rule files are plain functions that never open the database, such as [`conflicts.ts`](../../src/lib/conflicts.ts) and [`workload.ts`](../../src/lib/workload.ts). That lets the domain checks run without a server or a database. It also lets the routine builder use the same clash rules in the browser that the server uses when saving.

## What happens when someone saves

```mermaid
sequenceDiagram
  actor Person as Coordinator
  participant Browser as Routine builder
  participant Action as Server action
  participant DB as Database
  Person->>Browser: Move a class
  Browser->>Browser: Check for clashes
  Browser-->>Person: Show the clash and keep Save off
  Person->>Browser: Choose a free room and save
  Browser->>Action: Send the change
  Action->>Action: Check the account and its permission
  Action->>DB: Read the current routine
  Action->>Action: Check for clashes again
  Action->>DB: Save the change and its audit record together
  Action-->>Browser: Saved, or the reason it was refused
```

- **The browser's check is a convenience.** The server repeats it with current data, because someone else may have saved in between.
- **Permission is checked on every action,** not only when a page is shown. Roles and what each may do are listed in [`policy.ts`](../../src/lib/auth/policy.ts).
- **A change to an academic record and its audit record are one transaction.** If the audit record cannot be written, the change is not saved ([`audit.ts`](../../src/lib/auth/audit.ts)). Personal tasks are private and are not audited.
- **Results are values, not exceptions.** An action answers with success, or with the kind of refusal: invalid input, clash, no permission, or out of date ([`action-result.ts`](../../src/lib/action-result.ts)). A student import can also answer that only some rows were saved.

## How a routine becomes public

```mermaid
flowchart LR
  Draft["Working draft"] -->|"no blocking clashes"| Request["Submitted request"]
  Request -->|"approved by<br/>a different person"| Approved["Approved request"]
  Approved -->|"publish"| Version["Published version<br/>(a complete copy)"]
  Version --> Public["Public routine,<br/>print and CSV"]
  Request -.->|"draft changed"| Draft
  Approved -.->|"draft changed"| Draft
```

- Submitting records a fingerprint of the draft. If the draft changes afterwards, the request closes and the routine must be submitted again, so nobody approves one thing and publishes another.
- Publishing stores a complete copy of the routine in `schedule_versions`. Correcting a routine means publishing the next version; the earlier one stays in the archive.
- The public pages read the routine only from that copy ([`public-routine.ts`](../../src/lib/public-routine.ts)). They have no path to the draft. Phone numbers and emails of teachers, class representatives and query contacts appear only on the official package, and only when they were approved with that version.

## Terms and history

Offerings, class groups, class times, attendance and extra classes belong to one term, Spring or Summer. Teachers, rooms, courses and students are shared between terms. Starting a new term adds records and leaves those of earlier terms as they were. Policies have versions, each with a start date. An extra class is paid at the rate in force on its date, and a completed term keeps the rules it ended with. In the running term, a new version can change that term's attendance marks; the approver sees the effect before approving.

## Accounts

[Better Auth](https://www.better-auth.com) handles sessions, passwords and Google sign-in ([`provider.ts`](../../src/lib/auth/provider.ts)). There is no public sign-up: an administrator creates each account and gives it one or more of seven roles, with optional start and end dates. Suspending an account ends its open sessions at the next request.

## Hosting

Vercel builds staging from `main` and production from the `production` branch. Each has its own Neon database. A build never opens a real database and never runs a migration; an operator runs migrations by hand and has to type the exact target. The app's own database account can read and change rows but cannot alter tables. `/api/health` answers 200 only when the database replies and its migrations match the code.

See the [deployment](../operations/DEPLOYMENT.md) and [recovery](../operations/DATABASE_RECOVERY.md) runbooks.
