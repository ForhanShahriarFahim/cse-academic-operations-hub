# AUTH-01A — Verification and inspection record

Issue: [#1 AUTH-01](https://github.com/ForhanShahriarFahim/cse-academic-operations-hub/issues/1) · Specification: [spec.md](spec.md) · Plan: [plan.md](plan.md) · Sketches: [mockups/index.html](mockups/index.html)
Verified revision: T-01 planning package on `codex/auth-01a` from `main` (`b1c95c1`)
Date: 17 December 2026, Asia/Dhaka

## T-01 code and issue inspection (17 December 2026)

Read-only inspection of `main` (`b1c95c1`) and GitHub issue `#1` (read once on 17 December 2026):

1. **Public routine & contact redaction:**
   - `src/lib/public-routine.ts:22-29` (`publicMetadata`) and `src/lib/term-publication.ts:60-62` (`frozenPublication`) strip every teacher phone/email, CR phone, and query contact phone/email unconditionally.
   - `src/lib/official-routine-package.ts:59` filters only `status !== "unresolved"`, leaving `UT` (`status === "vacancy"`) in the named Teachers table.
   - `src/components/official-routine-package.tsx:233,250,261` renders absent emails and CR phones as `""` and renders `"Mobile "` with a trailing blank when query contact phones are empty.
   - `src/lib/data.ts:487-525` copies all rows of `teachers` into `publicationMetadata.teachers`; no `publish_phone` / `publish_email` opt-out flags exist on `teachers`, `class_representatives`, or `department_contacts`, and no UI exists to toggle opt-outs or review D-02 public contacts during `GOV-01A` publication review.
   - `schemaVersion` checks exist in 6 files: `src/lib/serialize.ts`, `src/lib/public-routine.ts`, `src/lib/term-publication.ts`, `src/lib/batch-records.ts`, `src/lib/course-records.ts`, `src/lib/room-lifecycle.ts`.
   - Summer 2026 source (`docs/source/CSE_SUMMER_2026_ROUTINE_V1_6.md` §4–§6) contains 37 named teachers (2 absent mobiles: `DD`, `AMAR`; 2 absent emails: `AHS`, `AP`), row 38 `UT` (`Upcoming Teacher (Official Contact, CSE)`), 16 batch CR rows (Diploma 23rd `Not listed`), and 3 query contacts (no email column).
2. **Authorization & session surface inventory:**
   - `src/lib/` contains **27 `"use server"` modules (~130 exported Server Actions)**; `src/app/` contains **20 `route.ts` handlers** (17 internal protected routes + `/public/routine/export`, `/api/health`, `/api/auth/[...all]`).
   - `src/lib/auth/audit.ts:23` (`auditedChange`) still calls `requireActor()` independently of `guardAction`/`actionActor` (`SAFE-01` Finding F-04).
   - `scripts/safety/auth.check.ts` and `audit.check.ts` cover password/link/lockout/suspension/role-date rules, 30 account-action denials, and 5 representative mutation categories, but do not yet cover expired/revoked/tampered/unverified-Google session denials across direct action/route calls or a static completeness guard over all ~130 Server Actions and 17 protected routes.
3. **Navigation & gate UI:**
   - `src/components/nav.tsx` gates items by capability and `linkedTeacher`, covering all 7 roles in `src/lib/auth/policy.ts`.
   - `src/app/forbidden/page.tsx` is an unstyled 4-line `<main>` with no `SignOutButton`, leaving signed-in zero-role users unable to sign out from `/forbidden`.
   - `src/app/login/page.tsx` and `src/components/account/sign-in-form.tsx` enforce `safeReturnPath` and render the Google button only when `googleAuthConfigured` is true.
4. **Migrations & external gates:**
   - Latest migration in `drizzle/meta/_journal.json` is `0035_meeting-revisions` (`idx: 35`). Next additive migration is `0036_public-contact-projection`.
   - No live Google OAuth credentials or hosted PostgreSQL instance exist in this workspace; both remain `AUTH-01B` external gates (`#1` stays open).

## Acceptance evidence

| Criterion | Result | Method and evidence |
|---|---|---|
| AC-01 | Pending | Pure DB-free `src/lib/public-contacts.ts` + `scripts/verify-public-contacts.ts` (T-03). |
| AC-02 | Pending | Migration `0036_public-contact-projection` upgrade & idempotency on PGlite + PostgreSQL 17.11 (T-03, T-05). |
| AC-03 | Pending | Legacy `v3–v5` redaction, `v6` immutable `publicContacts`, `contentFingerprint` invalidation, and `v6→v7` opt-out immutability (T-04, T-05, T-06). |
| AC-04 | Pending | `/public/routine/official` screen + A4 landscape PDF + explicit `—` / `Not listed` / `UT` footnote + CSV parity (T-04, T-06). |
| AC-05 | Pending | Static Server Action / Route Handler inventory guard, `SAFE-01` F-04 fix, and direct-call zero-write denial matrix across PGlite + PostgreSQL 17.11 (T-05). |
| AC-06 | Pending | Local Better Auth OAuth gate, `safeReturnPath`, and PGlite + PostgreSQL 17.11 first-admin bootstrap/recovery (T-05). |
| AC-07 | Pending | Compiled Edge 7-role nav + `/forbidden` + `/login` keyboard/mobile (`1440`/`390`/`320 px`, `0 px` overflow) + `0` axe WCAG 2.1 A/AA violations (T-06). |
| AC-08 | Pending | Full typecheck, lint, domain suite, default build, affected both-adapter safety groups, and compiled Edge review with institutional PGlite untouched (T-06). |
| AC-09 (`AUTH-01B`) | Pending (external gate) | Live Google OAuth credentials (D-01) and hosted PostgreSQL (`DEP-01 / #19`); keeps `#1` open. |

## Planning checks (T-01)

- Documentation diff/whitespace check (`git diff --check docs/`): **passed** (0 errors).
- Relative link & GitHub-slug anchor check across `docs/specs/AUTH-01A/*`, `docs/PROJECT_BRIEF.md`, and `docs/plans/LOCAL_DELIVERY_2026-10-26.md`: **passed** (all target files and GitHub heading anchors verified).
- Headless Edge mockup render & overflow check (`docs/specs/AUTH-01A/mockups/index.html` at `1440 px`, `390 px`, and `320 px`): **passed** (`0 px` page-wide horizontal overflow at all three viewports; visual inspection caught narrow-table header wrapping on `390`/`320 px`, fixed with horizontal `.table-wrap` scrolling and re-verified).
- No application code, schema, migration, or database commands were run in T-01.

## Review findings

| Finding | Correction / disposition | Reverification |
|---|---|---|
| None yet (planning only). | — | — |

## Delivery and acceptance

- **Branch / base:** `codex/auth-01a` from `main` (`b1c95c1`).
- **Remaining gates:** Owner approval of D-1–D-6 (T-02), implementation & verification (T-03–T-06), owner acceptance (T-07), and external `AUTH-01B` gates (live Google OAuth + hosted PostgreSQL, keeping `#1` open).
- **Owner acceptance:** Pending.
- **Local merge:** Pending.
- **GitHub synchronization:** Parent `#1` inspected 17 December 2026; stays open through `AUTH-01A` until `AUTH-01B` completes.
