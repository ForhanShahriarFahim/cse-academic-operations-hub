# PUB-03 — About, privacy and terms pages

Combined specification, sole checklist, verification record and handoff.

Issue: part of [#19 DEP-01](https://github.com/ForhanShahriarFahim/cse-academic-operations-hub/issues/19); answers finding F-13 of [DEP-01C](../DEP-01C/spec.md).
Status: **Accepted by the owner ("accept and merge", 26 December 2026) and merged into local `main`; nothing pushed.**
Updated: 26 December 2026 (Asia/Dhaka)
Branch / base: `codex/pub-03` from local `main` (`9d53b6e`); one checkout/writer, no additional worktrees.

## Authorization

On 26 December 2026 the owner said "Write the privacy and terms pages", after being told that the wording would be drafted for approval first. That covers **T-01**: inspection, this document and the wording. Code, a push and any change at Google need the owner's approval.

The same day (26 December 2026, Asia/Dhaka), the owner answered **D-1 to D-5** and authorized implementing `PUB-03`:
- **D-1 (alternative):** publish in the owner's own name (**Forhan Shahriar Fahim**, independent project created and operated for CSE academic operations at Pundra University of Science & Technology — not an official department/university website).
- **D-2 (alternative):** show the owner's public contact email (`dfahim432@gmail.com`, already listed in `README.md`).
- **D-3 (recommended):** keep the current retention behavior (past-term academic history kept, nothing deleted automatically, departed accounts closed).
- **D-4 (alternative):** make the **About** page the root `/` landing page for signed-out visitors (while signed-in staff still land on the portal Dashboard at `/` and signed-in zero-role accounts still redirect to `/forbidden`), keep `/about`, `/privacy`, and `/terms-of-use` directly accessible signed-out or signed-in (using `/terms-of-use` because `/terms` is already the portal's Academic terms route `src/app/(portal)/terms/page.tsx`), and add `no-print` links to the three pages on the public routine pages, sign-in/gate pages, and portal sidebar menu.
- **D-5 (recommended):** disclose Google Fonts in the Privacy page as drafted.

This authorizes **T-02 to T-04** (committing the approved wording/spec, implementing the pages and links, running required checks + compiled Edge/axe/print verification + read-only `code-auditor` review). It does not authorize opening `.data/`, pushing, changing Google Cloud settings, or merging into `main` before acceptance.

## Problem

Google sign-in works only for up to 100 listed test users. To open it to everyone, Google asks for public links to a home page, a privacy policy and terms of service, and the portal has none of them.

## Inspected facts (26 December 2026)

| ID | Finding | Evidence |
|---|---|---|
| **F-1** | **Google also wants a home page.** It must be public, say what the app does and why it asks for Google data, and link to the privacy policy. A page that is only a sign-in form is not accepted. | [App home page](https://support.google.com/cloud/answer/13807376) |
| **F-2** | **The privacy policy** must say which data is used, how, how it is stored, shared, protected, kept and deleted. It must be a web page on the home page's domain, linked from the home page and inside the app. | [Privacy policy](https://support.google.com/cloud/answer/13806988) |
| **F-3** | **The free address is probably usable.** Google already lists `cse-academic-ops.vercel.app` itself as an authorised domain of the project. Its help also asks for proof of ownership in Search Console; whether that works for this address is not tried yet. | Branding page of the Google project; [verification requirements](https://support.google.com/cloud/answer/13464321) |
| **F-4** | **Google's reviewers and visitors must be able to open the pages,** so the links can be given to Google only after the site is opened ("open it", DEP-01C stage C). | DEP-01C D-7 |
| **F-5** | **What the portal keeps:** names, emails, phones, designations, teaching load, extra-class payments, leave with reasons and files, student IDs, enrolment and attendance, certificates, accounts, tasks, a history of changes, and per sign-in the browser type and IP address. From Google: name, email, picture address, account ID and sign-in tokens. The picture is not shown. | `src/db/schema.ts`; `src/lib/auth/provider.ts` |
| **F-6** | **No advertising, analytics or mail sending** exists. The only cookie needed is the sign-in session. | Search of `src` and `package.json` |
| **F-7** | **Every page loads its fonts from Google,** so Google sees each visitor's IP address. | `src/app/layout.tsx` |
| **F-8** | **No rule says how long records are kept.** The portal has no way to delete a student or an account; accounts can be suspended. | Institutional decisions; delete calls in `src/lib` |

## Proposal

Three public pages in the portal's own style, with the wording shown in the [sketch](mockups/index.html): `/about` (also served at `/` when signed out), `/privacy` and `/terms-of-use` (`/terms` already belongs to Academic terms). They need no sign-in and read no records except optional institution header details. The sketch holds the approved wording.

## Decisions for the owner

| ID | Recommended rule | Alternative |
|---|---|---|
| **D-1** | **You confirm that the department agrees to these pages,** because they speak in its name. Let the head of the department, or whoever handles legal questions, read them. I describe what the portal does; this is not legal advice, and I have not checked Bangladeshi law. | Publish them in your own name as the portal's owner |
| **D-2** | **A department email address as the contact.** It is shown publicly, and requests about personal information arrive there. | Your own address, which Google already shows at sign-in |
| **D-3** | **"Records of past terms are kept as academic history, nothing is deleted automatically, and accounts of people who leave are closed."** This is what the portal does today. | Name a period, such as 5 years. The portal would then need a way to delete, which is separate work |
| **D-4** | **Links to the three pages** at the bottom of the public routine, the sign-in page and the portal's menu. They are left out of prints. The portal's first address still leads to sign-in. | Make the About page the first page for visitors |
| **D-5** | **Mention the Google fonts now,** as the wording does. | Serve the fonts from the portal itself, so that Google sees no visitor; a small separate change |

**Out of scope:** the steps at Google (links, ownership proof, "Publish app"), which follow once the site is open and need the owner's word; Bangla versions; deleting records; a consent banner, because there is no tracking.

## Acceptance criteria

| ID | Criterion | Evidence |
|---|---|---|
| AC-01 | Signed-out `/`, `/about`, `/privacy` and `/terms-of-use` open with 200 OK and the approved owner-run wording (`Forhan Shahriar Fahim`, `dfahim432@gmail.com`, `26 December 2026`), and show no record from the database except the institution's name and logo. | Text comparison; HTTP check |
| AC-02 | Google's points in F-1 and F-2 are each covered on `/` + `/about` and `/privacy` (and linked from `/` and `/about`). | Checklist against the pages |
| AC-03 | The links of D-4 are present on `/public/routine`, `/public/routine/official`, `/login` (gate layout), and the portal menu, and are absent (`display: none`) from prints. | Browser and print check |
| AC-04 | 1440, 390 and 320 px without sideways scrolling; 0 WCAG 2.1 A/AA violations; usable by keyboard (including Skip to content). | Edge and axe |
| AC-05 | Signed-in staff at `/` still reach the Dashboard, signed-in zero-role accounts at `/` still redirect to `/forbidden`, anonymous protected routes (`/publications`, `/students`, `/access`, `/terms`) still redirect to `/login`, and the public routine behaves as before. | Required checks; affected safety groups; compiled Edge check |

## Checklist

- [x] **T-01** Inspect, write this document and the wording; sketch checked at 1440, 390 and 320 px (0 overflow, 0 axe violations).
- [x] **T-02** Owner answers D-1 to D-5 (26 December 2026); recorded and committed with updated approved wording in [mockups/index.html](mockups/index.html).
- [x] **T-03** Build `/about`, `/privacy`, `/terms-of-use`, signed-out `/` landing page (keeping signed-in `/` dashboard & `/forbidden` gate), and D-4 `no-print` links.
- [x] **T-04** Checks (`audit:checks`, affected safety groups on PGlite & PostgreSQL 17.11, `npm run build`, compiled Edge 1440/390/320/print/axe review), `code-auditor` review, [audit log](../../reviews/AUDIT_LOG.md).
- [x] **T-05** Owner accepted ("accept and merge", 26 December 2026); merged `--no-ff` into local `main` (branch retained, not pushed). A push and a production release need the owner's word.

## Verification record (26 December 2026)

Route collision caught during build: `/terms` is already owned by Academic terms (`src/app/(portal)/terms/page.tsx`), so Terms of use lives at `/terms-of-use` and all links point there while `/terms` remains protected for staff.

| Check | Result |
|---|---|
| `npm run audit:checks` (typecheck, lint, 48 domain tests) | Pass — 50 of 50 steps (`179 s`) |
| `CIRCLE_NODE_TOTAL=4 npm run build` + `check-build-files.ts` | Pass — 160 lists, 2,716 files, 64.3 MB total, 30.8 MB largest route, 0 private files |
| `npm run test:safety -- AUTH-01A DEP-01A` (PGlite & PostgreSQL 17.11) | Pass — 5 of 5 groups; `.data/pglite-summer-2026` untouched |
| `npx tsx scripts/review-pub-03.ts` (compiled Edge, disposable PGlite) | Pass — AC-01..AC-05, 0 DB canary leaks, 0 px overflow at 1440/390/320 px, 0 WCAG 2.1 A/AA axe violations, Skip-to-content focus on `#main`, print link hiding & print width verified; 7 desktop/mobile captures visually inspected |
| Independent `code-auditor` review (`main..9fa8dc6`) | 3 findings (2 Medium, 1 Low), all corrected and re-verified ([audit log](../../reviews/AUDIT_LOG.md#feature-review--pub-03-about-privacy--terms-pages-26-december-2026)) |

Note: `AUTH-01A` and `DEP-01A` ran before the 3 small audit fixes (which touched only `dashboard-view.tsx`, `public-info-pages.tsx`, `public/routine/page.tsx`, and `review-pub-03.ts` — no Server Actions, route handlers, auth/db modules, or migrations).

## Handoff

`PUB-03` is accepted and merged `--no-ff` into local `main` (branch `codex/pub-03` retained; nothing pushed). Local `.data/pglite-summer-2026` untouched (`1,447` files, `63,570,015` bytes); leftover `.tmp/db-move/copy-nk9Ik4` (72 files) deleted per owner instruction. **Next:** Step 2 `WEB-POLISH-01` (favicon/app icon, OpenGraph social preview + `metadataBase`, `robots.ts`, optional public-routine cache guard for Neon free tier, optional Google email-change race hardening) from local `main`, inspection and specification first.

Leave `next-env.d.ts`, `output/perf-01/verified-pglite.json` and `output/perf-01/verified-postgresql.json` uncommitted; they were modified before this work.
