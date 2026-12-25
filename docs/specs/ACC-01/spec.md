# ACC-01 — create second approver account for Spring 2027 publication

Combined specification, sole checklist, verification record and handoff.

Issue: none on GitHub yet. Operational execution of [AUTH-02](../AUTH-02/spec.md) and [GOV-01A](../GOV-01A/spec.md) D-2 (two-person routine publication approval).
Status: **Accepted on 25 December 2026 ("Accept, merge into local main, and push main to GitHub (covers CON-02, OD-02, and ACC-01)"), merged `--no-ff` into `main`, and pushed to `origin/main`.** Zero code or schema changes; nothing published.
Updated: 25 December 2026 (Asia/Dhaka)
Branch / base: `codex/acc-01` from `main` (`081c3bd`); one checkout/writer, no additional worktrees.

## Authorization

On 25 December 2026, asked which bounded task to start next from local `main` (`081c3bd`) after `OD-02` merged, the owner chose **Create the second approver account (`/access/new`) — bounded operational spec + guided setup so Spring 2027 v1 can use two-person approval**.

This authorizes T-01 (inspection and specification on `codex/acc-01`) only. It does not authorize opening `.data/`, starting the portal, taking backups, changing code, submitting/publishing a routine, merging, or pushing.

The same day, asked "Do you approve ACC-01 decisions D-1–D-5 so I can commit the approved spec (T-02) and proceed with T-03?", the owner answered **"Approve D-1–D-5 as written — commit spec (T-02) and start T-03 (verify backup & start portal)"**. That approves D-1–D-5 and authorizes committing this spec (T-02) and carrying out T-03–T-05 (pre-entry backup verification, starting the local portal for owner account creation and setup-link activation, post-entry cold backup, and read-only copy verification). It does not authorize code changes, submitting/publishing a routine, merging, or pushing.

## Problem

Under [GOV-01A](../GOV-01A/spec.md) D-2, routine publication requires two different people: a coordinator (or administrator) submits the working draft, and **a different person** holding `approve_publication` (`Department approver` or `System administrator`) approves it before it can be published. There is no self-approval fallback.

Before `Spring 2027 v1` can be submitted, approved, and published on `/publications`, a second approver account must exist on `/access` — and to be counted as an active approver (`otherApprovers >= 1`), the account must hold an active `department_approver` (or `system_administrator`) role and reach `status = active` by completing its first sign-in.

## Inspected facts (25 December 2026)

Taken from code, prior specifications, and read-only file metadata only. `.data/pglite-summer-2026` was not opened.

| ID | Finding | Evidence |
|---|---|---|
| **F-1** | **`.data/pglite-summer-2026` matches today's 15:59 post-OD-02 cold backup to the exact byte.** `.data/pglite-summer-2026` holds `1,446` files (`63,438,943` bytes). `F:\AI\backups\academic-operations-portal\pglite-summer-2026-post-OD-02-20261225-1559` holds the same `1,446` files (`63,438,943` bytes) with its SHA-256 manifest (`256,106` bytes). | Read-only directory stat |
| **F-2** | **Screen and permissions are ready on `main`.** `/access` and `/access/new` require `manage_users` (`system_administrator`). The form accepts Full name, Email (normalized lowercase, unique), optional linked active/on-leave Teacher record, First role, and Sign-in methods (`Password` and/or `Google`). | `src/app/(portal)/access/new/page.tsx`, `src/components/account/create-account-form.tsx` |
| **F-3** | **Least-privilege approver role is `Department approver`.** `department_approver` is CSE-scoped and grants `approve_publication` (plus `review_extra_load`, `view_payment_reports`, `approve_leave`, `assign_duties`, `manage_certificates`, `view_internal_portal`, `view_private_contacts`) without granting `manage_users` or `manage_routine`. Additional roles (such as `Teacher`, if linked to a teacher record) can be added on `/access/[id]` immediately after creation. | `src/lib/auth/policy.ts`, `src/lib/auth/admin-actions.ts` |
| **F-4** | **Account creation issues a one-time 72-hour setup link and starts as `invited`.** `createAccountAction` inserts `portal_users` (`status: "invited"`), grants the first role starting immediately, writes `user.create` and `user.link.issue` audit rows, and returns the one-time setup link **once** in the browser (never stored in plaintext or logged). | `src/lib/auth/admin-actions.ts`, `src/components/account/form-bits.tsx` |
| **F-5** | **First sign-in activates the account so `/publications` counts it as an approver.** `getPublicationReview` (`approverIds()`) requires `portal_users.status = 'active'` and an active `department_approver` or `system_administrator` role. Completing the setup link (`setPasswordWithLinkAction`: password `12`–`128` chars, not common, not containing the email prefix) sets the password (`user.password.set`), signs the new user in, and redirects to `/`, where `getOptionalActor()` activates `invited` → `active` (`user.activate`). Opening the setup link in a private/incognito window keeps the administrator's own session intact. | `src/lib/publication-review-data.ts`, `src/lib/auth/account-actions.ts`, `src/lib/auth/index.ts`, `src/lib/auth/password-rules.ts` |
| **F-6** | **No code or schema changes are needed.** All `/access` screens, setup-link handling, password rules, and audit trails already exist on `main`. | `AUTH-02`, `AUTH-01A`, `GOV-01A` |

## Decisions for the owner

| ID | Recommended rule | Alternative |
|---|---|---|
| **D-1** | **Verify today's 15:59 post-OD-02 cold backup before opening the portal.** With the portal stopped, confirm `pglite-summer-2026-post-OD-02-20261225-1559` matches `.data/pglite-summer-2026` and its SHA-256 manifest; if any file differs, take a fresh `pglite-summer-2026-pre-ACC-01-<timestamp>` cold backup first. | Always take a new pre-ACC-01 cold backup even if 15:59 matches byte-for-byte |
| **D-2** | **You create the second approver account yourself on `/access/new` with first role `Department approver` (Password enabled; optional Google ticked if using a Google address; optional Teacher link if they are a CSE teacher).** Consistent with `TERM-01`/`CON-02`/`OD-02`: your account is recorded on `user.create` and `user.link.issue`, all server validations run live, and no script writes to `.data/`. | Assign `System administrator` instead (broader privileges including `manage_users` and `manage_routine`), or add `Teacher` on `/access/[id]` as well |
| **D-3** | **Activate the new approver account during this task via its one-time setup link in a private/incognito browser window.** Completing setup sets their password (`12+` chars) and signs them in once so the account moves from `invited` to `active` and `/publications` immediately recognizes a second active approver. Never share the setup link or password with the agent. | Leave the account as `invited` (`Setup link waiting`, expires in 72 hours) if the second person will open the setup link themselves later before `Spring 2027 v1` publication |
| **D-4** | **Keep all personal details, emails, passwords, and setup tokens out of chat, logs, and Git; take a verified post-ACC-01 cold backup and verify on a temporary copy.** After stopping the portal cleanly, create `pglite-summer-2026-post-ACC-01-<timestamp>` with its SHA-256 manifest, and run a read-only count/integrity/privacy check on a disposable copy (deleted afterwards) confirming `Summer 2026` and `Spring 2027` planning data are intact, approver-capable account counts and audit events (`user.create`, `user.link.issue`, plus `user.password.set`/`user.activate` if activated) match, and `0` private values or tokens appear in output. | Skip the post-entry backup (not recommended) |
| **D-5** | **Keep `Spring 2027 v1` visual review, submission, approval, and publication out of scope for this task.** Reviewing `/routine/official` and publishing `Spring 2027 v1` on `/publications` remain the next bounded step with its own go-ahead. | — |

**Out of scope:** code or migration changes (`src/`, `drizzle/`), modifying existing administrator roles, editing routine/contacts/OD data, submitting/approving/publishing `Spring 2027 v1`, GitHub push.

## Step-by-step screen guide

1. **Pre-entry check (agent, portal stopped):** verify no portal process is running and confirm `pglite-summer-2026-post-OD-02-20261225-1559` matches `.data/pglite-summer-2026` (or take a fresh cold backup if anything changed). Then start the compiled portal on `http://localhost:3000`.
2. **Inspect existing accounts:** sign in at `http://localhost:3000` as your administrator account and open **People & access** (`http://localhost:3000/access`) to confirm the current account list.
3. **Create the second approver account:** click **Create account** (`http://localhost:3000/access/new`):
   - Enter the approver's **Full name** and **Email**.
   - Optionally select their **Linked teacher record** (if they are a CSE teacher).
   - Select **First role**: **Department approver** (or another approver-capable role per D-2).
   - Keep **Password** checked (and optionally check **Google** if the email is a Google/university Google account for future `AUTH-01B`).
   - Click **Create account**.
   - *(Optional)* If they also need the **Teacher** role, click **Open the account** (`/access/[id]`) after copying the setup link and add the `Teacher` role.
4. **Complete setup & verify activation (if activating now per D-3):**
   - Copy the one-time **Setup link** shown on the confirmation screen (it is shown only once and expires in 72 hours).
   - Open a **private / incognito** browser window, paste the setup link, and have the approver (or yourself locally) choose a `12+`-character password that is not common and does not contain the email prefix, then submit.
   - Confirm the private window signs into the portal (`/`) cleanly — this single page load transitions the account from `Invited` to **`Active`** (`user.activate`) — and optionally check `/publications` to confirm the approver can view it. Then sign out and close the private window.
   - Back in your administrator window, refresh `http://localhost:3000/access` and confirm the new account shows **Active** and **Department approver** (do **not** submit or publish `Spring 2027` yet).
5. **Backup & verify (agent, portal stopped):** stop the portal cleanly, take cold backup `pglite-summer-2026-post-ACC-01-<timestamp>` with SHA-256 verification, and run a read-only count/integrity/privacy check on a temporary copy of that backup.

## Acceptance criteria

| ID | Criterion | Evidence |
|---|---|---|
| AC-01 | Portal is confirmed stopped and the pre-entry cold backup matches `.data/pglite-summer-2026` and its SHA-256 manifest before the portal starts. | Verification command output |
| AC-02 | Owner creates the second approver account on `/access/new` via the portal UI (and activates it via the one-time setup link if chosen under D-3), with zero changes to `src/` or `drizzle/`. | Owner confirmation; `git diff` |
| AC-03 | `/access` shows the new account with an approver-capable role (`Department approver` or `System administrator`) and expected status (`Active` if setup completed, or `Setup link waiting` if deferred per D-3), with no routine submitted or published. | Owner inspection |
| AC-04 | After stopping the portal cleanly, cold backup `pglite-summer-2026-post-ACC-01-<timestamp>` matches `.data/pglite-summer-2026` and its SHA-256 manifest. | Backup script output |
| AC-05 | Read-only verification on a temporary copy of the post-entry backup confirms `Summer 2026` (`completed`) and `Spring 2027` (`active`: `152` groups, `183` meetings, `16` CRs, `3` query contacts, `12` verified + `1` pending OD commitments, `0` versions, `0` open requests, `0` blocking conflicts) are untouched, the new approver-capable account and audit events (`user.create`, `user.link.issue`, plus `user.password.set` / `user.activate` if activated) exist, and `otherApprovers` count for a different submitter is `>= 1` (if activated); the temporary copy is removed afterwards. | Copy-verification script output |
| AC-06 | Zero stored names, emails, phone numbers, password hashes, or setup link tokens appear in verification output or Git. | Automated privacy check & diff check |

## Checklist

- [x] **T-01** Inspect `/access/new`, account activation & `GOV-01A` approver rules, backup baseline, and write this specification (`docs/specs/ACC-01/spec.md`) on `codex/acc-01`.
- [x] **T-02** Owner approves D-1–D-5 (`"Approve D-1–D-5 as written"`, 25 December 2026); record approval and commit this specification.
- [x] **T-03** Confirm portal stopped, verify pre-entry cold backup against `.data/` (or take fresh cold backup), and start portal for account creation (AC-01).
- [x] **T-04** Owner inspects `/access`, creates the linked `Teacher` account on `/access/new`, and confirms the second approver account (`Department approver`) is **Active** on `/access` (AC-02, AC-03).
- [x] **T-05** Stop portal cleanly, take verified post-ACC-01 cold backup, run read-only copy verification (AC-04–AC-06), record totals here, and present for owner acceptance and `--no-ff` merge into local `main`.
- [x] **T-06** Owner acceptance (`"Accept, merge into local main, and push main to GitHub (covers CON-02, OD-02, and ACC-01)"`, 25 December 2026), then `--no-ff` merge into `main` (updating `docs/PROJECT_BRIEF.md` and `docs/plans/LOCAL_DELIVERY_2026-10-26.md`) and fast-forward push of `main` to `origin/main`.

## Verification (25 December 2026)

Zero changes to `src/` or `drizzle/`. Every verification query and full-table parity check ran read-only against private temporary copies of the verified pre-entry (`post-OD-02`) and post-entry (`post-ACC-01`) backups, which were removed afterwards while `.data/pglite-summer-2026` remained unchanged.

| ID | Result | Evidence |
|---|---|---|
| AC-01 | Pass | Confirmed `0` portal processes and port `3000` free. Verified all `1,446` files (`63,438,943` bytes) in `pglite-summer-2026-post-OD-02-20261225-1559` against both its SHA-256 manifest (`83C935E0…0B04031`, `0` differences) and `.data/pglite-summer-2026` (`0` differences). Started compiled portal (`npm start`, `/api/health` returned `200 {"ok":true,"status":"ready"}`). |
| AC-02 | Pass (with scope note) | Owner used `/access` and `/access/new` on `http://localhost:3000` with zero changes to `src/` or `drizzle/` (`git diff --stat main..HEAD` touches `docs/specs/ACC-01/spec.md` only). Pre-vs-post copy verification showed the second approver account (`Department approver`, CSE-scoped, `Active`, credential password set) was already present from earlier setup, while this session created `1` new linked `Teacher` account (`invited` / `Setup link waiting`, Password + Google enabled; `+1` `portal_users`, `+1` `role_assignments`, `+1` `account_links`, `+1` `user.create`, `+1` `user.link.issue`). Owner confirmed leaving the `Teacher` account in `Setup link waiting` and finishing `T-05`. |
| AC-03 | Pass | Owner shared `/access` screenshot confirming `3` accounts total: `1` `System administrator` (`Active`), `1` `Department approver` (`Active`), and `1` linked `Teacher` (`Setup link waiting`), with `Spring 2027` still in Draft (`0` versions, `0` open requests). |
| AC-04 | Pass | Stopped portal cleanly (`0` portal processes, port `3000` free). `rehearse-move.ts backup --portal-stopped` created `F:\AI\backups\academic-operations-portal\pglite-summer-2026-post-ACC-01-20261225-1656` (`1,446` files, `63,438,943` bytes, `9.4 s`, every file equal to source and SHA-256 manifest verified, source unchanged). |
| AC-05 | Pass | Read-only pre-vs-post copy verification (`1,446` files verified against SHA-256 manifests for both backups): all `62` non-auth/non-audit public tables (of `70` total) are row-for-row SHA-256 identical (`changedNonAuthTables: []`). `Summer 2026` (`id: 1`, `completed`) and `Spring 2027` (`id: 34`, `active`: `16` placements, `156` offerings, `152` groups, `183` meetings, `16` named CRs / `13` published mobiles, `3` query contacts, `12` verified `room_reservation` + `1` pending `unresolved_note` OD commitments, `0` versions, `0` open requests, `0` blocking conflicts preserved identically from `OD-02`) are untouched. Auth state confirms `3` accounts (`2` `active`, `1` `invited`), `2` active approver-capable accounts (`1` `system_administrator` + `1` CSE-scoped `department_approver`, both with stored credential passwords), **`minOtherApproversForAnySubmitter = 1`** (`GOV-01A` D-2 satisfied), `4` setup links (`3` used, `1` open, `0` revoked), and `0` credential/token hash leaks in `audit_events`. Both temporary copies removed (`tempCopiesRemoved: true`) and `.data/pglite-summer-2026` unchanged (`liveUnchanged: true`). |
| AC-06 | Pass | Automated privacy check scanned `171` stored private/credential values against verification output: `0` names, emails, phone numbers, password hashes, or token hashes appeared (`1` generic 5-char `external_commitments.verification_note` word collided with a JSON key word in local diagnostic output and is never printed); zero real names, emails, phone numbers, passwords, or setup links are recorded in Git. |

## Recovery

Nothing is published in this task. An account's roles, details, or suspension state can be adjusted directly on `/access/[id]` without touching any academic data (accounts are never deleted to preserve audit history). If a full database rollback is ever needed, stop the portal and restore `.data/pglite-summer-2026` from the verified pre-entry cold backup (requires separate owner go-ahead).

## Handoff

On 25 December 2026, asked "Do you accept ACC-01 (256d7bb) so I can merge codex/acc-01 into local main and update the project brief and delivery plan?", the owner replied **"Accept, merge into local main, and push main to GitHub (covers CON-02, OD-02, and ACC-01)"**. All 6 acceptance criteria (AC-01–AC-06) pass; zero code or schema changes; `.data/pglite-summer-2026` is backed up at `pglite-summer-2026-post-ACC-01-20261225-1656` and the portal is stopped cleanly. `codex/acc-01` is merged `--no-ff` into `main` (branch retained) and `main` (covering `CON-02`, `OD-02`, and `ACC-01`) is pushed to `origin/main` (only `main` pushed; no GitHub issue altered; nothing published).

**Next:** the owner starts the next session from `main` — e.g., visually inspecting `/routine/official` and submitting/approving/publishing `Spring 2027 v1` (`/publications`), or choosing `DEP-01B` (#19 staging) or `AUTH-01B` (#1 live Google OAuth).

Leave `next-env.d.ts`, `output/perf-01/verified-pglite.json`, and `output/perf-01/verified-postgresql.json` uncommitted; they were modified before this work.
