# CON-02 — enter real Spring 2027 routine contacts

Combined specification, sole checklist, verification record and handoff.

Issue: none on GitHub yet. Operational execution of [CON-01](../CON-01/spec.md) D-7 and [TERM-01](../TERM-01/spec.md) pre-publication follow-up #2.
Status: **Accepted on 25 December 2026 ("Accept and merge.") and merged into local `main`; nothing pushed.** Zero code or schema changes; nothing published.
Updated: 25 December 2026 (Asia/Dhaka)
Branch / base: `codex/con-02` from `main` (`cac562f`); one checkout/writer, no additional worktrees.

## Authorization

On 25 December 2026, asked which next task to start after `FIX-04` and `TERM-01` merged to `main`, the owner chose **Prepare Spring 2027 for publication**, narrowed the session scope to **Routine contacts — CRs and department query contacts (`/routine/contacts`)**, and chose **Write a short operational spec/checklist first, then guide me step by step on the portal screens**.

This authorizes T-01 (inspection and specification on `codex/con-02`) only. It does not authorize opening `.data/`, starting the portal, taking backups, changing code, publishing, merging, or pushing.

The same day, asked "Do you approve D-1–D-5 as written (so I can commit the approved spec and proceed with T-03)?", the owner answered **"1. Approved"**. That approves D-1–D-5 and authorizes committing this spec (T-02) and carrying out T-03–T-05 (pre-entry backup verification, starting the local portal for owner screen entry, post-entry cold backup, and read-only copy verification). It does not authorize code changes, publishing, merging, or pushing.

## Problem

Under [TERM-01](../TERM-01/spec.md), `Spring 2027` (`active`) starts with `0` class representatives and `0` department query contacts because contacts are intentionally never carried over silently ([CON-01](../CON-01/spec.md) D-2). Until the real contacts are reviewed and saved:

- the last page of the draft official routine prints `"Not listed"` for all `16` active batches and lists no query contacts, and
- **Publications** warns both the submitter and the approver about missing representatives and query contacts.

## Inspected facts (25 December 2026)

Taken from code, prior specifications, and read-only file metadata only. `.data/pglite-summer-2026` was not opened.

| ID | Finding | Evidence |
|---|---|---|
| **F-1** | **`.data/pglite-summer-2026` matches today's 14:37 cold backup to the exact byte.** `.data/pglite-summer-2026` holds `1,445` files (`63,422,504` bytes). `F:\AI\backups\academic-operations-portal\pglite-summer-2026-post-spring-2027-prep-20261225-1437` holds the same `1,445` files (`63,422,504` bytes) with its SHA-256 manifest (`271,822` bytes), newer than `post-TERM-01-T07-20261225-1237` (`1,446` files, `63,348,831` bytes). | Read-only directory stat |
| **F-2** | **Screen and permissions are ready on `main`.** `/routine/contacts` requires `manage_routine` and `view_private_contacts` and links back to `/publications` and `/teachers`. | `src/app/(portal)/routine/contacts/page.tsx` |
| **F-3** | **One-click fill-in from `Summer 2026` writes nothing until **Save contacts**.** `RoutineContactsForm` provides **Fill in empty rows from Summer 2026**, populating empty continuing-batch rows (`13` of `16` active batches; `HSC-30B`, `DIPLOMA-24B`, and `DIPLOMA-23B` remain empty unless entered) and the `3` query contacts into browser state only. | `src/components/routine-contacts-form.tsx` |
| **F-4** | **Per-person mobile consent stays enforced (`CON-01` D-3 / `D-02`).** Filled-in people keep their earlier **Print mobile** setting. Adding a new person or editing/replacing a name (including spelling fixes) automatically clears **Print mobile** so a mobile is printed only when explicitly ticked. Unticked mobiles stay hidden on both `/routine/official` and any future published routine. | `src/components/routine-contacts-form.tsx`, [CON-01](../CON-01/spec.md) |
| **F-5** | **Validation and audit privacy rules.** A representative name needs no mobile, but a mobile needs a name; a query contact needs Name, Role, and Mobile. Mobiles accept digits, spaces, `+`, and `-` (up to `30` characters). Clearing a representative name removes the row so the sheet prints `"Not listed"`. Audit events record names and that a mobile changed, never the number itself. | `src/lib/routine-contacts.ts`, [CON-01](../CON-01/spec.md) D-6 |
| **F-6** | **No code or schema changes are needed.** All required screens, draft print redaction, and Publications warnings already exist on `main`. | `CON-01`, `FIX-02`, `FIX-03` |

## Decisions for the owner

| ID | Recommended rule | Alternative |
|---|---|---|
| **D-1** | **Verify today's 14:37 cold backup before opening the portal.** With the portal stopped, confirm `pglite-summer-2026-post-spring-2027-prep-20261225-1437` matches `.data/pglite-summer-2026` and its SHA-256 manifest; if any file differs, take a fresh `pglite-summer-2026-pre-CON-02-<timestamp>` cold backup first. | Always take a new pre-CON-02 cold backup even if 14:37 matches byte-for-byte |
| **D-2** | **You enter and save all real contacts yourself on the portal's screen (`/routine/contacts`).** Consistent with `TERM-01` D-4: your account is recorded in the audit history, every consent tick and validation rule runs live, and no script writes to `.data/`. | — |
| **D-3** | **Never invent contacts and keep real personal details out of Git and logs.** Leave unconfirmed batches blank (`"Not listed"`), keep **Print mobile** unticked unless the person agreed (`CON-01` D-3), and record totals only (never names, phone numbers, or emails) in verification output and this document. | — |
| **D-4** | **Take a verified post-CON-02 cold backup and verify counts on a temporary copy.** After you save and inspect `/routine/official` and `/publications`, stop the portal cleanly, create `pglite-summer-2026-post-CON-02-<timestamp>` with its SHA-256 manifest, and run a read-only count/integrity check on a disposable copy (deleted afterwards) confirming `Summer 2026` contacts are untouched, `Spring 2027` totals match, `0` blocking conflicts remain, and `0` private values appear in output. | Skip the post-entry backup and keep only the 14:37 backup (not recommended: changes since 14:37 would not be backed up) |
| **D-5** | **Keep other pre-publication items out of scope for this task.** Step 11 (`SI`, `AS`, `MNI`, `HUH` groups and `BUS-3101` teacher), reviewing the `12` pending other-department reservations (`/od`), creating the second approver account (`/access/new`), and submitting/approving/publishing `Spring 2027` each remain separate steps with their own go-aheads. | — |

**Out of scope:** code or migration changes (`src/`, `drizzle/`), teacher directory edits (unless you choose to inspect a teacher's own page separately), Step 11 class groups/meetings, `/od` verification, `/access/new` approver creation, routine submission/approval/publication, GitHub push.

## Step-by-step screen guide

1. **Pre-entry check (agent, portal stopped):** verify no portal process is running and confirm `pglite-summer-2026-post-spring-2027-prep-20261225-1437` matches `.data/pglite-summer-2026` (or take a fresh cold backup if anything changed). Then start the portal on `http://localhost:3000`.
2. **Open Routine contacts:** sign in at `http://localhost:3000` and open **Publications → Routine contacts** (`http://localhost:3000/routine/contacts`).
3. **Fill in from Summer 2026:** click **Fill in empty rows from Summer 2026** and verify the status banner says nothing is saved yet.
4. **Review Class representatives (`16` active batches):**
   - Check each carried-over HSC and Diploma batch name and mobile.
   - Enter confirmed representatives for `HSC-30B`, `DIPLOMA-24B`, and `DIPLOMA-23B` (or leave blank to print `"Not listed"`).
   - Tick **Print mobile** only for people who agreed (remember: editing a name clears its tick).
5. **Review Contacts for any query:**
   - Check the carried-over query contacts (Name, Role, Mobile, order via ↑ / **Remove** / **Add a contact**), including confirming the Head's mobile number if it differed in Summer 2026 ([question sheet §4](../RUT-03/question-sheet.html)).
   - Tick **Print mobile** only for agreed numbers.
6. **Save:** click **Save contacts** and check the confirmation message and summary count (`X of 16 batches have a representative · Y query contacts`).
7. **Inspect draft output:**
   - Open **Routine → Official package** (`http://localhost:3000/routine/official`) and check the last page (and **Print / PDF** preview) to confirm all `16` active batches appear in order, blank batches read `"Not listed"`, unticked mobiles read `"—"`, no graduated batch appears, and query contacts appear in the chosen order.
   - Open **Publications** (`http://localhost:3000/publications`) to confirm the contact counts and any remaining missing-CR warning match what you entered. (Do **not** submit or publish yet.)
8. **Backup & verify (agent, portal stopped):** stop the portal cleanly, take cold backup `pglite-summer-2026-post-CON-02-<timestamp>` with SHA-256 verification, and run a read-only count/privacy check on a temporary copy of that backup.

## Acceptance criteria

| ID | Criterion | Evidence |
|---|---|---|
| AC-01 | Portal is confirmed stopped and the pre-entry cold backup matches `.data/pglite-summer-2026` and its SHA-256 manifest before the portal starts. | Verification command output |
| AC-02 | Owner enters and saves `Spring 2027` contacts on `/routine/contacts` via the portal UI, with zero changes to `src/` or `drizzle/`. | Owner confirmation; `git diff` |
| AC-03 | Draft `/routine/official` and `/publications` match the saved contacts (all `16` active batches in order, `"Not listed"` for blanks, unticked mobiles hidden, accurate query contact order and Publications counts/warnings). | Owner inspection |
| AC-04 | After stopping the portal cleanly, cold backup `pglite-summer-2026-post-CON-02-<timestamp>` matches `.data/pglite-summer-2026` and its SHA-256 manifest. | Backup script output |
| AC-05 | Read-only verification on a temporary copy of the post-entry backup confirms `Summer 2026` (`completed`, `16` CRs, `3` dept contacts) is unchanged, `Spring 2027` (`active`) holds the expected counts of CRs, query contacts, and `publish_phone` flags, and `0` blocking conflicts remain; the temporary copy is removed afterwards. | Copy-verification script output |
| AC-06 | Zero stored names, phone numbers, or email addresses appear in verification output or Git. | Automated privacy check & diff check |

## Checklist

- [x] **T-01** Inspect `/routine/contacts`, backup baseline, and write this specification (`docs/specs/CON-02/spec.md`) on `codex/con-02`.
- [x] **T-02** Owner approves D-1–D-5 (`"1. Approved"`, 25 December 2026); record approval and commit this specification.
- [x] **T-03** Confirm portal stopped, verify pre-entry cold backup against `.data/` (or take fresh cold backup), and start portal for screen entry (AC-01).
- [x] **T-04** Owner enters and saves `Spring 2027` contacts on `/routine/contacts` and inspects `/routine/official` and `/publications` (AC-02, AC-03).
- [x] **T-05** Stop portal cleanly, take verified post-entry cold backup, run read-only copy verification (AC-04–AC-06), record totals here, and present for owner acceptance and `--no-ff` merge into local `main`.
- [x] **T-06** Owner acceptance (`"Accept and merge."`, 25 December 2026), then `--no-ff` merge into local `main` (and update `docs/PROJECT_BRIEF.md` and `docs/plans/LOCAL_DELIVERY_2026-10-26.md`).

## Verification (25 December 2026)

Zero changes to `src/` or `drizzle/`. Every verification query ran read-only against a private temporary copy of the verified post-entry backup, which was removed afterwards while `.data/pglite-summer-2026` remained unchanged.

| ID | Result | Evidence |
|---|---|---|
| AC-01 | Pass | Confirmed `0` portal processes and port `3000` free. Verified all `1,445` files (`63,422,504` bytes) in `pglite-summer-2026-post-spring-2027-prep-20261225-1437` against both its SHA-256 manifest (`DB6D6B90…48A323A4`, `0` differences) and `.data/pglite-summer-2026` (`0` differences). Started compiled portal (`npm start`, `/api/health` returned `{"ok":true,"status":"ready"}`). |
| AC-02 | Pass | Owner used `/routine/contacts` on `http://localhost:3000` to fill in from `Summer 2026`, review/enter the contacts, and click **Save contacts**. Zero code or schema changes (`git diff --stat` touches documentation only). |
| AC-03 | Pass | Owner inspected `/routine/official` and `/publications` and confirmed all `16` active batches and both pages look right. |
| AC-04 | Pass | Stopped portal cleanly (`0` portal processes, port `3000` free). `rehearse-move.ts backup --portal-stopped` created `F:\AI\backups\academic-operations-portal\pglite-summer-2026-post-CON-02-20261225-1458` (`1,446` files, `63,422,559` bytes, `10.4 s`, every file equal to source and SHA-256 manifest verified, source unchanged). |
| AC-05 | Pass | Read-only copy verification of `pglite-summer-2026-post-CON-02-20261225-1458`: `Summer 2026` (`id: 1`, `completed`) intact (`16` placements, `156` offerings, `152` groups, `183` meetings, `16` CR rows / `15` named / `15` with phone & `publish_phone`, `3` query contacts / `3` `publish_phone`); `Spring 2027` (`id: 34`, `active`) holds `16` placements, `156` offerings, `152` groups, `183` meetings, `0` versions, `0` open requests, **`16` named class representatives** (`0` missing batches, `13` with phone & `publish_phone`), **`3` query contacts** (`3` `publish_phone`), **`19` `routine_contact.add` audit events** (`0` stored phones in audit payloads), and **`0` blocking conflicts** (`184` warnings). Temporary copy removed and `.data` unchanged. |
| AC-06 | Pass | Automated privacy check found `0` of `160` stored private values in verification output; no real names, phone numbers, or emails are recorded in Git. |

## Recovery

Because nothing is published in this task, any contact edit can be corrected directly on `/routine/contacts`. If a full database rollback is ever needed, stop the portal and restore `.data/pglite-summer-2026` from the verified pre-entry cold backup (requires separate owner go-ahead).

## Handoff

On 25 December 2026, asked "Do you accept CON-02 so I can merge `codex/con-02` into local `main` and update the project brief and delivery plan?", the owner replied **"Accept and merge."** All 6 acceptance criteria (AC-01–AC-06) pass; zero code or schema changes; `.data/pglite-summer-2026` is backed up at `pglite-summer-2026-post-CON-02-20261225-1458` and the portal is stopped cleanly. `codex/con-02` is merged `--no-ff` into local `main` (branch retained; nothing pushed or published).

**Next:** the owner starts the next session from local `main` — e.g., remaining `Spring 2027` pre-publication items (reviewing/verifying the `12` pending other-department reservations on `/od`, creating the second approver account on `/access/new`, then submitting/approving/publishing `Spring 2027 v1`), `DEP-01B` (#19 staging), or `AUTH-01B` (#1 live Google OAuth).

Leave `next-env.d.ts`, `output/perf-01/verified-pglite.json`, and `output/perf-01/verified-postgresql.json` uncommitted; they were modified before this work.
