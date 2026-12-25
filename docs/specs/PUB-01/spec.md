# PUB-01 — review and publish Spring 2027 v1 routine

Combined specification, sole checklist, verification record and handoff.

Issue: none on GitHub yet. Operational execution of [GOV-01A](../GOV-01A/spec.md) (two-person routine publication), [AUTH-01A](../AUTH-01A/spec.md) (D-02 public contact projection), and the deferred `/routine/official` visual review from [OD-02](../OD-02/spec.md).
Status: **Approved (D-1–D-5 as written, 25 December 2026) on `codex/pub-01`; `Spring 2027 v1` published on 25 December 2026 at 22:12; accepted by the owner ("Accept and merge", 25 December 2026) and merged into local `main`; nothing pushed.** Zero code or schema changes.
Updated: 25 December 2026 (Asia/Dhaka)
Branch / base: `codex/pub-01` from `main` (`49e471c`); one checkout/writer, no additional worktrees.

## Authorization

On 25 December 2026, after `ACC-01` merged into `main` (`49e471c`) and was pushed to `origin/main`, the owner said `"Go for the next task"`. All `Spring 2027` pre-publication prerequisites are now complete (`TERM-01`, `CON-02`, `OD-02`, `ACC-01`), making the visually reviewed submission, two-person approval, and publication of **`Spring 2027 v1`** the next ready step on the delivery path (the remaining backlog items `DEP-01B` / `#19` staging and `AUTH-01B` / `#1` live Google OAuth await external hosting/OAuth credentials).

This authorizes T-01 (inspection and specification on `codex/pub-01`) only. It does not authorize opening `.data/`, starting the portal, taking backups, changing code, submitting/approving/publishing a routine, merging, or pushing.

The same day, asked "Do you approve PUB-01 decisions D-1–D-5 so I can commit the approved spec (T-02) and proceed with T-03?", the owner answered **"Approve D-1–D-5 as written — commit spec (T-02) and start T-03 (verify backup & start portal)"**. That approves D-1–D-5 and authorizes committing this spec (T-02) and carrying out T-03–T-05 (pre-entry backup verification, starting the local portal for owner visual review and two-person submission/approval/publication of `Spring 2027 v1`, post-publication cold backup, and read-only pre-vs-post copy verification). It does not authorize code changes, merging, or pushing.

## Problem

`Spring 2027` (`active`) is fully prepared in the working draft (`16` active batches, `156` offerings, `152` class groups, `183` meetings, `16` named class representatives, `3` query contacts, `12` verified other-department room reservations, `0` blocking conflicts) and `2` active approver-capable accounts exist (`ACC-01`). However:

- `Spring 2027` currently has **`0` published versions**, so `/public/routine` and `/public/routine/official` still show `"No published routine"`, and
- the final visual check of `/routine/official` (including the `12` verified OD rows and A4 landscape Print/PDF pagination) was deferred from `OD-02` to pre-publication review.

Before students and teachers can view or print `Spring 2027 v1`, the owner must visually inspect `/routine/official`, submit the draft on `/publications` (choosing whether to include D-02 approved public contacts), approve the unchanged draft with the second active approver account (`GOV-01A` D-2), publish immutable `v1`, and verify the public viewer output.

## Inspected facts (25 December 2026)

Taken from code, prior specifications, and read-only file metadata only. `.data/pglite-summer-2026` was not opened.

| ID | Finding | Evidence |
|---|---|---|
| **F-1** | **`.data/pglite-summer-2026` matches today's 16:56 post-ACC-01 cold backup to the exact byte.** `.data/pglite-summer-2026` holds `1,446` files (`63,438,943` bytes). `F:\AI\backups\academic-operations-portal\pglite-summer-2026-post-ACC-01-20261225-1656` holds the same `1,446` files (`63,438,943` bytes) with its SHA-256 manifest (`257,552` bytes). | Read-only directory stat |
| **F-2** | **All `Spring 2027` pre-publication data and approver prerequisites are verified ready.** From `ACC-01` AC-05 and `OD-02` AC-05: `Spring 2027` (`id: 34`, `active`) holds `16` active batch placements, `156` offerings, `152` class groups, `183` meetings, `16` named CRs (`13` published mobiles, `0` missing batches), `3` query contacts (`3` published mobiles), `12` verified `room_reservation` commitments (publish-eligible OD entries) + `1` pending `unresolved_note` (excluded from published OD rows), `0` blocking conflicts (`184` advisory warnings), `0` versions, and `0` open requests. `2` active approver-capable accounts with credential passwords exist (`1` `System administrator` + `1` CSE-scoped `Department approver`; `minOtherApproversForAnySubmitter = 1`). | [ACC-01](../ACC-01/spec.md), [OD-02](../OD-02/spec.md), [CON-02](../CON-02/spec.md) |
| **F-3** | **Draft official package preview is ready on `/routine/official`.** `/routine/official` renders the A4 landscape `OfficialRoutinePackage` (`HSC`, `Diploma`, courses/teachers, OD rows, CRs, and query contacts) with **Print / PDF** (`FIX-03` `@page routine-day` pagination) and a **Contacts** shortcut, letting the owner verify layout, OD rows, and contact privacy before submitting. | `src/app/(portal)/routine/official/page.tsx` |
| **F-4** | **Submission locks in a content fingerprint and D-02 contact choice.** On `/publications`, `submitRoutineRequestAction` requires `manage_routine`, a change summary (`3`–`500` chars), and `0` blocking conflicts, plus the **Include approved public contacts (D-02)** checkbox (default `true` on first publication). It acquires the `BUG-25` publication lock, computes `contentFingerprint`, and writes `routine_request.submit`. Any later edit to classes, rooms, teachers, verified commitments, breaks, time grid, institution header, or publication contacts changes the fingerprint and invalidates approval (`CHANGED_SINCE_SUBMISSION`). | `src/components/routine-request-panel.tsx`, `src/lib/publication-review-actions.ts`, `src/lib/publication-review.ts` |
| **F-5** | **Two-person approval and atomic immutable `v1` cut are enforced on the server.** `decideRoutineRequestAction` (`approve`, optional note `<= 500` chars) requires `approve_publication`, `actor.id !== request.submittedById`, and an unchanged fingerprint, writing `routine_request.approve`. `publishRoutineRequestAction` allows `manage_routine` or `approve_publication`, re-checks `expectedLatestVersionId` (`null` for `v1`), blockers, room maintenance (`checkPublicationMaintenance`), and fingerprint, then atomically cuts immutable `schedule_versions` **`v1`** (`state: "published"`, `schemaVersion: 6`, `publicContacts`, `institutionHeader`), marks the request `published`, and writes the `publish` audit event. | `src/lib/publication-review-actions.ts`, `src/lib/routine-publication.ts` |
| **F-6** | **Public routes immediately serve `Spring 2027 v1` from the immutable snapshot only.** Once `v1` is published, `/public/routine`, `/public/routine/official`, and `/public/routine/export` (CSV) read exclusively from the `schemaVersion: 6` snapshot via `getPublicRoutineData()` — honoring the chosen D-02 `publicContacts` allowlist/redaction and excluding draft-only notes, pending unresolved OD notes, and `UT` placeholders from named teacher contacts. `Summer 2026` (`completed`, `v1`) stays untouched in history. | `src/lib/public-routine.ts`, `src/app/public/routine/page.tsx`, `src/app/public/routine/official/page.tsx`, `src/app/public/routine/export/route.ts` |
| **F-7** | **No code or schema changes are needed.** All pages, server actions, locks, snapshots, print pagination, and audit trails already exist on `main`. | `GOV-01A`, `AUTH-01A`, `SET-01C`, `FIX-02`, `FIX-03` |

## Decisions for the owner

| ID | Recommended rule | Alternative |
|---|---|---|
| **D-1** | **Verify today's 16:56 post-ACC-01 cold backup before opening the portal.** With the portal stopped, confirm `pglite-summer-2026-post-ACC-01-20261225-1656` matches `.data/pglite-summer-2026` and its SHA-256 manifest; if any file differs, take a fresh `pglite-summer-2026-pre-PUB-01-<timestamp>` cold backup first. | Always take a new pre-PUB-01 cold backup even if 16:56 matches byte-for-byte |
| **D-2** | **Inspect `/routine/official` (and its A4 landscape Print / PDF preview) before submitting.** Confirm all `16` active batches (no graduated batches), course/teacher tables, `12` verified OD rows (without the pending unresolved note), `16` CRs, and `3` query contacts look right. Fix any small data tweak *before* submitting (remember: any edit after submitting invalidates the request); if any unexpected code bug appears, stop before publishing and log it as a separate fix. | Submit without reviewing `/routine/official` first (not recommended — `OD-02` explicitly deferred that visual check here) |
| **D-3** | **Keep "Include approved public contacts (D-02)" ticked for `Spring 2027 v1`.** Publishes only the allowlisted contacts consented in `CON-02` (`13` CR mobiles, `3` query mobiles, and consented scheduled teacher mobiles/emails) while hiding non-consented numbers/emails and excluding `UT` from named teacher contacts. | Uncheck **Include approved public contacts (D-02)** to publish a fully redacted `v1` with zero mobiles or emails |
| **D-4** | **Run the two-person submit → approve → publish flow yourself on `/publications` using both active accounts.** Sign in as `System administrator` to submit with a concise factual summary (`3`–`500` chars), sign in as `Department approver` in a private/incognito window to review the request and click **Approve**, then click **Publish v1** (from either account), and verify `/public/routine` and `/public/routine/official` in a signed-out private window. Never share passwords in chat; no script writes to `.data/`. | Stop after **Approve** (leaving `v1` approved but unpublished until a later date) |
| **D-5** | **Keep all personal details, emails, phone numbers, and credentials out of chat, logs, and Git; take a verified post-PUB-01 cold backup and verify on a temporary copy.** After stopping the portal cleanly, create `pglite-summer-2026-post-PUB-01-<timestamp>` with its SHA-256 manifest, and run a read-only pre-vs-post copy verification (temporary copies deleted afterwards, `.data/` unchanged) confirming `Summer 2026` (`completed`, `v1`) is untouched, `Spring 2027` (`active`) holds `1` immutable `schemaVersion: 6` published `v1` (`183` meetings, `16` batches, `12` verified OD entries, `0` blockers, `publicContacts` matching D-3), `1` `published` request with distinct submitter & approver IDs (`submitted_by_user_id !== decided_by_user_id`), matching audit events (`routine_request.submit`, `routine_request.approve`, `publish`), and `0` private values leaked in output or Git. | Skip the post-publication backup (not recommended) |

**Out of scope:** code or migration changes (`src/`, `drizzle/`), editing institutional settings/logo (`/settings`), modifying accounts (`/access`), staging/cloud deployment (`DEP-01B`), live Google OAuth (`AUTH-01B`), GitHub push.

## Step-by-step screen guide

1. **Pre-entry check (agent, portal stopped):** verify no portal process is running and confirm `pglite-summer-2026-post-ACC-01-20261225-1656` matches `.data/pglite-summer-2026` and its SHA-256 manifest (or take a fresh cold backup if anything changed). Start the compiled portal on `http://localhost:3000`.
2. **Pre-publication visual review (`/routine/official`):** sign in at `http://localhost:3000` as your **System administrator** account and open **Official routine package** (`http://localhost:3000/routine/official`):
   - Check the weekly sheets (`HSC` and `Diploma`): all `16` active batches in order, `0` graduated batches, clean time periods and rooms.
   - Check the **OD** rows: `12` verified reservations shown, `0` pending unresolved notes leaking into published OD rows.
   - Check the course/teacher, **Class representatives** (`16/16`), and **Contacts for any query** (`3`) pages, and confirm only consented mobiles/emails show (`—` where unticked).
   - Click **Print / PDF** to confirm clean A4 landscape pagination with no clipping or awkward page splits.
3. **Submit `Spring 2027 v1` for approval (`/publications`):**
   - Open **Publications** (`http://localhost:3000/publications`) and confirm the top cards show `Published version: None yet`, `Working draft: 183 meetings`, `Blocking conflicts: 0`, and `Approval request: None`.
   - Review the **Public contacts (D-02)** summary box (confirm `0` batches missing a CR and `3` query contacts) and keep **Include approved public contacts (D-02)** ticked (or untick if choosing the D-3 alternative).
   - Enter a concise factual **What changed and why** summary (e.g., `Initial Spring 2027 official routine publication.`) and click **Submit for approval**.
   - Confirm the card updates to **Waiting for another approver** (`People who can approve: 1`).
4. **Approve as the second person (`Department approver`):**
   - Open a **private / incognito** browser window, go to `http://localhost:3000/publications`, and sign in as the **Department approver** account.
   - Review the submitted request (`First publication for this term: 183 classes`, D-02 public contacts summary, and change summary).
   - Optionally enter a short factual approval note, click **Approve**, and confirm the dialog.
   - Confirm the card updates to **Approved — ready to publish as v1**.
5. **Publish `Spring 2027 v1`:**
   - From either the **Department approver** window or your refreshed **System administrator** window on `/publications`, click **Publish v1** and confirm the dialog.
   - Confirm the success banner (`Version 1 published (183 classes, ...)`), `Published version: v1`, and the **Version history** row showing `v1`, `published`, `183` meetings, and distinct **Submitted** and **Approved** people.
6. **Verify public views (signed-out):**
   - Sign out of the private window (or open a fresh private window) and open:
     - `http://localhost:3000/public/routine` — confirm `v1` badge, HSC & Diploma day/week/batch views, and **Print / PDF**.
     - `http://localhost:3000/public/routine/official` — confirm the published official package matches the approved draft and D-02 contact privacy choice.
     - *(Optional)* Click **Export CSV** on `/public/routine` to confirm `/public/routine/export` downloads `Spring 2027 v1`.
7. **Backup & verify (agent, portal stopped):** stop the portal cleanly, take cold backup `pglite-summer-2026-post-PUB-01-<timestamp>` with SHA-256 verification, and run a read-only pre-vs-post copy verification on temporary copies of both backups.

## Acceptance criteria

| ID | Criterion | Evidence |
|---|---|---|
| AC-01 | Portal is confirmed stopped and the pre-entry cold backup matches `.data/pglite-summer-2026` and its SHA-256 manifest before the portal starts. | Verification command output |
| AC-02 | Owner visually reviews draft `/routine/official` (including A4 Print / PDF preview) and completes submit (`System administrator`) → approve (`Department approver`) → publish (`v1`) on `/publications` via the portal UI, with zero changes to `src/` or `drizzle/`. | Owner confirmation; `git diff` |
| AC-03 | Signed-out `/public/routine` and `/public/routine/official` display `Spring 2027 v1` cleanly with the chosen D-02 public contacts setting (`12` verified OD entries, `0` pending unresolved notes, `0` graduated batches). | Owner inspection |
| AC-04 | After stopping the portal cleanly, cold backup `pglite-summer-2026-post-PUB-01-<timestamp>` matches `.data/pglite-summer-2026` and its SHA-256 manifest. | Backup script output |
| AC-05 | Read-only pre-vs-post copy verification confirms `Summer 2026` (`completed`, `v1`) and all non-publication planning tables are untouched, `Spring 2027` (`active`) holds `1` `published` `schedule_versions` row (`v1`, `schemaVersion: 6`, `183` meetings, `16` batches, `12` verified OD entries, `0` blocking conflicts, `publicContacts.enabled` matching D-3), `1` `published` `routine_publication_requests` row with `submitted_by_user_id !== decided_by_user_id`, matching audit events (`routine_request.submit`, `routine_request.approve`, `publish`), and `getPublicRoutineData()` parity; temporary copies are removed afterwards and `.data/` is unchanged. | Copy-verification script output |
| AC-06 | Zero stored names, emails, phone numbers, password hashes, or setup tokens appear in verification output or Git. | Automated privacy check & diff check |

## Checklist

- [x] **T-01** Inspect `/routine/official`, `/publications`, `/public/routine*`, `GOV-01A` / `AUTH-01A` rules, backup baseline, and write this specification (`docs/specs/PUB-01/spec.md`) on `codex/pub-01`.
- [x] **T-02** Owner approves D-1–D-5 (`"Approve D-1–D-5 as written"`, 25 December 2026); record approval and commit this specification.
- [x] **T-03** Confirm portal stopped, verify pre-entry cold backup against `.data/` (or take fresh cold backup), and start portal for visual review and publication (AC-01).
- [x] **T-04** Owner visually inspects `/routine/official`, completes submit → approve → publish `Spring 2027 v1` on `/publications`, and checks signed-out `/public/routine` and `/public/routine/official` (AC-02, AC-03).
- [x] **T-05** Stop portal cleanly, take verified post-PUB-01 cold backup, run read-only pre-vs-post copy verification (AC-04–AC-06), record totals here, and present for owner acceptance and `--no-ff` merge into local `main`.
- [x] **T-06** Owner acceptance, then `--no-ff` merge into local `main` (updating `docs/PROJECT_BRIEF.md` and `docs/plans/LOCAL_DELIVERY_2026-10-26.md`).

## Verification record

**T-03 (AC-01), 25 December 2026.** Work was paused after T-02 for `DEP-01B3`; the owner resumed it with "Continue PUB-01". `main` (`dca0056`) was merged into this branch first.

- No Node process used the database. The live folder no longer matched the 16:56 post-ACC-01 backup file for file (the portal had been opened at 18:17-18:18), so D-1's fresh backup was taken: `pglite-summer-2026-pre-PUB-01-20261225-2118` (`1,446` files, `63,438,943` bytes, `10.1 s`), every file equal to its source, SHA-256 list beside it.
- Both backups were compared on temporary copies, since removed: `70` of `70` public tables hold identical rows, and there are `0` publication requests. The 18:18 opening changed no records.
- The compiled portal (built 20:05, no source file newer) runs on `http://localhost:3000` with the institutional folder. Signed out, `/public/routine` and `/public/routine/official` say "No published routine", and `/routine/official` and `/publications` lead to sign-in.

**T-04 (AC-02, AC-03), 25 December 2026.** The owner reviewed the draft ("Everything looks fine"), asked the agent to publish through the screens, and confirmed with "Publish now". The owner did every sign-in and set the password; the agent clicked in the owner's browser pane.

- **Approver account:** the `Department approver` account counted in `ACC-01` turned out to be a placeholder, not a person. At the owner's request, the owner's own Teacher account got a corrected email address and, after a separate yes ("Add the role"), the `Department approver` role. The placeholder account was not used and is still active.
- **Flow:** submitted 21:54 (`System administrator`), approved 22:12 and published 22:12 (`Teacher` + `Department approver`), contacts included (D-3). The portal reported "Version 1 published (183 classes, 184 advisory warning(s) acknowledged)".
- **Limit of the two-person check:** submitter and approver are different accounts of the same person, the owner, who was told this before approving. No second person reviewed `v1`.
- **Signed out:** `/public/routine` and `/public/routine/official` answer 200 with `Spring 2027` `v1`, no graduated batch, no unresolved note, no sideways overflow and no page error. The official package shows `50` mobiles (`34` teachers, `13` representatives, `3` query contacts) and `34` emails, as approved. The CSV downloads (it follows the selected day). `/publications` and `/access` lead to sign-in.
- Before this, the flow and the password setup were shown to the owner on throwaway copies of the pre-entry backup, since deleted.

**T-05 (AC-04 to AC-06), 25 December 2026.** Portal idle, then stopped (port `3000` free, `0` project processes). Backup `pglite-summer-2026-post-PUB-01-20261225-2213`: `1,447` files, `63,570,015` bytes, `7.8 s`, every file equal to its source, SHA-256 list beside it. Compared with the pre-entry backup on temporary copies, since removed:

- `61` of `70` public tables are identical, among them every planning, routine, contact and commitment table. The `9` others are the publication (`schedule_versions` +1, `routine_publication_requests` +1), the audit log (+8) and the account work above (`account_links`, `auth_account`, `auth_session`, `auth_user`, `portal_users`, `role_assignments`).
- `v1`: `published`, `schemaVersion` `6`, `183` meetings, `16` batches, `12` verified OD entries, `0` blockers, contacts enabled (`41` teachers, `16` representatives, `3` query contacts).
- Request: `published`, submitter and approver account IDs differ. New audit events, one each: `routine_request.submit`, `routine_request.approve`, `publish`, `user.details`, `user.role.grant`, `user.link.issue`, `user.password.set`, `user.activate`.
- `Summer 2026` is unchanged. Its `v1` row is a `draft` without a snapshot, so it was never published; F-6 and AC-05 above assumed otherwise.
- Privacy: no stored email, phone number, password hash or session token is in the verification output or in this change.

**Found, not changed here:** all `184` advisories are `capacity_unverified` (no confirmed number of students). The public page shows them to students as an unexplained warning mark on most classes and a count in the footer. Hiding both on public pages is a small separate display change; `v1` would not need republishing.

## Recovery

Published versions are immutable by design (`GOV-01A`, `BUG-25`). Once `v1` is published, any routine correction is made by editing the working draft and submitting, approving, and publishing `v2` (which supersedes `v1` without deleting history). Before `v1` is shared externally, if a full database rollback is ever needed, stop the portal and restore `.data/pglite-summer-2026` from the verified pre-entry cold backup (`pglite-summer-2026-post-ACC-01-20261225-1656`; requires separate owner go-ahead). Since T-03 the pre-entry backup to use is `pglite-summer-2026-pre-PUB-01-20261225-2118`.

## Handoff

T-01 to T-06 are done. The owner accepted ("Accept and merge", 25 December 2026) and `codex/pub-01` was merged `--no-ff` into local `main` (branch retained, not pushed). `Spring 2027 v1` is published; zero code or schema changes; the portal is stopped. Open for the owner: hide the advisory marks on public pages (its own session was started the same day); name the teacher of `BUS-3101` for batch 26, published as `TBA1`, in a `v2`; end the `Department approver` role of the owner's Teacher account or replace the placeholder approver with a real second person before `v2`.

Leave `next-env.d.ts`, `output/perf-01/verified-pglite.json`, and `output/perf-01/verified-postgresql.json` uncommitted; they were modified before this work.
