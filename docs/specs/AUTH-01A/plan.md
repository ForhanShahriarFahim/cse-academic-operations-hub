# AUTH-01A — Implementation plan

[Issue #1](https://github.com/ForhanShahriarFahim/cse-academic-operations-hub/issues/1) · Accepted and merged locally (`#1` stays open for `AUTH-01B`) · 18 December 2026, Asia/Dhaka

Branch `codex/auth-01a` from `main` (`b1c95c1`). [Specification and decisions](spec.md) · [Inspection record](verification.md) · [Desktop, phone and A4 sketches](mockups/index.html)

## Inspection and proposed approach

- **Additive idempotent migration `0036_public-contact-projection`** (`drizzle/0036_public-contact-projection.sql`, registered in `drizzle/meta/_journal.json`, mirrored in `src/db/schema.ts`):
  - `ALTER TABLE teachers ADD COLUMN IF NOT EXISTS publish_phone boolean NOT NULL DEFAULT true;`
  - `ALTER TABLE teachers ADD COLUMN IF NOT EXISTS publish_email boolean NOT NULL DEFAULT true;`
  - `ALTER TABLE class_representatives ADD COLUMN IF NOT EXISTS publish_phone boolean NOT NULL DEFAULT true;`
  - `ALTER TABLE department_contacts ADD COLUMN IF NOT EXISTS publish_phone boolean NOT NULL DEFAULT true;`
  - `ALTER TABLE routine_publication_requests ADD COLUMN IF NOT EXISTS include_public_contacts boolean NOT NULL DEFAULT true;`
  - Zero destructive DDL; existing rows safely inherit `true`; re-running migration is a no-op; institutional PGlite storage is never touched during development or verification.
- **Pure DB-free D-02 projector (`src/lib/public-contacts.ts` + `scripts/verify-public-contacts.ts`):**
  - Registered in `scripts/verify-db-free.ts`, `test:domain`, and `test:routine`.
  - Exports `PublicContactsProjection`, `PUBLIC_CONTACTS_POLICY_VERSION = "d-02-v1"`, `projectPublicContacts(...)`, `summarizePublicContacts(...)`, `redactedPublicContacts(...)`, and strict runtime validator `validatePublicContacts(...)`.
  - Enforces D-02 allowlist (scheduled named teachers only; `unresolved` and `vacancy`/`UT` excluded from named list; `vacancyCodes` extracted for footnote; active term CRs for published batches only; `routine_query` department contacts without email; `enabled: false` zeroes every phone/email).
- **Snapshot `schemaVersion: 6` & official package rendering:**
  - Update `src/lib/serialize.ts` (`PublicationSnapshotV3` -> `schemaVersion: 3 | 4 | 5 | 6`, optional `publicContacts?: PublicContactsProjection`; `buildSnapshot` writes `schemaVersion: 6` with `publicContacts`).
  - Update `schemaVersion` allowlist checks in `src/lib/public-routine.ts`, `src/lib/term-publication.ts`, `src/lib/batch-records.ts`, `src/lib/course-records.ts`, `src/lib/room-lifecycle.ts`.
  - Update `src/lib/term-publication.ts` (`frozenPublication`) and `src/lib/public-routine.ts` (`getPublicRoutineData`):
    - Legacy `v3 | v4 | v5` snapshots stay unconditionally redacted (`contactsRedacted = true`, all phones/emails null/blank).
    - `v6` snapshots project strictly validated `publicContacts` onto `metadata` (with `sourceReconciliations = []` and stripped `externalCommitments` notes/source).
  - Update `src/lib/official-routine-package.ts`, `src/lib/official-contacts-sheets.ts`, and `src/components/official-routine-package.tsx`:
    - Carry `publicContactsNote` (redacted notice when contacts are omitted) and `vacancyNote` (`UT = Upcoming Teacher (unassigned placeholder; contact the department coordinators below)` when `vacancyCodes.length > 0`).
    - Render absent/opted-out teacher mobile & email as `—`, unlisted CR as `Not listed` / `—`, query contacts without dangling `"Mobile "` when phone is null/empty.
    - Keep `scripts/verify-official-contacts.ts` and `scripts/verify-official-sheets.ts` accurate for the footnote/note height budget.
- **Per-contact opt-out & publication review controls:**
  - `src/lib/data.ts`, `src/lib/teacher-records.ts`, `src/lib/teacher-actions.ts`, `src/app/(portal)/teachers/[id]/edit/page.tsx` (and teacher form component): persist and audit `publishPhone` / `publishEmail` under `manage_teachers`.
  - `src/lib/publication-review-actions.ts`, `src/lib/publication-review-store.ts`, `src/lib/publication-review-data.ts`, `src/lib/routine-publication.ts`, `src/components/routine-request-panel.tsx`, `src/app/(portal)/publications/page.tsx`:
    - Thread `includePublicContacts` through `candidateFrom` → `buildSnapshot` → `contentFingerprint` → `submitRoutineRequestAction` → `decideRoutineRequestAction` → `publishRoutineRequestAction`.
    - Add audited `setPublicContactOptOutAction` (`manage_routine`, active-term guarded) for `class_representatives` and `department_contacts` opt-out toggles in a collapsible panel on `/publications`.
    - Display the **Public routine contacts (D-02)** summary on `/publications` for both submitter and separate approver.
- **Hardening (`SAFE-01` F-04), `/forbidden` polish & complete authorization safety suite:**
  - Update `src/lib/auth/audit.ts` so `auditedChange` accepts an optional pre-authorized `actor?: Actor` and wire callers where `actionActor` already authorized.
  - Upgrade `src/app/forbidden/page.tsx` to `GateLayout` with `SignOutButton` and `/public/routine` link.
  - Add `scripts/safety/auth-matrix.check.ts` and `scripts/safety/children/auth-matrix-scenarios.ts` (wired into `scripts/verify-safety.ts` on both PGlite and PostgreSQL 17.11):
    - Static completeness check over every `"use server"` export in `src/lib/` and every `route.ts` in `src/app/`.
    - Expired, revoked, tampered, suspended, disabled-method, unverified-Google, and ended/future-role session checks.
    - Local Better Auth OAuth gate (`validateUserInfo`, `methodForPath`, 503 unconfigured) + `safeReturnPath` hostile-URL checks.
    - Direct-call adversarial denial across every guarded mutation Server Action and every protected HTTP route handler (anonymous, expired/revoked/suspended, wrong role, wrong department, wrong teacher) asserting zero DB row writes.
    - Migration `0035 -> 0036` populated upgrade, D-02 `v5` redacted vs `v6` allowlist vs opt-out `v7` immutability, and PostgreSQL 17.11 first-admin bootstrap/recovery.
- **Compiled Edge review (`scripts/review-auth-01a.ts`, `--check` / `--serve`):**
  - Disposable PostgreSQL 17.11 server with all 7 roles + zero-role user + legacy `v5` snapshot + GOV-01A `v6`/`v7` D-02 publications; verifies sidebar nav & direct URL denials for all 7 roles + `/forbidden`, keyboard/mobile `/login` + `next` + `error=google` at `1440`/`390`/`320 px` (`0 px` overflow), `/public/routine` + `/public/routine/official` + A4 PDF + CSV parity + opt-out immutability, and `0` WCAG 2.1 A/AA `axe-core` violations.
- Consult installed Next.js 16 guides in `node_modules/next/dist/docs/` before editing App Router pages, Server Actions, or route handlers.

## Approval record

- **17 December 2026, owner:** `"finish the recommended task and go for the next task also."` Authorized pushing `RB-02D`, closing `#33`, updating `#16` (completed at `b1c95c1`), and starting T-01 (inspection and specification only) for **`AUTH-01A / #1`** on `codex/auth-01a`.
- **18 December 2026, owner:** `"Approve as recommended"`. D-1–D-6 in [spec.md](spec.md#owner-decisions) are approved as recommended, authorizing T-02–T-06 on `codex/auth-01a` (including additive idempotent migration `0036_public-contact-projection`). Local merge (T-07), remote GitHub push, `#1` closure (stays open for `AUTH-01B`), and institutional database migration (`0022`–`0036`) remain unauthorized until delivery inspection and acceptance.

## Tasks

- [x] T-01: Inspect auth core (`src/lib/auth/*`), public routine (`public-routine.ts`, `term-publication.ts`, `official-routine-package.ts`, `official-contacts-sheets.ts`), `serialize.ts`, `data.ts`, `seed-summer-2026.ts`, `forbidden/page.tsx`, all `"use server"` modules and 20 `route.ts` handlers, and GitHub `#1`. Create `codex/auth-01a` from `main` (`b1c95c1`) and propose `spec.md` (D-1–D-6, AC-01–AC-09), `plan.md`, `verification.md`, and `mockups/index.html`. (`0ea9770`)
- [x] T-02: Record and commit the owner's decisions on D-1–D-6 (`"Approve as recommended"`, 18 December 2026) and implementation authorization before any code or migration changes. Depends on T-01. (`7cde277`)
- [x] T-03: Add migration `0036_public-contact-projection`, update `src/db/schema.ts`, implement pure DB-free `src/lib/public-contacts.ts` and domain tests `scripts/verify-public-contacts.ts` (registered in `verify-db-free.ts`, `test:domain`, `test:routine`). Covers AC-01, AC-02. Depends on T-02. (`de23584`)
- [x] T-04: Implement snapshot `schemaVersion: 6`, `publicContacts` projection in `serialize.ts` / `public-routine.ts` / `term-publication.ts` / `batch-records.ts` / `course-records.ts` / `room-lifecycle.ts`, explicit absence & `UT` footnote rendering in `official-routine-package` / `official-contacts-sheets`, teacher opt-out UI (`/teachers/[id]/edit`), and `/publications` D-02 summary + CR/query opt-out controls (`setPublicContactOptOutAction`). Covers AC-03, AC-04. Depends on T-03. (`395db16`)
- [x] T-05: Fix `SAFE-01` F-04 in `src/lib/auth/audit.ts`, harden upfront auth gates in `extra-load-claim-actions.ts`, `certificate-actions.ts`, `certificate-bulk-actions.ts`, and `duty-actions.ts`, upgrade `src/app/forbidden/page.tsx` to `GateLayout` + `SignOutButton`, and implement both-adapter `AUTH-01A` safety group (`scripts/safety/auth-matrix.check.ts`, `children/auth-matrix-scenarios.ts`, `children/auth-unconfigured.ts`) covering static 150-action/20-route completeness, session lifecycle, local OAuth-gate & 503 unconfigured checks, direct-call zero-write denial matrix, migration `0035->0036`, and D-02 snapshot immutability. Covers AC-02, AC-03, AC-05, AC-06. Depends on T-04. (`208f993` + T-06 hardening/unconfigured check)
- [x] T-06: Add compiled Edge review script `scripts/review-auth-01a.ts` (`--check` / `--serve`), run full verification on disposable synthetic data (`tsc --noEmit`, `npm run lint`, all 41 `npm run test:domain` scripts, default Next.js 16.3.4 Turbopack `npm run build`, 12 affected safety groups passing on both PGlite and PostgreSQL 17.11 with pre-existing `GOV-01B` date-sensitive fixture & untouched older groups disclosed, and `scripts/review-auth-01a.ts --check` with 14 visually inspected desktop/phone/A4 PDF captures, 7-role + `/forbidden` navigation, CSV parity, and `0` axe violations), and record evidence + owner review path in [verification.md](verification.md). Covers AC-01–AC-08. Depends on T-05. (`4938064`)
- [x] T-07: Record actual owner acceptance (`"accept and merge"`, 18 December 2026) covering delivery `4938064` and merge `codex/auth-01a` into local `main` (`--no-ff`, branch retained; keeping GitHub issue `#1` **open** for `AUTH-01B`; no push or institutional migration). Depends on T-06 and owner acceptance.

## Verification and delivery

- Planning checks (T-01): relative links and anchors across edited docs, `git diff --check docs/`, and headless Edge render/overflow verification of `mockups/index.html` at `1440 px`, `390 px`, and `320 px` with visual inspection. Zero application code, schema, or database commands run in T-01.
- Implementation verification (T-06): disposable PGlite and disposable PostgreSQL 17.11 only; never open or migrate institutional storage (`.data/`); never run `db:reset` on institutional data; never push remotely without owner direction; keep `#1` open for `AUTH-01B`.

## Current checkpoint and exact handoff

- **Status:** **Accepted (`"accept and merge"`, 18 December 2026) and merged locally into `main`** (`codex/auth-01a` retained; `#1` remains open for external `AUTH-01B`).
- **Branch / base:** `codex/auth-01a` from `main` (`b1c95c1`), merged locally into `main` after acceptance commit. Three pre-existing unrelated unstaged working-tree edits (`next-env.d.ts`, `output/perf-01/verified-pglite.json`, `output/perf-01/verified-postgresql.json`) remain untouched and unstaged.
- **Completed tasks:** T-01 (`0ea9770`), T-02 (`7cde277`), T-03 (`de23584`), T-04 (`395db16`), T-05 (`208f993`), T-06 (`4938064`), T-07 (acceptance receipt & local merge into `main`).
- **Next action:** The next session starts from local `main`; the owner chooses the next bounded item (such as fixing the pre-existing date-sensitive `GOV-01B` test fixture `paidDate: "2026-12-15"`, an owner-requested GitHub synchronization pushing `AUTH-01A` and updating `#1`/`#16`, a separate backed-up owner-approved institutional migration `0022`–`0036`, or an external-gate item `AUTH-01B` / `RUT-03 / #3` / `DEP-01 / #19`), with inspection and specification only. Nothing new is authorized; nothing is pushed.
- **Remaining external gates (`AUTH-01B`, keeps `#1` open):** live Google OAuth sign-in/callback/sign-out with real credentials (D-01) and hosted PostgreSQL verification (`DEP-01 / #19`).
