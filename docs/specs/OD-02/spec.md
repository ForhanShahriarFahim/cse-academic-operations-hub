# OD-02 — review real Spring 2027 other-department reservations

Combined specification, sole checklist, verification record and handoff.

Issue: none on GitHub yet. Operational execution of [OD-01B](../OD-01B/spec.md) D-3 and [TERM-01](../TERM-01/spec.md) D-5.
Status: **Accepted on 25 December 2026 ("Accept and merge into local main (no push)") and merged into local `main`; nothing pushed.** Zero code or schema changes; nothing published.
Updated: 25 December 2026 (Asia/Dhaka)
Branch / base: `codex/od-02` from `main` (`9c0bd94`); one checkout/writer, no additional worktrees.

## Authorization

On 25 December 2026, asked which bounded task to start next from local `main` (`9c0bd94`) after `CON-02` merged, the owner chose **Review the 12 pending other-department reservations (`/od`)**.

This authorizes T-01 (inspection and specification on `codex/od-02`) only. It does not authorize opening `.data/`, starting the portal, taking backups, changing code, publishing, merging, or pushing.

The same day, asked "Do you approve OD-02 decisions D-1–D-5 so I can commit the approved spec (T-02) and proceed with T-03?", the owner answered **"Approve D-1–D-5 as written — commit spec and start T-03 (verify backup & start portal)"**. That approves D-1–D-5 and authorizes committing this spec (T-02) and carrying out T-03–T-05 (pre-entry backup verification, starting the local portal for owner screen review, post-entry cold backup, and read-only copy verification). It does not authorize code changes, publishing, merging, or pushing.

## Problem

During [TERM-01](../TERM-01/spec.md) (D-5), all `12` active other-department room reservations from `Summer 2026` were carried forward into `Spring 2027` (`active`) as **Pending** so no CSE class could silently double-book a reserved room before confirmation. Under [OD-01B](../OD-01B/spec.md) D-3 and `src/lib/serialize.ts`:

- **Pending** reservations still block their known rooms/teachers in draft planning and appear in the draft preview (`/routine/official`),
- **only `Verified` active reservations** (without drifted group links) are included in the published **OD** row when a routine version is published, and
- any carried-over reservation that no longer applies in `Spring 2027` continues occupying its CSE room/teacher in draft planning until **Archived**.

Before `Spring 2027 v1` can be submitted and published, each of the `12` carried-over reservations needs an explicit owner decision on `/od` — **Verify**, **Edit** (then **Verify**), **Archive**, or intentionally leave **Pending** — plus any new `Spring 2027` reservation recorded if needed.

## Inspected facts (25 December 2026)

Taken from code, prior specifications, and read-only file metadata only. `.data/pglite-summer-2026` was not opened.

| ID | Finding | Evidence |
|---|---|---|
| **F-1** | **`.data/pglite-summer-2026` matches today's 14:58 post-CON-02 cold backup to the exact byte.** `.data/pglite-summer-2026` holds `1,446` files (`63,422,559` bytes). `F:\AI\backups\academic-operations-portal\pglite-summer-2026-post-CON-02-20261225-1458` holds the same `1,446` files (`63,422,559` bytes) with its SHA-256 manifest (`257,552` bytes). | Read-only directory stat |
| **F-2** | **Screen and permissions are ready on `main`.** `/od` requires `manage_external_commitments`, filters by State / Verification / What is committed / Search, and shows live summary counts (`active`, `pending`, `verified`, `unresolved notes`, `archived`). | `src/app/(portal)/od/page.tsx` |
| **F-3** | **Per-record lifecycle actions are guarded, audited, and revision-checked.** Each pending row offers **Verify** (requires a 1–300 character confirmation note), **More ▾ → Edit** (changing planning facts keeps/returns status to `Pending`), **More ▾ → Archive** (requires a 1–300 character reason; stops blocking rooms/teachers and leaves future publications while keeping history and allowing **Reactivate**), and **More ▾ → History**. For carried records, **Verify** rechecks live teacher/room active status and room maintenance automatically. | `src/components/od/commitment-row-actions.tsx`, `src/lib/commitment-actions.ts` |
| **F-4** | **Published OD row includes only `Verified` active standalone commitments.** `buildSnapshot` filters `externalCommitments` to `verificationStatus === "verified" && !item.linkNeedsReview` (and omits internal `source`/`notes`). Leaving a reservation `Pending` keeps it blocking in draft planning while omitting it from any published routine. | `src/lib/serialize.ts`, `src/lib/routine-sources.ts` |
| **F-5** | **Conflict and publication impact can be checked live without publishing.** Editing or verifying a reservation immediately reflects in `/conflicts` (blocking conflicts and warnings), `/routine/official` (draft OD row), and `/publications` (working draft blocker/warning counts). | `src/lib/conflicts.ts`, `src/app/(portal)/publications/page.tsx` |
| **F-6** | **No code or schema changes are needed.** All required `/od` screens, carry provenance, lifecycle dialogs, audit trails, and snapshot filters already exist on `main`. | `OD-01A`, `OD-01B`, `AUDIT-02` |

## Decisions for the owner

| ID | Recommended rule | Alternative |
|---|---|---|
| **D-1** | **Verify today's 14:58 post-CON-02 cold backup before opening the portal.** With the portal stopped, confirm `pglite-summer-2026-post-CON-02-20261225-1458` matches `.data/pglite-summer-2026` and its SHA-256 manifest; if any file differs, take a fresh `pglite-summer-2026-pre-OD-02-<timestamp>` cold backup first. | Always take a new pre-OD-02 cold backup even if 14:58 matches byte-for-byte |
| **D-2** | **You review and act on all reservations yourself on the portal's screen (`/od`).** Consistent with `TERM-01` D-4 and `CON-02` D-2: your account is recorded on every `external.verify` / `external.edit` / `external.archive` / `external.create` audit event, live room/maintenance checks run on every write, and no script writes to `.data/`. | — |
| **D-3** | **Never invent confirmations; keep private details out of Git and logs.** Verify only reservations actually confirmed for `Spring 2027` (with a concise factual confirmation note), archive reservations that ended (with a concise reason), leave genuinely unconfirmed ones `Pending` if any, and record totals/status counts only (never names, phone numbers, emails, or free-text notes) in verification output and this document. | — |
| **D-4** | **Take a verified post-OD-02 cold backup and verify counts on a temporary copy.** After you finish on `/od` and inspect `/conflicts` and `/routine/official`, stop the portal cleanly, create `pglite-summer-2026-post-OD-02-<timestamp>` with its SHA-256 manifest, and run a read-only count/integrity check on a disposable copy (deleted afterwards) confirming `Summer 2026` commitments are untouched (`12`), `Spring 2027` counts match (`active`/`verified`/`pending`/`archived`, audit events, `152` groups, `183` meetings, `16` CRs, `3` query contacts), `0` blocking conflicts remain, and `0` private values appear in output. | Skip the post-entry backup and keep only the 14:58 backup (not recommended) |
| **D-5** | **Keep other pre-publication items out of scope for this task.** Creating the second approver account (`/access/new`) and submitting/approving/publishing `Spring 2027 v1` (`/publications`) remain separate steps with their own go-aheads. | — |

**Out of scope:** code or migration changes (`src/`, `drizzle/`), `/access/new` approver creation, routine submission/approval/publication, GitHub push.

## Step-by-step screen guide

1. **Pre-entry check (agent, portal stopped):** verify no portal process is running and confirm `pglite-summer-2026-post-CON-02-20261225-1458` matches `.data/pglite-summer-2026` (or take a fresh cold backup if anything changed). Then start the compiled portal on `http://localhost:3000`.
2. **Open Cross-department commitments:** sign in at `http://localhost:3000` and open **Cross-department** (`http://localhost:3000/od`). Confirm the summary shows `12 active · 12 pending · 0 verified · 0 unresolved notes · 0 archived`.
3. **Review each of the `12` carried-over reservations:**
   - **Still applies as-is in Spring 2027:** click **Verify**, enter how it was confirmed (1–300 chars), and click **Mark verified**.
   - **Applies with changes (room, day, time, teacher, or effective dates):** click **More ▾ → Edit**, update the facts and save (it stays `Pending`), then click **Verify** and confirm.
   - **No longer applies in Spring 2027:** click **More ▾ → Archive**, enter a concise reason, and click **Archive commitment** (it stops blocking the room/teacher and leaves future publications).
   - **Still awaiting counterpart confirmation:** leave as **Pending** (keeps blocking in draft planning; excluded from published OD row until verified).
   - **New Spring 2027 reservation (if any):** click **Record commitment** (`/od/new`), save as `Pending`, then **Verify** once confirmed.
4. **Check impact (without publishing):**
   - Open **Validation** (`http://localhost:3000/conflicts`) and confirm **`0` blocking conflicts** remain (and review any warning changes if a reservation was edited or added).
   - Open **Routine → Official package** (`http://localhost:3000/routine/official`) and confirm the **OD** rows reflect your verified/active reservations cleanly.
   - Do **not** submit or publish `Spring 2027` yet.
5. **Backup & verify (agent, portal stopped):** stop the portal cleanly, take cold backup `pglite-summer-2026-post-OD-02-<timestamp>` with SHA-256 verification, and run a read-only count/privacy check on a temporary copy of that backup.

## Acceptance criteria

| ID | Criterion | Evidence |
|---|---|---|
| AC-01 | Portal is confirmed stopped and the pre-entry cold backup matches `.data/pglite-summer-2026` and its SHA-256 manifest before the portal starts. | Verification command output |
| AC-02 | Owner reviews and updates `Spring 2027` reservations on `/od` via the portal UI, with zero changes to `src/` or `drizzle/`. | Owner confirmation; `git diff` |
| AC-03 | `/conflicts` shows `0` blocking conflicts and draft `/routine/official` OD rows match the owner's decisions. | Owner inspection |
| AC-04 | After stopping the portal cleanly, cold backup `pglite-summer-2026-post-OD-02-<timestamp>` matches `.data/pglite-summer-2026` and its SHA-256 manifest. | Backup script output |
| AC-05 | Read-only verification on a temporary copy of the post-entry backup confirms `Summer 2026` (`completed`, `12` commitments) is unchanged, `Spring 2027` (`active`) holds the expected commitment counts (`verified`, `pending`, `archived`) and audit events alongside intact routine/contact counts (`152` groups, `183` meetings, `16` CRs, `3` query contacts) and `0` blocking conflicts; the temporary copy is removed afterwards. | Copy-verification script output |
| AC-06 | Zero stored names, phone numbers, email addresses, or free-text confirmation/archive notes appear in verification output or Git. | Automated privacy check & diff check |

## Checklist

- [x] **T-01** Inspect `/od`, snapshot/conflict rules, backup baseline, and write this specification (`docs/specs/OD-02/spec.md`) on `codex/od-02`.
- [x] **T-02** Owner approves D-1–D-5 (`"Approve D-1–D-5 as written"`, 25 December 2026); record approval and commit this specification.
- [x] **T-03** Confirm portal stopped, verify pre-entry cold backup against `.data/` (or take fresh cold backup), and start portal for screen review (AC-01).
- [x] **T-04** Owner reviews/verifies/edits/archives `Spring 2027` reservations on `/od` and checks `/conflicts` (AC-02, AC-03).
- [x] **T-05** Stop portal cleanly, take verified post-OD-02 cold backup, run read-only copy verification (AC-04–AC-06), record totals here, and present for owner acceptance and `--no-ff` merge into local `main`.
- [x] **T-06** Owner acceptance (`"Accept and merge into local main (no push)"`, 25 December 2026), then `--no-ff` merge into local `main` (and update `docs/PROJECT_BRIEF.md` and `docs/plans/LOCAL_DELIVERY_2026-10-26.md`).

## Verification (25 December 2026)

Zero changes to `src/` or `drizzle/`. Every verification query and schedule/snapshot check ran read-only against a private temporary copy of the verified post-entry backup, which was removed afterwards while `.data/pglite-summer-2026` remained unchanged.

| ID | Result | Evidence |
|---|---|---|
| AC-01 | Pass | Confirmed `0` portal processes and port `3000` free. Verified all `1,446` files (`63,422,559` bytes) in `pglite-summer-2026-post-CON-02-20261225-1458` against both its SHA-256 manifest (`AD3C0E09…0240039A`, `0` differences) and `.data/pglite-summer-2026` (`0` differences). Started compiled portal (`npm start`, `/api/health` returned `{"ok":true,"status":"ready"}`). |
| AC-02 | Pass | Owner used `/od` and `/od/new` on `http://localhost:3000` to verify all `12` carried-over reservations and record `1` pending unresolved placeholder note (`12` `external.verify` and `1` `external.create` audit events). Zero code or schema changes (`git diff --stat main..HEAD` touches `docs/specs/OD-02/spec.md` only). |
| AC-03 | Pass (with visual note) | Owner checked `/conflicts` and confirmed `0` blocking conflicts, `184` warnings, and `0` scheduling gaps. Copy verification with `analyzeSchedule` and `buildSnapshot` confirmed `0` blockers, `184` warnings, `13` draft active externals, and `12` publish-eligible verified OD reservations (`1` unresolved note excluded from published OD rows). Owner chose to proceed directly to backup without reporting a separate `/routine/official` pass; the OD rows can be visually checked during `Spring 2027 v1` pre-publication review. |
| AC-04 | Pass | Stopped portal cleanly (`0` portal processes, port `3000` free). `rehearse-move.ts backup --portal-stopped` created `F:\AI\backups\academic-operations-portal\pglite-summer-2026-post-OD-02-20261225-1559` (`1,446` files, `63,438,943` bytes, `18.1 s`, every file equal to source and SHA-256 manifest verified, source unchanged). |
| AC-05 | Pass | Read-only copy verification of `pglite-summer-2026-post-OD-02-20261225-1559` (`1,446` files verified against manifest): `Summer 2026` (`id: 1`, `completed`) intact (`16` placements, `156` offerings, `152` groups, `183` meetings, `1` version, `0` open requests, `16` CR rows / `15` named, `3` query contacts, `12` active verified commitments); `Spring 2027` (`id: 34`, `active`) holds `16` placements, `156` offerings, `152` groups, `183` meetings, `0` versions, `0` open requests, `16` named CRs, `3` query contacts, **`13` active commitments** (`12` carried-over `room_reservation` rows now **`Verified`**, `1` manual `unresolved_note` row `Pending`, `0` archived, `0` linked), `12` `external.verify` + `1` `external.create` + `12` `external.carry` audit events, `12` publish-eligible OD entries, and **`0` blocking conflicts** (`184` warnings). Temporary copy removed (`tempCopyRemoved: true`) and `.data/pglite-summer-2026` unchanged (`liveUnchanged: true`). |
| AC-06 | Pass | Automated privacy check verified `0` of `164` stored private values (teacher/CR/contact/user fields and all commitment notes/verification notes/archive reasons) appeared in verification output; no real names, phone numbers, emails, or notes are recorded in Git. |

## Recovery

Because nothing is published in this task, every `/od` lifecycle action is reversible directly on the screen (**Return to pending**, **Reactivate**, or **Edit**). If a full database rollback is ever needed, stop the portal and restore `.data/pglite-summer-2026` from the verified pre-entry cold backup (requires separate owner go-ahead).

## Handoff

On 25 December 2026, asked "Do you accept OD-02 so I can merge `codex/od-02` into local `main` and update the project brief and delivery plan?", the owner replied **"Accept and merge into local main (no push)"**. All 6 acceptance criteria (AC-01–AC-06) pass (with the `/routine/official` visual check noted for `Spring 2027 v1` pre-publication review); zero code or schema changes; `.data/pglite-summer-2026` is backed up at `pglite-summer-2026-post-OD-02-20261225-1559` and the portal is stopped cleanly. `codex/od-02` is merged `--no-ff` into local `main` (branch retained; nothing pushed or published).

**Next:** the owner starts the next session from local `main` — e.g., creating the second approver account on `/access/new` (`GOV-01A` D-2), then visually inspecting `/routine/official` and submitting/approving/publishing `Spring 2027 v1` (`/publications`), or choosing `DEP-01B` (#19 staging) or `AUTH-01B` (#1 live Google OAuth).

Leave `next-env.d.ts`, `output/perf-01/verified-pglite.json`, and `output/perf-01/verified-postgresql.json` uncommitted; they were modified before this work.
