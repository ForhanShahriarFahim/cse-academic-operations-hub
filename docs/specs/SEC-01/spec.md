# SEC-01 — Update packages with known security problems

Combined specification, sole checklist, verification record and handoff.

Issue: none on GitHub yet. Found on 26 December 2026 while looking for unfinished work after `DEP-01C` was closed.
Status: **Accepted ("Accept and release", 26 December 2026), merged, and live on staging and production (`3cee66b`).**
Branch / base: `codex/sec-01` from local `main` (`5041ad0`); one checkout/writer, no additional worktrees.
Updated: 26 December 2026 (Asia/Dhaka)

## Authorization

The owner wrote on 26 December 2026: *"What things are missing? Tell me. I am going to fix all of this. … finish all the work that is pending. If there is one that needs my approval, just ask me."* That covers finding and building this on a branch. It does not cover a merge, a push, a production release or a change to GitHub's settings.

Asked *"Do you accept the security update, and may I merge it, push it to staging and then release it to production?"*, the owner replied on 26 December 2026: **"Accept and release"**. That covers the merge, the push of `main` and moving `production` to the same version after staging is checked. It does not cover GitHub's security settings or the real data.

## Problem

The site has been open to the public since 26 December 2026, and `npm audit` reported **21 packages with known problems (3 critical, 4 high)**; `npm audit --omit=dev` counts 12 of them (2 critical, 3 high); four of those 12 are the `drizzle-kit` tool of D-4, not the site. Nothing warned about this: GitHub's vulnerability alerts are off for this public repository.

| Package | Was | Now | Does it affect the portal? |
|---|---|---|---|
| `next` | 16.3.4 | 16.4.6 | Yes. The portal uses Server Actions, which one high denial-of-service report names. No code uses `use cache` or generated preview images, which most of the others name. No page uses `next/image` either, but its address `/_next/image` exists by default, and one critical and one high report concern it. Whether Vercel's hosting was exposed was not tested |
| `better-auth` and its adapter | 1.7.6 | 1.7.30 | Partly. The reports name magic links, the OAuth proxy, phone numbers and request limits kept in PostgreSQL; the portal uses none of these. It is the sign-in library, so it is kept current anyway |
| `sharp` | 0.35.4 | 0.35.6 | Through the same image address; no page uses it |
| `zod`, `source-map-js` | 4.6.1, 1.2.1 | 4.6.7, 1.3.0 | Through other packages |
| `fflate` | 0.8.2 | 0.8.4 | No. The report is about opening ZIP files; the portal only makes them with it |
| `semver` | 7.8.5, 6.3.1 | 7.8.6, 6.3.2 | Through `sharp`, and in development tools |
| `cross-spawn`, `brace-expansion`, `minimatch`, `typescript-eslint` | | fixed versions | Development tools only |

"Does not use" comes from a search of `src/` and `next.config.ts`. It lowers the risk; it is not proof that the site could not be attacked. No sign of an attack was looked for beyond Vercel's error list, which shows no production errors in 7 days.

## Decisions

- **D-1** For the packages of the running site, take releases that are past every reported range and have been out for more than two weeks, not the newest ones: Next.js 16.4.6 (9 November) instead of 16.5.3, and better-auth 1.7.30 (7 December) instead of 1.7.32 (three days old).
- **D-2** Fix the exact versions of `next`, `better-auth`, its adapter and `eslint-config-next` in `package.json`, so that an install never changes them unnoticed.
- **D-3** `overrides` keep one copy each of `@better-auth/core`, `@better-auth/utils` and `better-call`. Without them npm installed two, and an error made by one copy may not be recognised by the other.
- **D-4** Left alone: 4 moderate reports with one cause, an old `esbuild` inside `drizzle-kit`. It concerns that tool's own development server, which this project does not start, and the only offered fix is a step back to an older `drizzle-kit`.

- **D-5** One change in the sign-in code, `src/lib/auth/provider.ts`. Since 1.7.16 better-auth turns Google's `email_verified` text `"true"` into a real `true` before the portal's check sees it. The next check still refused the person, so nobody could get in, but with a vague message, and for an account already linked to Google the stored token could be replaced first. The portal now reads Google's own claim as well and accepts only a real `true`. The existing test found this; it is unchanged, and direct cases for the text and for a missing claim were added. Google itself sends a real `true`.

**New in Next.js 16.4:** when a new security report affects the installed version, the first `next build` or `next dev` started by a coding agent stops with an error. That is intended; update the package. The heading level in `AGENTS.md` was changed to what this version writes.

**Not in scope:** new features, schema changes, larger upgrades (TypeScript 7, PGlite 0.6, React 19.3, Tailwind 4.3), and moving the real data.

## Acceptance criteria

| ID | Criterion |
|---|---|
| AC-01 | `npm audit` reports no critical, high or low problem; the 4 moderate ones are those of D-4 |
| AC-02 | One installed version each of the three packages in D-3 |
| AC-03 | Typecheck, lint and all domain tests pass |
| AC-04 | The safety groups for accounts, permissions, log privacy, deployment, bulk certificates and settings pass on PGlite and PostgreSQL |
| AC-05 | The production build passes with no private files, and the compiled site passes the deployment and public-page reviews |
| AC-06 | `.data/pglite-summer-2026` is unchanged |
| AC-07 | After release: health, public pages and Google sign-in work on staging, then on production |

## Checklist

- [x] **T-01** Find the problems and choose versions.
- [x] **T-02** Update the packages (AC-01, AC-02) and the Google check (D-5).
- [x] **T-03** Checks and compiled reviews (AC-03 to AC-06).
- [x] **T-04** Independent `code-auditor` review: 6 findings (1 Medium, 5 Low), none in the running app ([audit log](../../reviews/AUDIT_LOG.md)).
- [x] **T-05** Owner's acceptance ("Accept and release"); merge into local `main`.
- [x] **T-06** With the owner's word: push `main` (staging), check it, then move `production` to the same version and check that (AC-07).

## Verification, 26 December 2026

| ID | Result | Evidence |
|---|---|---|
| AC-01 | Pass | `npm audit`: 4 moderate, all of D-4 (before: 21) |
| AC-02 | Pass | `npm ls`: `@better-auth/core` 1.7.30, `@better-auth/utils` 0.5.2, `better-call` 1.4.6, one copy each |
| AC-03 | Pass | `npm run audit:checks`: 51 of 51, on the final code |
| AC-04 | Pass | `AUTH-02`, `AUTH-01A` and `BUG-LOG-PRIVACY` on both databases with the final code. `DEP-01A`, `CERT-01B` and `SET-01C` passed on both before the D-5 change, which they do not use, and were not repeated. `AUTH-02` failed on both databases before D-5 |
| AC-05 | Pass | Build: 165 lists, 2,990 files, no private files. Browser reviews on throwaway data: `review-deployment`, `review-auth-01a` (7 roles), `review-web-polish-01`, `review-pub-03`, `review-certificates-bulk` (real ZIP and PDF) |
| AC-06 | Pass | 1,447 files, 63,570,015 bytes, last written 25 December 22:12, as before |
| AC-07 | Pass | **Staging** (`dpl_DRY5vKhRdEJr6moCpnWnQXqMZGrF`): `smoke` on 6 routes; a forged Google reply is refused; the owner signed in with Google and out ("Yes, it worked"). **Production** (`dpl_av2WWdHsAKUgqNXrHb8qR5gSt4Hu`): `smoke` on 6 routes, 7 public pages answer 200 and `robots.txt` too, 3 staff pages lead to sign-in, Google sign-in starts at the right address, no real-looking phone number on the contacts page, no runtime errors. Nobody signed in with Google on production after the release |

**Not run:** the other safety groups and `npm run test:ui`.

**Hourly uptime check: turned off** on 26 December 2026 at the owner's request. It worked when started by hand, but by 16:20 UTC GitHub had missed 14:17, 15:17 and 16:17; the cause was not found ([runbook](../../operations/DEPLOYMENT.md#uptime-check)).

**GitHub security settings:** at the owner's word ("Yes, do all three", 26 December 2026) vulnerability alerts, secret scanning and push protection are on. First result: no secret alerts, and one medium alert, the `esbuild` of D-4.

## Also corrected here

Records that still called finished work open: the roadmap's status lines, decisions D-01 and D-02, the unticked last steps of `BUG-26`, `LEAVE-01A`, `UX-01` and `DEP-01B3`, and the alert email of `DEP-01C` (AC-12). No rule or approval was changed.

## Recovery

`git revert` of the package commit and `npm ci` restore the earlier versions. There is no migration. On Vercel, go back one build.
