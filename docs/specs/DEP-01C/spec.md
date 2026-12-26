# DEP-01C — Production: the real portal on the internet

Combined specification, sole checklist, verification record and handoff.

Issue: [#19 DEP-01](https://github.com/ForhanShahriarFahim/cse-academic-operations-hub/issues/19). Last part, after [DEP-01A](../DEP-01A/spec.md), [DEP-01B1](../DEP-01B1/spec.md), [DEP-01B2](../DEP-01B2/spec.md), [DEP-01B3](../DEP-01B3/spec.md) and [AUTH-01B](../AUTH-01B/spec.md).
Status: **D-1 to D-9 settled; stage A complete. Stage B needs the owner's separate go-ahead.**
Updated: 26 December 2026 (Asia/Dhaka)
Branch / base: `codex/dep-01c` from local `main` (`fcb8f5f`); one checkout/writer, no additional worktrees.

## Authorization

On 26 December 2026 the owner said "Go for the next task." The [brief](../../PROJECT_BRIEF.md#current-work) names `DEP-01C` as next. That covers **T-01** only: read-only inspection and this document. It does not permit creating accounts, projects or databases, spending money, opening or moving the real data, a push, or a deployment.

The same day, asked "Do you approve D-3 to D-9 as written so I can start stage A, and what are your answers to D-1 and D-2?", the owner replied **"Approve D-3 to D-9"**. That approves D-3 to D-9 as recommended and permits stage A (T-03 to T-05), including the permanent deletion of `staging_restore_drill` (D-9). D-1 and D-2 were not answered. It does not permit moving real data (stage B), opening the site (stage C), a merge or a push.

Asked again on 26 December 2026 whether the department allows this data to be stored with outside companies in Singapore (D-1), the owner replied **"Yes, it's allowed"**. This confirms D-1 only; moving the data still needs its own go-ahead.

Asked "Shall I record you for all seven duties, and who should hold the second copy of the backup keys?" (D-2), the owner replied **"Yes, all seven"**. The owner therefore holds all seven duties. No second holder of the backup keys was named.

Asked whether the owner accepts the search-engine change (T-03) and whether `codex/dep-01c` may be merged into local `main` and `main` pushed to GitHub so that staging gets it, the owner replied **"Accept, merge and push"** (26 December 2026). This accepts T-03 only. `DEP-01C` stays open, and stages B and C still need their own permission.

Asked "May I push a new `production` branch to GitHub from the current `main` and set Vercel to follow it?", the owner replied **"Push the branch"** (26 December 2026). This covers that one push and the Vercel setting, not a later release.

**D-3 changed, 26 December 2026:** the owner wrote "I want to use free neon I can't spent any money". Production therefore stays on the free Neon plan, the alternative listed in D-3; F-7 and F-14 apply. No paid plan, card or spending limit is to be set up.

**Demonstration data first, 26 December 2026:** asked to allow stage B with the real data, the owner replied "Right now put data from previous semester and if any data needed put your own made synthetic data for now. And finish all the step to make the project ready." This permits the production build, its checks and the drills on demonstration data. It does **not** permit moving the real data, and it is not the word "open it": the site stays behind Vercel's sign-in.

**Demonstration setup accepted, 26 December 2026:** asked "Do you accept this demonstration setup, and may I merge `codex/dep-01c` into local `main`?", the owner replied **"yes"**. This does not cover a push, moving the real data, opening the site or deleting `.tmp/db-move/copy-nk9Ik4`. `DEP-01C` and #19 stay open.

## Problem

`Spring 2027 v1` is published, but only on one computer, and the portal there is stopped. Students and teachers cannot open it. Staging works on the internet but holds only the Summer 2026 source routine. Production needs its own database, address and Google client, the real data moved once, and named people who look after it.

## Inspected facts (26 December 2026)

From the code, earlier records, read-only account queries and the providers' public pages. No database was opened. Provider terms and prices can change; check them again before paying.

| ID | Finding | Evidence |
|---|---|---|
| **F-1** | **The tools are ready.** Moving, rehearsing, checking settings, checking a database and a site, and an encrypted backup with a tested restore all exist. They ran on staging or, for the move, on a copy of the real data on this computer. **`db:move` has never run against a hosted database.** | [Runbook](../../operations/DEPLOYMENT.md); DEP-01B2; DEP-01B3 |
| **F-2** | **The last rehearsal is out of date.** On 23 December there was one term and one account. Since then `Spring 2027`, a published version, contacts and accounts were added. | TERM-01, ACC-01, PUB-01 |
| **F-3** | **The real data is at rest.** 1,447 files, 63,570,015 bytes, last written 25 December 22:12: the same totals as the backup `pglite-summer-2026-post-PUB-01-20261225-2213`. No portal process is running. The app and the data are both at migration `0037`. | File names, sizes and times; process list |
| **F-4** | **Moving the data also publishes the contacts.** `v1` is already published with contacts on. From the moment the site is open, anyone can read 50 mobile numbers and 34 email addresses on the official routine page. 13 of the numbers belong to student class representatives. Until now only this computer could show them. | PUB-01, T-04; `src/app/public/routine/official` |
| **F-5** | **Search engines may list that page.** The app has no rule against it. | No `robots` rule in `src/app` or `next.config.ts` |
| **F-6** | **Pushing `main` deploys at once.** Staging follows `main`. If production did too, every push would reach real users before anyone checked it, and a release with a migration would break the live site until the migration ran. | Vercel project; Vercel Git documentation |
| **F-7** | **The free Neon plan can stop the site.** It allows 100 compute hours and 5 GB of traffic a month, then suspends the database until the next month. It can go back 6 hours only. The paid Launch plan has no monthly minimum, costs $0.106 per compute hour and $0.35 per GB, can go back up to 7 days, and allows a spending limit. | [Neon plans](https://neon.com/docs/introduction/plans) |
| **F-8** | **Frequent uptime checks would use up the free plan.** `/api/health` reads the database, which sleeps after 5 idle minutes. A check every 5 minutes keeps it awake all month: 0.25 × 720 = 180 compute hours. An hourly check needs about 16. | `src/db/readiness.ts`; Neon plans |
| **F-9** | **The free Vercel plan is allowed only for "personal or non-commercial use"**, can be ended without notice, and keeps logs for **1 hour**. Its terms also let Vercel use content for AI training unless this is turned off in the team settings. Pro costs $20 a month per developer and keeps logs for 1 day. | [Terms, section 4](https://vercel.com/legal/terms), [Hobby plan](https://vercel.com/docs/plans/hobby), [runtime logs](https://vercel.com/docs/logs/runtime) |
| **F-10** | **Google sign-in for everyone needs "In production" status.** In Testing, only up to 100 listed people can sign in. The portal asks only for name, picture and email, so the sensitive-scope review does not apply. Showing the portal's name and logo needs a website on a domain the owner has verified, which a `vercel.app` address cannot give. | [App audience](https://support.google.com/cloud/answer/15549945), [verification requirements](https://support.google.com/cloud/answer/13464321) |
| **F-11** | **Accounts move too.** One is a placeholder `Department approver` that belongs to nobody and is still active with a password. The second approver is also the owner. | PUB-01, T-04 |
| **F-12** | **No owner is named for any of the seven duties**, which the runbook requires before production. There is no domain in the Vercel account. | [D-07](../../decisions/INSTITUTIONAL_DECISIONS.md); Vercel |

## Decisions for the owner

| ID | Recommended rule | Alternative |
|---|---|---|
| **D-1** | **You confirm that the department allows this.** The names, phone numbers and emails of teachers and class representatives would be stored in Singapore by two outside companies (Vercel and Neon). I cannot establish this for you. | Stop here and ask the department first; stage A below can still go ahead, because it uses no real data |
| **D-2** | **You name a person for each of the seven duties** (hosting and domain, database, backups, backup keys, restore drills, Google credentials, going back a version). You may hold all seven at first. I recommend a second person for the backup keys, so that one lost computer or account does not lose everything. | Name a different person for each |
| **D-3** | **Neon Launch with a spending limit; Vercel Hobby to start, with AI training turned off.** The database holds what cannot be replaced, so it gets the paid plan. At the light use expected this should be a few dollars a month, but that is an estimate. Move to Vercel Pro if the terms are a concern or 1 hour of logs is not enough. You enter all payment details. | Both free: no cost, but F-7 applies. Both paid: about $20 a month more |
| **D-4** | **Start at a free address, `https://cse-academic-ops.vercel.app` or the nearest free name.** A university address can replace it later by changing the address setting and the Google client; everyone then signs in again. #19 stays open until the final address is settled. | Ask the university for an address first and wait for it; better if it takes only days, because the address is then right from the first announcement |
| **D-5** | **Production follows its own Git branch, `production`.** Pushing `main` updates staging only. A release moves `production` to a version already checked on staging, and only on your word. | Production follows `main` (F-6) |
| **D-6** | **Keep the approved contacts, but ask search engines not to list the official routine page.** This is one small code change (a `noindex` header on `/public/routine/official`) with the usual checks and review. It is a request that search engines honour, not protection: anyone with the link still sees the numbers. | Publish a `v2` without contacts before the move, so that no phone number goes online; or leave everything as it is |
| **D-7** | **The whole site stays behind Vercel's own sign-in until you say "open it".** The checks then run on real data before anyone else can see it. If the plan does not offer this for the main address, I stop and tell you before any data is moved. | Open at once, relying on nobody knowing the address |
| **D-8** | **After the move the hosted portal is the only one in use.** The local folder stays as it is, stopped, as the way back until you accept. The placeholder approver account is suspended on production before opening. Backups: before every release and once a week, encrypted, each one restored and compared, with the key kept elsewhere. An uptime check runs once an hour and emails you. | Another backup rhythm or check |
| **D-9** | **Delete the staging drill database `staging_restore_drill`,** left over from DEP-01B3. It holds only a copy of the public Summer 2026 source data. It cannot be undone. The unused Neon project in Ohio is left alone. | Keep it |

**Out of scope:** new features; schema changes; student or attendance entry; a routine `v2` (unless chosen in D-6); sending mail from the portal; a second real approver, which is still needed before `v2`.

## How it works: three stages, three permissions

Approving this document permits **stage A only**.

**Stage A — prepare. No real data leaves this computer.**
1. Make the D-6 change, check it, have it reviewed, and ask for acceptance.
2. Create the Neon project `cse-academic-ops-production` (PostgreSQL 17, Singapore) with an empty database, apply the migrations, and create the app account with the runbook's statements. Check PostgreSQL's log settings; if Neon does not allow the runbook's values, record what its log can show.
3. Create the Vercel project `cse-academic-ops` (`sin1`, Node.js 22), production branch `production`, no builds for other branches, sign-in required for all addresses (D-7). The app is **not** connected to the database yet: even a refused sign-in writes a row, and the move accepts only an empty database.
4. The owner creates a separate Google project and client for the final address and enters the values on Vercel as Sensitive. `deploy:check` runs while the secret is still on screen.

**Stage B — move. Needs the owner's separate go-ahead on the day.**
1. Confirm that the portal is stopped. Take a fresh cold backup and rehearse the move on a copy of it on this computer.
2. Run `db:move` to production, then `--check`, before the app is connected.
3. Push the accepted version to `production` so that Vercel builds it. Check the site behind Vercel's sign-in: health, public pages, both ways of signing in, one audited edit, sign-out, a refused account, print and CSV, and logs.
4. Suspend the placeholder account. Take the first encrypted backup of production, restore it into a new empty database, compare, start the app on it, then remove that database.
5. Roll back to an earlier build and return.

**Stage C — open. Needs the owner's word "open it".**
1. Turn off Vercel's sign-in for the main address. Check the public pages from outside and start the hourly check.
2. The owner announces the address.

## Acceptance criteria

| ID | Criterion | Evidence |
|---|---|---|
| AC-01 | D-1 is confirmed and each of the seven duties has a name in the [runbook](../../operations/DEPLOYMENT.md#before-anything-else). | Recorded reply; runbook |
| AC-02 | `/public/routine/official` answers with `X-Robots-Tag: noindex`; the public routine does not. Required checks pass and a `code-auditor` review is recorded. | HTTP check; [audit log](../../reviews/AUDIT_LOG.md) |
| AC-03 | The production database is separate from staging: PostgreSQL 17, UTF-8, code-point order, migration `0037`. `check-db` finds no problem with the app account's rights. | `verify-staging.ts check-db` |
| AC-04 | `deploy:check` finds 0 problems with the exact production values, Google included. No value is printed or left in a file. | Command output |
| AC-05 | The rehearsal passes on the backup taken the same day. | `rehearse-move.ts` output |
| AC-06 | `db:move` finishes on production and `--check` reports every table and counter the same, before the app is connected. | Command output, counts only |
| AC-07 | A push to `main` does not change production. | Vercel deployment list |
| AC-08 | Behind Vercel's sign-in: `/api/health` is `ready`; `Spring 2027 v1` shows on screen, in print and as CSV; password and Google sign-in, one audited edit and sign-out work; an account without a role and an uninvited Google account are refused. | `smoke`; browser checks |
| AC-09 | A production backup is encrypted, restored into a new empty database and equal in every table; the app runs on it; times are recorded; the restored copy is removed. | `backup-drill` output |
| AC-10 | Going back one build and returning both work, with `/api/health` `ready` each time. | Vercel record |
| AC-11 | Logs hold no name, address, phone number, code or token. | Log inspection |
| AC-12 | After opening: the public pages open signed out, internal pages lead to sign-in, and a test of the hourly check reaches the owner. | Outside HTTP check; owner confirms the email |
| AC-13 | `.data/pglite-summer-2026` has the same files, sizes and times as before. No secret or private value is in Git. | File comparison; diff check |

## Checklist

- [x] **T-01** Inspect and write this document.
- [x] **T-02** Owner approves D-3 to D-9 ("Approve D-3 to D-9", 26 December 2026); recorded and committed.
- [x] **T-02b** Owner answers D-1 ("Yes, it's allowed") and D-2 ("Yes, all seven"), 26 December 2026. A second holder of the backup keys is still open.

Stage A
- [x] **T-03** `noindex` change, checks and review done (AC-02); accepted ("Accept, merge and push", 26 December 2026).
- [x] **T-04** Free Neon plan (D-3 as changed by the owner); AI training on Vercel is off. Create the production database and app account (AC-03). Delete the drill database (D-9).
- [x] **T-05** Vercel project follows `production`. Owner creates the Google client and enters the values; `deploy:check` (AC-04).

Stage B, after the owner's go-ahead
- [ ] **T-06** Backup, rehearsal, move and comparison (AC-05, AC-06).
- [ ] **T-07** First production build and checks behind Vercel's sign-in; suspend the placeholder (AC-07, AC-08, AC-11).
- [ ] **T-08** Backup drill and rollback drill (AC-09, AC-10).

Stage C, after "open it"
- [x] **T-09** Open, check from outside, start the hourly check (AC-12). Done on invented people, 26 December 2026.
- [ ] **T-10** Update the runbooks, decision D-07 and this record (AC-01, AC-13); owner acceptance; merge into local `main`.

## Verification record

### Stage A, 26 December 2026

**T-03, the `noindex` rule (AC-02): pass, locally and on staging.** `/public/routine/official` and its data address `official.rsc` send `X-Robots-Tag: noindex`; `/public/routine` and the CSV do not.

| Check | Result |
|---|---|
| New `smoke` check against staging, which runs the older version | Fails as it should: the header is missing |
| `npm run build` (`CIRCLE_NODE_TOTAL=4`) | Pass; no private files |
| `verify-staging.ts self-test` | Pass, 6 routes |
| `review-deployment.ts` (compiled app, PostgreSQL 17.11, Edge) | Pass, 11 responses |
| `npm run audit:checks` | 50 of 50 |
| `code-auditor` | 2 Low findings, both corrected ([audit log](../../reviews/AUDIT_LOG.md)) |

No safety group covers response headers, so none was run.

`main` was pushed at `4cf0a30` (26 December 2026). Staging runs it: `smoke` passes on all 6 routes, the data address included.

**T-04, databases: done. AC-03 passes.**
- `staging_restore_drill` was deleted (D-9). Just before, it held one term (Summer 2026), 42 teachers, 183 meetings, no students and no accounts, and nothing was connected. `staging_main` is still there.
- Neon project `cse-academic-ops-production` (PostgreSQL 17.12, Singapore) with the empty database `portal_production`: UTF-8, `C` order, 0 objects.
- Neon's log settings: failed rows and statements are not logged (`log_error_verbosity` `terse`, `log_min_error_statement` `panic`, statement and slow-query logging off). `log_parameter_max_length` is not `0` as the runbook asks, but it matters only if that logging is turned on.
- Migrations and app account (26 December 2026, 40 seconds): 38 of 38 migrations, 70 tables, `C` order, no terms, teachers, courses, meetings, accounts or audit events. `check-db` finds no problem with the app account's rights; signed in as `portal_app` over `verify-full`, creating and emptying a table were both refused (`42501`).
- Neon's **Copy snippet** button fails in the app's built-in browser. The owner copied the address in another browser; it was saved without being shown.
- **Free plan limits, read on 26 December 2026** ([Neon plans](https://neon.com/docs/introduction/plans)), for each project separately: 100 compute hours a month (400 hours awake at the 0.25 size set here), 5 GB of traffic a month, 1 GB of storage, 6 hours of history, 1 manual snapshot. When compute or traffic runs out, the database stops until the next month and even `pg_dump` cannot connect. Nothing is deleted. Staging's use does not count against production; its database is 14 MB.
- **F-14, traffic is the limit to watch.** Every visit to the public routine, its official page or its CSV reads the whole published version from the database (`src/lib/public-routine.ts`, no cache). Its real size is not known: staging has no published version. Guessing 200 to 400 KB, 5 GB is about 12,000 to 25,000 visits a month. **Measure it on the copy during the stage B rehearsal.** If it is too large, propose keeping the published version in the app's memory, a small code change with its own approval, before opening.
- **What the free plan changes:** our own encrypted backups are the only way back beyond 6 hours, so take one on every day with edits, not only weekly (recommended). Keep the uptime check hourly (about 16 compute hours a month). Look at the usage page weekly in the first month.
- AI training is off for the whole Vercel team, staging included (26 December 2026; still off after a reload).

**T-05, Vercel, in part.** Project `cse-academic-ops`: `sin1`, Node.js 22, linked to GitHub, no deployment, no settings entered. The address `https://cse-academic-ops.vercel.app` belongs to it and answers 404. Vercel accepted sign-in for all addresses on the free plan (D-7); that it covers the main address is still to be seen on the first build. A build rule skips every branch except `production`; the branch `production` was pushed to GitHub at `4cf0a30`, the same version as `main`, and Vercel's production branch was changed from `main` to `production` in the dashboard (still set after a reload). The push of `main` at `4cf0a30` was cancelled by the build rule and the address still answers 404, so AC-07 passes for that push. Pushing `production` started no build, because Vercel did not follow it yet; the address still answers 404 and nothing is deployed. The first build belongs to stage B.

**T-05, Google, in part.** Asked, the owner replied "Create the project" (26 December 2026). Google Cloud project `cse-academic-ops-production` exists. Its sign-in page is saved (name "CSE Academic Operations", the owner's email as contact, External, Testing); the owner accepted Google's user data policy. The agent filled in the client form at the owner's request (origin and callback for `https://cse-academic-ops.vercel.app`); the owner pressed Create. `check-google.ps1` in the private folder runs `deploy:check` with the Google values typed in hidden; tested with dummy values. The owner creates it in a browser the agent cannot see, because the first staging secret was exposed that way.

**F-13, found 26 December 2026: Google sign-in cannot be opened to everyone yet.** "Publish app" is greyed out until the branding page is complete. Google's help says links to a home page, a privacy policy and terms of service are "required for all external production apps"; the portal has no privacy or terms page. Whether a `vercel.app` address is accepted as an authorised domain is not stated there. Until this is settled, only listed test users (at most 100) can use Google; password sign-in works for everyone. The owner decides.

**`deploy:check`, first run, without Google:** 0 problems with the production database address, site address and sign-in secret. **Second run, by the owner, with the Google values (AC-04): pass**; the owner reported "every line said ok", the format checks of `check-google.ps1` included. Vercel then held `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET`, both secret and production only; no build started. Only a real sign-in proves the secret (AC-08).

**Still to enter on Vercel, after the move and before the first build:** `DATABASE_URL`, `BETTER_AUTH_SECRET` and `BETTER_AUTH_URL`, from the private folder. The owner's Google address must be a listed test user before the sign-in check.

**AC-13 so far:** `.data/pglite-summer-2026` still has 1,447 files and 63,570,015 bytes, last written 25 December 22:12.

### Demonstration data, 26 December 2026

- **Separate database `portal_demo`** beside the empty `portal_production`, in the same Neon project (UTF-8, `C` order, 38 migrations, the runbook's rights for `portal_app`). The real move still has its empty database; going over later means changing `DATABASE_URL` on Vercel.
- **Contents:** the Summer 2026 source routine, with 13 room changes to clear its blockers, published as version 2 (183 classes); and invented records marked as such: 192 "Demo Student" records, 1,824 enrolments, 450 submitted roll-calls. One suspended account, `Demo data (cannot sign in)`, stands as their submitter. Teachers' and representatives' contacts are those of the source document. Built by `.tmp/dep-01c/demo-data.ts` (not in Git).
- **First `db:move` to a hosted database: pass.** 9,447 rows in 70 tables in 114 seconds; every table and counter read back the same (F-1 is answered; the real data is still to be moved). `check-db`: no problem. A later `--check` differs only by the administrator account made afterwards (`audit_events`, `portal_users`, `role_assignments`).
- **Administrator:** the owner's account, invited, Google only, so no link or password was printed. The owner's address is a Google test user.
- **F-14 measured:** the published version is about 236 KB, so 5 GB is about 20,000 visits a month. `Spring 2027 v1` also has 183 classes.
- **Compiled app on this computer with `portal_app` on `portal_demo`:** health `ready`; public routine, official page (`noindex`) and CSV 200; `/students` leads to sign-in.
- **Settings on Vercel:** the owner imported `vercel-demo.env`. The import saved the three values as readable Config for preview and production; they were limited to production. They are encrypted but still readable by members of the Vercel team (the owner only). Enter `DATABASE_URL` as **Secret** when the real data is moved.
- **First build: pass.** `dpl_6haEaohCrpVNhZa7Co5Dnqhuyfna` from `production` (`4cf0a30`), about 2 minutes. A second build of the same version followed for the rollback drill.
- **D-7 holds on the free plan:** an outsider is sent to Vercel's sign-in (302) at the main address and at all three other addresses, for the health check, the official page and the CSV.
- **AC-08, in part (demonstration data):** signed in to Vercel, `/api/health` is `ready`; the public routine, official page (`noindex`) and CSV open; the security headers are present; `/students` and `/access` lead to sign-in; Google is offered. `smoke` was not run: Vercel's sign-in blocks it, and no bypass was created. The owner signed in with Google (account activated, `user.activate` recorded). 21 staff pages answered 200, each in under a second. A made-up student's name was changed and restored; both edits are in the history under the owner's account. Sign-out ended the session (0 left) and `/students/1` leads to sign-in. **Not tried on production:** a refused account, password sign-in and printing; the same version passed the first two on staging (AUTH-01B). Try them when the real data is there.
- **AC-09, on demonstration data: pass.** Encrypted backup, restore into a new empty database and comparison of 9,488 rows in 71 tables in 133 seconds (50 to back up, 62 to restore); the app started on the copy; the copy `portal_restore_drill` was removed.
- **AC-10: pass.** Rollback to the first build and promotion of the second; the main address followed within seconds and `/api/health` was `ready` each time.
- **AC-11: pass for this data.** The runtime logs held no lines for the 55 minutes that cover the page checks, the sign-in, the edits and the sign-out.
- **AC-13 so far:** the local folder is unchanged (1,447 files, 63,570,015 bytes, last written 25 December 22:12).
- **Leftover:** `.tmp/db-move/copy-nk9Ik4` (72 files, 25 December 16:59, from an earlier session) may hold private data. Not deleted; the owner is to be asked.

## What only the owner can do

Confirm D-1, name the people in D-2, enter payment details, create the Google client and enter secrets on Vercel, sign in during the checks, and say when to move and when to open.

## Recovery

- **Before the move:** delete the new projects. Nothing else is affected.
- **The move fails:** it runs in one transaction, so nothing is kept. Start again with a new empty database.
- **After the move, before opening:** the local folder is unchanged and can be used again at once.
- **After opening:** go back a build on Vercel, or restore a backup into a new empty database and point the app at it. Edits made after that backup are lost, so the person named for this duty decides. Returning to the local folder would lose every edit made online.

## Risks

- **Phone numbers cannot be called back.** Once the page is open, copies may exist even if `v2` removes them. This is the main reason for D-6 and D-7.
- **The first hosted move may be slow or lose its connection.** The staging load took about 2 minutes for a similar number of rows. If the connection is lost at the very end, `--check` tells whether the move was kept.
- **The free Vercel plan can be ended without notice** (F-9). The code is in Git and the data is in Neon, so the site could be set up on another account or host.
- **The same person submits and approves** until a second real approver exists (F-11).

### Invented people and second release, 26 December 2026

The owner wrote: *"Update vercel and for now use synthetic data where you need to put infromation. And I am giving you all the permission."* This was the answer to a question about moving the real data, so it was taken as: release the new version, use invented data, and do **not** move the real data. Opening the site was asked about separately.

- **Found:** `portal_demo` held the real contacts of the source document (54 phone numbers, 35 email addresses, 41 teachers, 19 representatives and query contacts). They were behind Vercel's sign-in, and the published version showed no numbers.
- **Changed:** all of them, and every teacher code, now belong to invented people (`example.edu` addresses, numbers starting `01000`). One transaction, rehearsed on a local copy. A search of every text column except the accounts found no original value left. The department name says "(demonstration data)" on the pages and in the published version. An audit event `demo.invent_people` records it. Script: `.tmp/dep-01c/invent-people.ts` (not in Git). `portal_production` is still empty.
- **`db:move --check` against the old `demo-backup` now differs,** as it should. That local folder still holds the real contacts.
- **Released:** `production` moved from `4cf0a30` to `7ce3ab6`, the version already on staging; no migration. `dpl_7dKMYafb4WGJu6nhVVpioiZKDr7t` is ready.
- **Checked, signed in to Vercel:** health `ready`; 12 addresses answer as they should; no real-looking phone number and no email other than invented ones and the owner's; `noindex` on the contacts page; `/students` leads to sign-in; no runtime errors in the first minutes. Outsiders are still sent to Vercel's sign-in at 5 addresses. Staff pages were not opened again.
- **F-13:** the privacy and terms pages now exist on production, but Google cannot read them while the site is behind Vercel's sign-in.

### Opened with invented people, 26 December 2026

Asked "Should I turn off Vercel's sign-in for the production site, so anyone can open it with the invented data?", the owner replied: *"Okay, go with your recommendation"*, asked that the contacts in the source document on GitHub stay as they are, and asked for #19 to be finished.

- **Vercel's sign-in** now covers only previews and the addresses of single builds. The main address is open.
- **AC-12: pass, except the hourly check,** which never ran on its schedule and was then turned off at the owner's request ([SEC-01](../SEC-01/spec.md#verification-26-december-2026)). From outside, 9 public addresses answer 200; `/students`, `/access` and `/publications` lead to sign-in; a single build's address still asks for Vercel's sign-in. `verify-staging.ts smoke` passes on 6 routes, `noindex` included.
- **Accounts:** one can sign in, the owner's (administrator, Google only). The other is suspended.
- **Hourly check:** `.github/workflows/uptime.yml`. The test email arrived: "Run failed: Uptime" reached the owner's inbox within a minute. The agent saw it there on 26 December 2026; the owner has not confirmed it separately.
- **#19 closed at the owner's request.** Stage B (T-06, and the short repeats of T-07 and T-08) was not done; it is not tracked by an open issue but here and in the brief.
- **Google sign-in** works for the owner as a listed test user. Before other people use it, the owner completes Google's branding page and publishes the app (F-13); the privacy and terms pages can now be read by Google.

## Handoff

**Now (26 December 2026):** production is open on invented people. The only step left is stage B, moving the real data, on the owner's word; it puts real contacts online and needs its own go-ahead on the day. The text below is older.

T-03 is accepted. The production database is prepared; its values are in the private folder `F:\AI\private\cse-production\` (never print or commit them). The Google client exists and its values are on Vercel (T-05). Production stays on the free Neon plan. **Stage A is complete. Next, on demonstration data:** done (T-07 and T-08 on `portal_demo`): the build, the checks, the Google sign-in, one edit, sign-out, the backup drill and the rollback drill. T-07 and T-08 stay unticked because they must be repeated in short form on the real data. F-13 (privacy and terms pages) is open. Moving the real data (T-06) and opening the site (T-09) each still need the owner's word. F-13 (Google sign-in for everyone) is still open. Do not enter `DATABASE_URL` on Vercel before the move: the app must stay disconnected. Stage B needs a separate go-ahead.

Leave `next-env.d.ts`, `output/perf-01/verified-pglite.json` and `output/perf-01/verified-postgresql.json` uncommitted; they were modified before this work.
