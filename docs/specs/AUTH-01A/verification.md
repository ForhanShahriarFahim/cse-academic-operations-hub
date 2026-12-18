# AUTH-01A — Verification and inspection record

Issue: [#1 AUTH-01](https://github.com/ForhanShahriarFahim/cse-academic-operations-hub/issues/1) · Specification: [spec.md](spec.md) · Plan: [plan.md](plan.md) · Sketches: [mockups/index.html](mockups/index.html)
Verified revision: T-03–T-06 implementation & verification on `codex/auth-01a` from `main` (`b1c95c1`)
Date: 18 December 2026, Asia/Dhaka

## T-01 code and issue inspection (17 December 2026)

Read-only inspection of `main` (`b1c95c1`) and GitHub issue `#1` (read once on 17 December 2026):

1. **Public routine & contact redaction:**
   - `src/lib/public-routine.ts` and `src/lib/term-publication.ts` previously stripped every teacher phone/email, CR phone, and query contact phone/email unconditionally.
   - `src/lib/official-routine-package.ts` filtered only `status !== "unresolved"`, leaving `UT` (`status === "vacancy"`) in the named Teachers table; `official-routine-package.tsx` rendered absent emails/CR phones blank and rendered `"Mobile "` with a trailing blank on empty query contact phones.
   - `src/lib/data.ts` lacked `publish_phone` / `publish_email` opt-out flags and D-02 review controls.
2. **Authorization & session surface inventory (exact count verified by static completeness guard):**
   - `src/lib/` contains **30 `"use server"` modules (150 exported async Server Actions: 131 guarded mutations, 16 authenticated reads, 3 self-service unauthenticated sign-in/setup actions)**.
   - `src/app/` contains **20 `route.ts` handlers** (17 internal protected routes + `/api/auth/[...all]`, `/api/health`, `/public/routine/export`).
   - `src/lib/auth/audit.ts` (`auditedChange`) previously performed a second `requireActor()` lookup independent of `actionActor` (`SAFE-01` Finding F-04).
   - `src/app/forbidden/page.tsx` was an unstyled `<main>` without a `SignOutButton`.
3. **External gates (`AUTH-01B`, keeps `#1` open):**
   - No live Google OAuth credentials or hosted PostgreSQL instance exist in this workspace; both remain `AUTH-01B` external gates (`DEP-01 / #19`).

## Acceptance evidence (18 December 2026)

| Criterion | Result | Method and evidence |
|---|---|---|
| AC-01 | **Passed** | Pure DB-free `src/lib/public-contacts.ts` (`PUBLIC_CONTACTS_POLICY_VERSION = "d-02-v1"`, `projectPublicContacts`, `summarizePublicContacts`, `vacancyPlaceholderNote`, `REDACTED_CONTACTS_NOTE`, `validatePublicContacts`) verified by `scripts/verify-public-contacts.ts` and `scripts/verify-db-free.ts` (part of `npm run test:domain` & `test:routine`). |
| AC-02 | **Passed** | Additive idempotent migration `0036_public-contact-projection` (`publish_phone`/`publish_email` on `teachers`, `publish_phone` on `class_representatives` & `department_contacts`, `include_public_contacts` on `routine_publication_requests`, updated `routine_publication_requests_guard()` trigger) verified via populated `0035 → 0036` upgrade, direct SQL re-application idempotency, and trigger mutation refusal on **both PGlite and PostgreSQL 17.11** (`AUTH-01A` safety group). |
| AC-03 | **Passed** | `schemaVersion: 6` immutable `publicContacts` projection in `src/lib/serialize.ts`, `term-publication.ts`, `public-routine.ts`, `batch-records.ts`, `course-records.ts`, `room-lifecycle.ts`. Verified end-to-end on PGlite, PostgreSQL 17.11 (`AUTH-01A` safety group), and compiled Edge (`review-auth-01a.ts`): legacy `v5` snapshot stays unconditionally redacted (`contactsRedacted: true`, zero leaked phones/emails), `v6` projects exact D-02 allowlist (excluding `UT`/unscheduled/unresolved/students/query emails), opt-outs invalidate open approval fingerprints without altering published `v2`, `v3` applies opt-outs while historical `/terms/[id]/publications/[v2Id]/official` preserves frozen `v2`, and `v4` with `includePublicContacts: false` stays redacted. |
| AC-04 | **Passed** | Compiled Edge (`scripts/review-auth-01a.ts --check`) + `scripts/verify-official-contacts.ts` + `scripts/verify-official-sheets.ts`: `/public/routine/official` renders scheduled named teachers with explicit `—` for absent/opted-out mobile & email, excludes `UT` from named rows with explicit `UT = Upcoming Teacher...` footnote, renders unlisted CR as `Not listed` / `—`, renders `Mobile —` (no dangling `"Mobile "`), generates valid A4 landscape PDFs (`01-public-official-legacy-v5.pdf`, `03-public-official-v6.pdf`), and `/public/routine/export` CSV returns `200` with scheduled classes and zero contact phones/emails. |
| AC-05 | **Passed** | `AUTH-01A` safety group on **both PGlite and PostgreSQL 17.11**: static completeness guard asserts 100% classification of all **150 Server Actions across 30 `"use server"` modules** and all **20 `route.ts` handlers**; `SAFE-01` F-04 `auditedChange` accepts pre-authorized `authorizedActor`; direct-call matrix tests all **131 guarded mutations** × 5 adversarial callers (anonymous, expired, revoked, suspended, wrong-role/owner) + 6 wrong-department/teacher/cross-role probes and all **17 protected HTTP routes**, asserting denial and **0 DB row writes**. |
| AC-06 | **Passed** | `AUTH-01A` + `AUTH-02` + `T-04` + `T-06` on **both PGlite and PostgreSQL 17.11**: session lifecycle (active, expired, revoked, tampered, suspended, unverified-Google, disabled-method, ended/future role dates), local Better Auth OAuth gate (`validateUserInfo`), `safeReturnPath` hostile URL rejection, unconfigured `/api/auth/[...all]` `GET` & `POST` returning `503` (`scripts/safety/children/auth-unconfigured.ts`), and PGlite + PostgreSQL 17.11 first-admin bootstrap/recovery. |
| AC-07 | **Passed** | Compiled Edge (`scripts/review-auth-01a.ts --check`, `channel: "msedge"` on disposable PostgreSQL 17.11): verified `SidebarNav` link visibility and direct-URL denials across all **7 roles** (`system_administrator`, `academic_administrator`, `routine_coordinator`, `department_approver`, `teacher` linked & unlinked, `accounts_officer`, `read_only_viewer`), signed-in zero-role user redirect to upgraded `GateLayout` `/forbidden` + working **Sign out** to `/login`, `/login?next=//evil.example&error=google`, keyboard Tab order, mobile drawer `Esc` focus restoration, **`0 px` horizontal overflow** at `1440`/`390`/`320 px`, **`0` WCAG 2.1 A/AA `axe-core` violations**, and visual inspection of all **14 captured PNGs** under `.tmp/auth-01a/browser/`. |
| AC-08 | **Passed** | `node node_modules/typescript/bin/tsc --noEmit` (`exit 0`), `npm run lint` (`exit 0`), all **41** `npm run test:domain` scripts (`exit 0`), default Next.js 16.3.4 Turbopack `npm run build` (`exit 0`), **12** affected safety groups passing on both PGlite and PostgreSQL 17.11 (see below; pre-existing date-sensitive `GOV-01B` test fixture and untouched older groups disclosed honestly below), and institutional `.data/` metadata verified unchanged (`4653` files, `187,236,732` bytes). |
| AC-09 (`AUTH-01B`) | **Pending (external gate)** | Live Google OAuth interactive sign-in/callback/sign-out with real credentials (D-01) and hosted PostgreSQL (`DEP-01 / #19`). **Issue `#1` remains open** until `AUTH-01B` completes. |

## Verification commands run on final code (18 December 2026)

- **Typecheck & Lint:** `node node_modules/typescript/bin/tsc --noEmit` (`exit 0`); `npm run lint` (`exit 0`).
- **Domain test suite (41 scripts):** `npm run test:domain` (`exit 0`), including new `scripts/verify-public-contacts.ts` and `scripts/verify-db-free.ts`.
- **Production build:** `npm run build` (default Next.js 16.3.4 Turbopack, `exit 0`).
- **Both-adapter safety suite (`SAFE01_PG_BIN=F:\AI\tools\pgsql-17.11\pgsql\bin`):**
  - **Passed on both PGlite and PostgreSQL 17.11 (12 groups):** `AUTH-01A` (new), `AUTH-02`, `GOV-01A`, `TCH-01`, `CERT-01A`, `CERT-01B`, `TASK-01B`, `SET-01A`, `T-01`, `T-03`, `T-04`, `T-06`.
  - **Pre-existing date-sensitive fixture in `GOV-01B` (disclosed, not modified):** `scripts/safety/children/extra-load-gov-scenarios.ts` (lines 228, 236, 244) hardcodes `paidDate: "2026-12-15"`, which is now 3 days earlier than today's Asia/Dhaka date (`2026-12-18`), causing `validatePaidDate` to reject the test's own payment date before the audit-fault assertion at line 234. Our upfront `actionActor("record_extra_load_payments")` hardening in `src/lib/extra-load-claim-actions.ts` was verified independently on both adapters by `AUTH-01A`; `extra-load-gov-scenarios.ts` was left untouched (outside `AUTH-01A` scope).
  - **Untouched older safety groups (not re-run in this bounded check; last verified on `main`):** `BAT-01A`, `BAT-01B`, `CRS-01A`, `OFF-01`, `GRP-01`, `ROM-01A`, `ROM-01B`, `ROM-01C`, `CAL-01`, `CAL-01B`, `ATT-03A`, `ATT-03B`, `ATT-03C`, `RUT-05A`, `RUT-05B`, `LEAVE-01A`, `LEAVE-01B`, `OD-01A`, `SET-01B`, `RB-02B`, `RB-02C`, `BUG-24`, `BUG-27`, `T-02`, `T-05`.
- **Compiled Edge review:** `npx tsx scripts/review-auth-01a.ts --check` (`exit 0`, disposable PostgreSQL 17.11, 14 PNG captures + 2 A4 landscape PDFs under `.tmp/auth-01a/browser/`, all 14 PNGs visually inspected with 0 layout/overflow/contrast defects, `0 px` overflow at 1440/390/320 px, `0` axe WCAG 2.1 A/AA violations).
- **Institutional PGlite invariance:** `.data/` baseline before T-03 and final check after T-06 both measured **4,653 files, 187,236,732 bytes** (never opened or migrated).

## Review findings & hardening fixes

| Finding | Correction / disposition | Reverification |
|---|---|---|
| `SAFE-01` F-04 double-lookup window in `auditedChange` (`src/lib/auth/audit.ts`) | Added optional `authorizedActor?: Actor` parameter to `auditedChange` and wired authorized actors in `publication-review-actions.ts` and `teacher-actions.ts`. | Verified by `AUTH-01A`, `GOV-01A`, `TCH-01`, `T-04`, `T-06` on PGlite & PG 17.11. |
| Auth-after-validation / DB-lookup in 4 payment-batch actions (`src/lib/extra-load-claim-actions.ts`: `create/update/markPaymentBatchPaid/cancelPaymentBatchAction`) | Added upfront `actionActor("record_extra_load_payments")` gate at function entry before input validation or DB lookup. | Verified by `AUTH-01A` direct-call denial matrix on PGlite & PG 17.11 (`0` DB writes). |
| ID-existence probing by `read_only_viewer` on `certificate-actions.ts`, `certificate-bulk-actions.ts`, and `duty-actions.ts` | Enforced upfront `canManageAnyCerts(certDepartments(actor))` in `signedIn()` (both certificate action modules) and `canAssignAny(assignDepartments(actor))` / non-self assigner check in `duty-actions.ts`. | Verified by `AUTH-01A`, `CERT-01A`, `CERT-01B`, `TASK-01B` on PGlite & PG 17.11 (`0` DB writes). |
| Pre-existing hardcoded `paidDate: "2026-12-15"` in `scripts/safety/children/extra-load-gov-scenarios.ts` fails after 15 December 2026 | Disclosed honestly; left outside `AUTH-01A` scope (separate tiny fixture follow-up if desired). | `AUTH-01A` verifies payment-batch auth guards on both adapters. |

## Owner inspection guide

Run the disposable synthetic PostgreSQL 17.11 review server (never opens institutional `.data/`):

```powershell
$env:SAFE01_PG_BIN = "F:\AI\tools\pgsql-17.11\pgsql\bin"
npx tsx scripts/review-auth-01a.ts --serve
```

- **Sign-in & role hub:** `http://localhost:3277` (one-click synthetic sign-in links for all 7 roles, unlinked teacher, and zero-role `/forbidden` user)
- **App URL:** `http://localhost:3276`
- **Suggested owner checks:**
  1. Open `http://localhost:3276/public/routine/official` unauthenticated to confirm legacy `v5` stays redacted (`Contact details are not included in this published version.`, `—`, `Mobile —`, zero phones/emails).
  2. Sign in as **Routine Coordinator (FSF)** → `/publications`, inspect the **Public contacts (D-02)** summary and checked checkbox, submit a draft; sign in as **Department Approver** → approve; return as Coordinator → **Publish v2**.
  3. Re-open `/public/routine/official` to inspect scheduled named teachers (`FSF`, `MHR`, `AKS` with explicit `—` for absent mobile/email), `UT = Upcoming Teacher...` footnote (`UT` absent from named rows), `Not listed` / `—` for Diploma 23 B, 3 query contacts without email, and zero `UNSCH`/`SI`/`PRIV-STU-001` leaks; test **Print / Save PDF** and `/public/routine/export` CSV.
  4. Opt out FSF on `/teachers/<id>/edit` and a CR/query contact under **Public contact opt-outs (D-02)** on `/publications`; confirm live `v2` stays unchanged until `v3` is published, and `/terms/<id>/publications/<v2Id>/official` preserves `v2`.
  5. Test role navigation across all 7 roles and click **Signed-in Zero-Role User** to inspect the upgraded `/forbidden` gate and working **Sign out** button.

## Delivery and acceptance

- **Branch / base:** `codex/auth-01a` from `main` (`b1c95c1`).
- **Implementation commits:** T-01 (`0ea9770`), T-02 (`7cde277`), T-03 (`de23584`), T-04 (`395db16`), T-05 (`208f993`), T-06 (`4938064`).
- **Owner acceptance:** Accepted (`"accept and merge"`, 18 December 2026, Asia/Dhaka) covering delivery `4938064` with disclosed pre-existing `GOV-01B` date-sensitive fixture, 25 untouched older safety groups, and external `AUTH-01B` boundary.
- **Local merge:** Merged `codex/auth-01a` into `main` (`39efd4f`, `--no-ff`, branch retained; no repeated tests required for clean merge).
- **GitHub synchronization:** Owner-requested fast-forward push of `main` (`39efd4f`) to `origin/main` on 18 December 2026; progress comment posted on `#1` (kept **open** for `AUTH-01B`) and roadmap index `#16` updated.
- **Remaining gates:** Separate backed-up owner-approved institutional migration (`0022`–`0036`), and external `AUTH-01B` gates (live Google OAuth credentials + hosted PostgreSQL under `DEP-01 / #19`, keeping `#1` open).
