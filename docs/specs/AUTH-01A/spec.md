# AUTH-01A — Source-bounded public contacts, adversarial authorization & session verification, and role-aware shell checks

[Issue #1](https://github.com/ForhanShahriarFahim/cse-academic-operations-hub/issues/1) · Approved (D-1–D-6 as recommended, 18 December 2026) · 18 December 2026, Asia/Dhaka

[Implementation plan](plan.md) · [Inspection record](verification.md) · [Desktop, phone and A4 sketches](mockups/index.html) · Institutional decisions: [D-01 & D-02](../../decisions/INSTITUTIONAL_DECISIONS.md#d-01--first-administrator) · Source transcription: [Summer 2026 v1.6 §4–§6](../../source/CSE_SUMMER_2026_ROUTINE_V1_6.md#section-4-list-of-teachers) · Delivery sequence: [External gates](../../plans/LOCAL_DELIVERY_2026-10-26.md)

**AUTH-01A** is the locally deliverable and locally verifiable slice of [issue #1 (`AUTH-01`)](https://github.com/ForhanShahriarFahim/cse-academic-operations-hub/issues/1). Core sign-in, roles, password accounts (`AUTH-02 / #36`), and server guards are already merged on `main`, but `#1` explicitly stays open until five remaining gates are satisfied. AUTH-01A delivers every requirement that can be built and verified without external OAuth credentials or hosted production infrastructure: the approved **D-02 source-bounded public contact projection** (with per-contact opt-outs, explicit absence/placeholder handling, and immutable snapshot versioning), a **complete static-guarded adversarial session and direct-call mutation/route authorization matrix** on both PGlite and local PostgreSQL 17.11 (including SAFE-01 Finding F-04 hardening and local Better Auth OAuth-gate/return-URL verification), a polished **`/forbidden`** gate screen, and a **compiled Edge 7-role navigation, keyboard/mobile (`1440`/`390`/`320 px`), and A4 PDF/CSV accessibility review**. **Issue `#1` remains open** after AUTH-01A strictly for **`AUTH-01B`** (live Google OAuth callback/sign-in/out with real credentials + hosted PostgreSQL verification under `DEP-01 / #19`).

## Problem and inspected baseline

Inspected on branch `codex/auth-01a` from `main` (`b1c95c1`, immediately after pushing `RB-02D`, closing `#33`, and reading GitHub `#1` on 17 December 2026).

- **Public routine contacts remain unconditionally redacted (`D-02` unimplemented).**
  - `src/lib/public-routine.ts` (`publicMetadata`) and `src/lib/term-publication.ts` (`frozenPublication`) strip every teacher `phone`/`email`, every class representative `phone`, and every query contact `phone`/`email` on `/public/routine/official`.
  - `src/lib/official-routine-package.ts:59` filters teachers only by `status !== "unresolved"`, which still passes `UT` (`status === "vacancy"`) into the numbered Teachers table as if it were a named person — conflicting with [D-02](../../decisions/INSTITUTIONAL_DECISIONS.md#d-02--public-contact-scope) (*"`UT` is an upcoming-teacher placeholder, not a named person. Render absence explicitly, not as invented data"*) and `#1` (*"exclude unrelated directories/drafts/absent fields/placeholder identities"*).
  - `src/components/official-routine-package.tsx:233,250,261` renders absent teacher emails and absent CR phones as blank strings (`""`) instead of explicit absence (`—`), and renders `"Mobile "` with a dangling blank when query contact phones are empty/redacted.
  - `src/lib/data.ts:487` places all rows of `teachers` (including unscheduled or inactive directory rows) into `publicationMetadata.teachers`, and there are no per-contact opt-out flags on `teachers`, `class_representatives`, or `department_contacts`, nor any approval-time toggle/summary on `/publications` so a separate approver (`GOV-01A`) can verify which contacts will be published.
- **Adversarial direct-call authorization coverage lags behind codebase growth.**
  - `SAFE-01` (`scripts/safety/audit.check.ts`) verified 5 representative mutation categories, and `AUTH-02` (`scripts/safety/auth.check.ts`) verified 30 account-action denials plus suspension/lockout/role-date bounds.
  - Static inspection on `b1c95c1` shows **27 `"use server"` modules (~130 exported Server Actions)** under `src/lib/` and **20 HTTP `route.ts` handlers** under `src/app/` (17 internal protected routes + `/public/routine/export`, `/api/health`, `/api/auth/[...all]`). There is no automated completeness check proving every Server Action and protected Route Handler denies anonymous, expired, revoked, suspended, wrong-role, and wrong-department/wrong-teacher calls with **zero database writes**.
  - **SAFE-01 Finding F-04 (`src/lib/auth/audit.ts:23`):** `guardAction` / `actionActor` authorizes the actor, then `auditedChange` calls `requireActor()` a second time without accepting the already-authorized `actor` or re-checking capability.
  - **Session lifecycle gaps:** `auth-scenarios.ts` does not yet explicitly verify expired sessions (`auth_session.expires_at <= now`), deleted/revoked/tampered session cookies, or unverified Google `email_verified = false` sessions across direct action and route calls.
- **`/forbidden` gate and 7-role navigation checks are incomplete.**
  - `src/app/forbidden/page.tsx` is a 4-line unstyled `<main>` with **no sign-out button**, leaving a signed-in user whose roles were revoked unable to sign out from that screen.
  - `tests/ux/accounts.spec.ts` checks `/login`, `/set-password`, `/account`, and `/access` for admin and viewer at `1366 px` and `390 px`, but does not verify all 7 roles (`system_administrator`, `academic_administrator`, `routine_coordinator`, `department_approver`, `teacher` with & without a linked teacher record, `accounts_officer`, `read_only_viewer`), `/forbidden`, `320 px` narrow phone viewports, `/login?next=//evil.example`, `/login?error=google`, or the D-02 public official package A4 PDF.
- **External gates remain external.**
  - No live Google OAuth credentials (`GOOGLE_CLIENT_ID` / `GOOGLE_CLIENT_SECRET`) or hosted PostgreSQL instance exist in this local workspace. Local PostgreSQL 17.11 (`SAFE01_PG_BIN`) and PGlite are available for all disposable safety and browser checks.
  - The original Summer 2026 PDF is still unavailable at its earlier local path; `docs/source/CSE_SUMMER_2026_ROUTINE_V1_6.md` remains the owner-selected checked-in transcription (D-02).

## Outcome and scope

- **Outcome:**
  1. Approved routine publications (`schemaVersion: 6` via `GOV-01A`) carry an immutable, exact-allowlist **D-02 public contact projection** with per-contact opt-outs, explicit `UT`/absence rendering, and strict protection of older redacted snapshots (`schemaVersion` `3 | 4 | 5`) and private/draft directories.
  2. Every exported Server Action and protected HTTP Route Handler is inventoried by an automated completeness guard and verified under direct adversarial calls (anonymous, expired, revoked, suspended, wrong role, wrong department/teacher) with zero database writes on both PGlite and PostgreSQL 17.11, alongside local Better Auth OAuth-gate/return-URL checks and first-admin bootstrap/recovery verification.
  3. All 7 roles, zero-role `/forbidden` (upgraded to `GateLayout` with sign-out), keyboard/mobile login flows (`1440`/`390`/`320 px`), and `/public/routine/official` (screen, A4 PDF, CSV parity) pass compiled Edge + WCAG 2.1 A/AA `axe-core` review.
- **Included:**
  - Pure DB-free D-02 allowlist projector `src/lib/public-contacts.ts` (registered in `scripts/verify-db-free.ts`) + domain tests `scripts/verify-public-contacts.ts` (wired into `test:domain` and `test:routine`).
  - Additive, idempotent migration `0036_public-contact-projection` (`teachers.publish_phone`, `teachers.publish_email`, `class_representatives.publish_phone`, `department_contacts.publish_phone`, `routine_publication_requests.include_public_contacts`, all `NOT NULL DEFAULT true`).
  - Snapshot `schemaVersion: 6` with immutable `publicContacts`, updated across `serialize.ts`, `public-routine.ts`, `term-publication.ts`, `batch-records.ts`, `course-records.ts`, `room-lifecycle.ts`, `publication-fingerprint.ts`, and `official-routine-package.ts` / `official-contacts-sheets.ts` / `official-routine-package.tsx`.
  - Per-contact opt-out controls on `/teachers/[id]/edit` (`saveTeacherAction`, audited) and `/publications` (`setPublicContactOptOutAction`, audited, active term only), plus `includePublicContacts` toggle and **Public contacts preview** in `RoutineRequestPanel`.
  - `SAFE-01` F-04 fix in `src/lib/auth/audit.ts` (optional pre-authorized `actor` parameter) and updated callers.
  - Both-adapter safety group `AUTH-01A` (`scripts/safety/auth-matrix.check.ts` + `children/auth-matrix-scenarios.ts`) covering static Server Action / Route Handler inventory completeness, expired/revoked/suspended/disabled-method/unverified-Google sessions, local Better Auth OAuth gate & `safeReturnPath` checks, direct-call denial matrix with zero DB row changes, D-02 snapshot immutability & opt-out lifecycle, and PostgreSQL 17.11 first-admin bootstrap/recovery.
  - Upgraded `src/app/forbidden/page.tsx` (`GateLayout` + `SignOutButton`) and compiled Edge review script `scripts/review-auth-01a.ts` (`--check` / `--serve`).
- **Excluded (deferred to `AUTH-01B` or other issues):**
  - Live Google OAuth interactive browser sign-in/callback/sign-out against `accounts.google.com` with approved credentials (`AUTH-01B` / `#1` stays open).
  - Hosted PostgreSQL migration, audit, first-admin recovery, and backup/restore verification (`AUTH-01B` + `DEP-01 / #19`).
  - Clearing Summer 2026's 13 source blockers (`RUT-03 / #3`) or verifying the unavailable original Summer 2026 PDF.
  - Full CRUD editors for adding/deleting class representatives or department contacts (only public-publication opt-out toggles are in scope here).
  - Applying pending migrations (`0022`–`0036`) to the institutional PGlite database (separate backed-up, owner-approved operation).
- **Dependencies:**
  - `AUTH-02` (#36), `SAFE-01` (#2), `GOV-01A` (#15), `RUT-04` (#34), and `OD-01B` (#13) are merged on `main`.
  - No external gate blocks `AUTH-01A`.

## Owner decisions

Approved as recommended by the owner (`"Approve as recommended"`) on **18 December 2026, Asia/Dhaka**, authorizing T-02–T-06 on `codex/auth-01a`.

| ID | Decision | Options | Recommendation |
|---|---|---|---|
| **D-1** | **Which teachers appear in the public contacts table (`D-02`)** | **(A)** Named teachers (`status` not `unresolved`/`vacancy`) referenced by at least one scheduled meeting in that published routine; excludes `UT`, unresolved codes, and inactive/unscheduled directory rows. **(B)** Every active row in `teachers`, even if unscheduled in that term. | **(A) Recommended** — enforces D-02's *"exclude unrelated directories ... / placeholder identities"* strictly per published routine. |
| **D-2** | **`UT` placeholder & explicit absence rendering** | **(A)** Exclude `UT` (`vacancy`) from the numbered Teachers table; when any published meeting uses `UT`, show an explicit footnote (`UT = Upcoming Teacher (unassigned placeholder; contact the department coordinators below)`). Render absent/opted-out mobile & email as `—`, unlisted CR (`Diploma 23 B`) as `Not listed` / `—`, and query contacts as `{ Name, Role, Mobile }` only (no email, no dangling `"Mobile "` when blank). **(B)** Keep `UT` inside the Teachers table as row 38. | **(A) Recommended** — satisfies D-02 (*"`UT` is an upcoming-teacher placeholder, not a named person"*) and `#1` (*"exclude ... placeholder identities"*). |
| **D-3** | **Snapshot versioning (`schemaVersion: 6`) & legacy redaction** | **(A)** Freeze an immutable `publicContacts` block on new `schemaVersion: 6` publications (included in `contentFingerprint` so opt-outs require fresh GOV-01A review), with an `Include approved public contacts (D-02)` checkbox on submission (default on for clean drafts). Keep older `schemaVersion` `3 \| 4 \| 5` snapshots permanently redacted on public and historical routes. **(B)** Retroactively show contacts on older `v3–v5` snapshots. | **(A) Recommended** — guarantees D-02's *"never silently alter an older published snapshot"* and ensures Summer 2026 stays redacted until `#3` clears its 13 blockers. |
| **D-4** | **Per-contact opt-out storage & UI (migration `0036`)** | **(A)** Additive idempotent migration `0036_public-contact-projection` (`publish_phone`/`publish_email` booleans defaulting to `true` on `teachers`, `class_representatives`, `department_contacts`, plus `include_public_contacts` on `routine_publication_requests`). Expose teacher toggles on `/teachers/[id]/edit`, CR/query toggles + D-02 preview on `/publications` (all audited). **(B)** Teacher opt-outs only (no CR/query toggle UI). | **(A) Recommended** — lets coordinators opt out any teacher, CR, or query contact cleanly via audited UI and publish a new version without DB surgery. |
| **D-5** | **Adversarial matrix scope & `SAFE-01` F-04 hardening** | **(A)** Fix `SAFE-01` F-04 in `auditedChange`, add a static completeness guard over all `"use server"` actions (~130) & `route.ts` handlers (20), and test active/expired/revoked/suspended/disabled-method/unverified-Google sessions, local Better Auth OAuth gate + `safeReturnPath`, direct-call denials with zero DB writes, and first-admin bootstrap/recovery on both PGlite and PostgreSQL 17.11. **(B)** Test a smaller representative subset of actions. | **(A) Recommended** — directly fulfills `#1`'s *"direct-call every mutation"* gate and prevents silent drift as actions evolve. |
| **D-6** | **`/forbidden` polish, 7-role Edge review & keeping `#1` open for `AUTH-01B`** | **(A)** Upgrade `/forbidden` to `GateLayout` + `SignOutButton`, run compiled Edge 7-role + `/forbidden` + `1440`/`390`/`320 px` + A4 PDF + CSV + axe review, and keep GitHub issue `#1` **open** after `AUTH-01A` acceptance until `AUTH-01B` passes with live Google OAuth credentials & hosted PostgreSQL (`DEP-01`). **(B)** Leave `/forbidden` unstyled. | **(A) Recommended** — prevents signed-in zero-role users from being trapped without Sign out and honors `#1`'s non-closure rule honestly. |

## Required behavior

### 1. D-02 Source-bounded Public Contact Projection (`src/lib/public-contacts.ts`)

- **Exact allowlist & field stripping:**
  - **Teachers:** `{ shortCode, fullName, designation, phone, email }`, ordered by `shortCode` (or source/alphabetical deterministic order matching `buildOfficialRoutinePackage`). Included only if `status !== "unresolved"` and `status !== "vacancy"` and `shortCode` appears in at least one `meeting.teachers` of that publication. `phone` is `null` if absent or `publishPhone === false`; `email` is `null` if absent or `publishEmail === false`. No `id`, `notes`, `employmentType`, `advisoryLoadUnits`, `departmentCode`, or unscheduled teachers ever enter `publicContacts`.
  - **Placeholders (`vacancy`):** `vacancyCodes: string[]` records distinct `status === "vacancy"` codes referenced in the publication's meetings (e.g., `["UT"]`), never as named teacher rows.
  - **Class representatives:** `{ stream, batchLabel, fullName, phone, sortOrder }` for `isActive === true` rows whose batch appears in `snapshot.batches`. `phone` is `null` if absent, `fullName` is `null`, or `publishPhone === false`. Never touches `students` or `course_enrollments`.
  - **Query contacts:** `{ fullName, designation, phone, sortOrder }` for `department_contacts` with `purpose === "routine_query"`. `phone` is `null` if absent or `publishPhone === false`. `email` is strictly excluded from public query contacts per D-02 (*"listed query role/mobile"*).
  - **Source & policy metadata:** `policyVersion: "d-02-v1"`, `enabled: boolean`, `sourceLabel: string | null`. When `enabled === false`, all `phone` and `email` fields inside `publicContacts` are forced to `null` before freezing into the snapshot.
- **Immutable snapshots & legacy redaction:**
  - `buildSnapshot` writes `schemaVersion: 6` with `publicContacts`.
  - `contentFingerprint` includes `publicContacts` (canonicalized), so changing any teacher/CR/query opt-out or `includePublicContacts` marks an open GOV-01A submission as changed and requires fresh approval.
  - `getPublicRoutineData()` and `frozenPublication()`:
    - For `schemaVersion` `3 | 4 | 5` (legacy snapshots with no `publicContacts`): ALWAYS redact every `phone` and `email` to `null` / `""` and mark contacts as redacted (`contactsRedacted: true`).
    - For `schemaVersion: 6`: project ONLY the validated `publicContacts` allowlist through the strict shape projector (raw JSON never returned). Internal `metadata.sourceReconciliations` is always `[]` on public/archive reads; `externalCommitments` always have `source: null, notes: null`.
  - `/public/routine` and `/public/routine/export` continue reading published snapshots only; CSV export never includes contact phones/emails.
  - `/public/routine/official` renders the official A4 landscape package using the frozen public contacts projection:
    - Absent or opted-out teacher mobile/email renders `—` (with `aria-label="Not listed"` where helpful for screen readers).
    - Unlisted CR (`Diploma 23 B`) renders `Not listed` in the representative column and `—` in the mobile column.
    - Query contact boxes render `Mobile <phone>` only when `phone` is present, or `Mobile —` (never dangling `"Mobile "`).
    - If `vacancyCodes.length > 0`, a concise footnote beneath the Teachers table explains: `UT = Upcoming Teacher (unassigned placeholder; contact the department coordinators below)`.
    - If `enabled === false` or the snapshot is legacy `v3–v5`, a calm note states `"Contact details are not included in this published version."` and all mobile/email cells show `—`.
  - Internal `/routine/official` (draft preview) continues showing internal contacts for actors with `view_private_contacts` and redacted contacts for actors without it, while clearly labeling `"DRAFT: NOT OFFICIAL"`.

### 2. Per-contact opt-out & publication review UI

- **Teacher opt-out (`/teachers/[id]/edit`):**
  - Under `manage_teachers` (`system_administrator`, `academic_administrator`, `routine_coordinator`), adds two checkboxes:
    - `Include mobile in published public routine` (`publishPhone`)
    - `Include email in published public routine` (`publishEmail`)
  - Helper text clarifies: *"Applies to future published routines only. Existing published versions are never altered."*
  - Saved in `saveTeacherAction` with before/after audit fields in `teacher.update` (and `teacher.create`).
- **Publications D-02 review & CR/query opt-outs (`/publications`):**
  - `RoutineRequestPanel` displays a compact **Public routine contacts (D-02)** summary for the current draft:
    - Count of named scheduled teachers, opted-out mobiles/emails, excluded placeholders (e.g. `UT`), class representatives (with unlisted count), and query contacts.
    - When submitting (`canManage`), includes checkbox **Include approved public contacts (D-02) in this publication** (default checked; saved on `routine_publication_requests.include_public_contacts` and audited).
    - When reviewing (`canApprove`), clearly displays whether the submitted request will publish D-02 contacts or keep them redacted, along with the contact counts, before the approver clicks **Approve**.
  - Below or alongside the request card (for `canManage`), a collapsible **Public contact opt-outs** panel lists the active term's class representatives and query contacts with an audited checkbox toggle (`setPublicContactOptOutAction`, guarded by `manage_routine`, active term context checked, optimistic stale check, audited in `audit_events`) plus a direct link to `/teachers` for teacher opt-outs.

### 3. Security hardening & adversarial session / authorization matrix

- **`SAFE-01` F-04 fix (`src/lib/auth/audit.ts`):**
  - `auditedChange` accepts an optional 4th argument `authorizedActor?: Actor` so guarded actions that already called `actionActor(...)` pass that verified `Actor` directly without re-resolving an unverified session. Direct callers without `authorizedActor` keep `requireActor()`.
- **Session lifecycle enforcement:**
  - Active password & verified Google sessions resolve the actor (`invited` Google user activates atomically once with a `user.activate` audit).
  - Expired sessions (`auth_session.expires_at <= now`), deleted/revoked sessions, unknown tokens, tampered signed cookies, suspended accounts (`portal_users.status = 'suspended'`), disabled sign-in methods (`password_enabled = false` or `google_enabled = false`), and unverified Google accounts (`email_verified = false` on Google sessions) all resolve `getOptionalActor() === null` and fail closed (`unauthenticated` / `401`) with zero DB writes.
  - Revoked (`active_to <= now`) or future-dated (`active_from > now`) role assignments immediately drop their capabilities on the next request.
- **Local OAuth callback & return-URL hardening:**
  - `safeReturnPath` preserves valid internal paths (`/routine?stream=HSC`, `/attendance`) and downgrades external URLs (`https://evil.example`), protocol-relative paths (`//evil.example`), backslash paths (`/\evil.example`), and control characters (`/\t/evil.example`, `\r\n`, NUL) to `/`.
  - Better Auth `validateUserInfo` admits only `providerId === "google"` for invited/active portal accounts with `googleEnabled === true`; `methodForPath` rejects unknown session-creation paths; `/api/auth/[...all]` returns `503` when `authConfigured === false`.
- **Complete direct-call mutation & route-handler matrix:**
  - Static completeness test verifies 100% of `"use server"` exported functions in `src/lib/` and 100% of `route.ts` handlers in `src/app/` are registered in the authorization manifest (categorized as `public_exempt`, `self_service_unauth`, `authenticated_read`, or `guarded_mutation`).
  - Runtime safety test directly invokes every `guarded_mutation` Server Action and every protected HTTP `route.ts` handler under:
    - Anonymous (`null` session) → `unauthenticated` / `401` + **zero DB row changes**
    - Expired, revoked, and suspended sessions → `unauthenticated` / `401` + **zero DB row changes**
    - Wrong role (`read_only_viewer` + cross-capability role mismatch) → `forbidden` / `403` + **zero DB row changes**
    - Wrong department scope (e.g. EEE-scoped coordinator/teacher on CSE resource) and wrong teacher ownership (Teacher B calling Teacher A's attendance session, extra-load class, leave application, or personal task) → `forbidden` / `403` + **zero DB row changes**
    - Authorized actor (sanity check on representative paths confirming the guard is not broken closed).

### 4. `/forbidden` polish & role-aware navigation / mobile / keyboard checks

- `src/app/forbidden/page.tsx` uses `GateLayout` (`eyebrow="Portal access"`, `title="Access not granted"`), explains that the account is signed in without an active portal role, provides a prominent **Sign out** button (`SignOutButton`) alongside **View the published routine**, and meets WCAG 2.1 AA contrast & `0 px` horizontal overflow at `1440`/`390`/`320 px`.
- All 7 roles see only their permitted `SidebarNav` items (e.g. `teacher` with linked teacher sees `My routine` while unlinked `teacher` does not; `accounts_officer` sees `Extra class load` without `Routine builder` edits, `Students`, `Certificates`, `People & access`; `read_only_viewer` sees read-only views and zero admin/write routes) and direct navigation to restricted pages (`/access`, `/settings`, `/students`, `/certificates`, `/duties`, `/od`, `/publications`, `/extra-load`, `/attendance`) redirects cleanly to `/forbidden` or returns an access-denied notice without leaking data.

## Acceptance criteria

| ID | Observable condition | Verification method |
|---|---|---|
| **AC-01** | Pure DB-free `src/lib/public-contacts.ts` enforces the exact D-02 allowlist (scheduled named teachers only; `UT`/unresolved/inactive excluded; opt-out flags respected; CRs strictly from `class_representatives`; query contacts strictly `{ fullName, designation, phone }` without email; `enabled: false` redacts all fields) and imports without loading `src/db/index.ts`. | `scripts/verify-db-free.ts` + `scripts/verify-public-contacts.ts` (`test:domain`, `test:routine`). |
| **AC-02** | Migration `0036_public-contact-projection` upgrades a populated pre-0036 database cleanly on both PGlite and PostgreSQL 17.11 without data loss, preserves existing rows (`DEFAULT true`), and is idempotent on re-run. | `AUTH-01A` safety group upgrade test on PGlite and PostgreSQL 17.11. |
| **AC-03** | Legacy published snapshots (`schemaVersion` `3 \| 4 \| 5`) remain permanently redacted on `/public/routine/official` and historical archives; a new `GOV-01A`-approved `schemaVersion: 6` publication freezes `publicContacts` immutably, includes it in `contentFingerprint` (invalidating open requests on opt-out change), and never alters an earlier published version when opt-outs change later. | `AUTH-01A` safety group (PGlite + PostgreSQL 17.11) + compiled Edge review (`scripts/review-auth-01a.ts`). |
| **AC-04** | `/public/routine/official` renders D-02 contacts accurately on screen and in A4 landscape print/PDF: absent/opted-out mobile & email render explicitly as `—`, `Diploma 23 B` renders `Not listed` / `—`, `UT` is excluded from named teachers with an explicit footnote when referenced in the routine, no dangling `"Mobile "` appears, no unrelated directory/student/draft fields leak, and `/public/routine/export` CSV matches the published routine with zero contact leaks. | `scripts/verify-official-contacts.ts` + compiled Edge screen, A4 PDF, and CSV checks (`scripts/review-auth-01a.ts`). |
| **AC-05** | Static completeness guard confirms 100% of `"use server"` actions in `src/lib/` and 100% of `route.ts` handlers in `src/app/` are inventoried; direct-call adversarial matrix confirms every mutation action and protected route denies anonymous, expired, revoked, suspended, wrong-role, wrong-department, and wrong-teacher callers with zero database row writes (`fingerprintDifferences === []`) on both PGlite and PostgreSQL 17.11; `SAFE-01` F-04 double-lookup window is closed. | `AUTH-01A` safety group (`scripts/safety/auth-matrix.check.ts`) on PGlite and PostgreSQL 17.11. |
| **AC-06** | Local Better Auth OAuth-gate (`validateUserInfo`, `methodForPath`, `email_verified`, `googleEnabled`, `/api/auth/[...all]` 503 when unconfigured), `safeReturnPath` hostile-input matrix, and first-admin bootstrap/recovery (`--password`, Google mode, `--reset-link`, audit rollback, rerun idempotency) pass on both PGlite and PostgreSQL 17.11. | `AUTH-01A` + `AUTH-02` + `T-04` safety groups on PGlite and PostgreSQL 17.11. |
| **AC-07** | Compiled Edge review verifies permission-aware navigation and direct-URL guards across all 7 roles + signed-in zero-role `/forbidden` (with working Sign out), keyboard Tab order & mobile drawer focus/Esc on `/login`, `/login?next=//evil.example`, `/login?error=google`, and `/forbidden`, `0 px` horizontal overflow at `1440`/`390`/`320 px`, and `0` WCAG 2.1 A/AA `axe-core` violations across all reviewed pages. | `scripts/review-auth-01a.ts --check` + visual inspection of captured desktop, phone, and A4 PDF screenshots. |
| **AC-08** | All required quality gates pass (`npx tsc --noEmit`, `npm run lint`, full `npm run test:domain`, default `npm run build`, affected `test:safety` groups on both PGlite and PostgreSQL 17.11, and `scripts/review-auth-01a.ts --check`) with institutional PGlite metadata untouched and zero regressions to existing publication/batch/course/room snapshot checks. | Recorded in [verification.md](verification.md). |
| **AC-09 (External — `AUTH-01B`)** | Live Google OAuth interactive sign-in/callback/sign-out with real credentials (D-01) and hosted PostgreSQL migration/audit/recovery verification (`DEP-01`). **Explicitly pending after AUTH-01A; keeps `#1` open.** | Deferred to `AUTH-01B` when external credentials & hosted PostgreSQL exist. |

## Decisions and sources

- [Institutional Decisions D-01 & D-02](../../decisions/INSTITUTIONAL_DECISIONS.md#d-01--first-administrator) — first-admin Google account policy and owner-approved D-02 public contact allowlist, absence/placeholder rules, and snapshot immutability.
- [Summer 2026 Routine Source v1.6 §4–§6](../../source/CSE_SUMMER_2026_ROUTINE_V1_6.md#section-4-list-of-teachers) — authoritative checked-in transcription for teacher contacts, CR tables, and query contacts.
- [SAFE-01 Mutation Inventory](../../operations/SAFE-01-mutation-inventory.md) — original 28-action inventory and Finding F-04.
- [ADR-001 Academic Operations Boundaries](../../architecture/ADR-001-academic-operations-boundaries.md) — separate teacher/user identity, immutable publications, and pure DB-free domain rules.
- [GitHub Issue #1 (`AUTH-01`)](https://github.com/ForhanShahriarFahim/cse-academic-operations-hub/issues/1) — parent issue; stays **open** after `AUTH-01A` for `AUTH-01B`.
