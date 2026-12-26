# Audit log

What the audit agents checked, found, fixed and left for you. Newest run first. The rules are in [how the audit works](../operations/AUDIT_AGENT.md).

## Feature review — SEC-01 packages with known security problems, 26 December 2026

An independent read-only `code-auditor` compared the old and new sign-in library, checked every changed package against the registry, and read the document changes. **6 findings (1 Medium, 5 Low), none in the running app.** The sign-in change (`src/lib/auth/provider.ts`) was made during the review and was read too: correct and needed.

| Finding | Result |
|---|---|
| The build and the first test run were older than the sign-in change | Static checks, the build and the accounts, permissions and log-privacy groups were run again on the final code |
| Some development tools were released only days ago, one of them that day | Accepted: they came with the fixes, have no install script and passed npm's signature check. The two-week rule is now stated for the site's own packages only |
| Two package descriptions were inaccurate; the image address of Next.js exists even though no page uses it | Corrected in the [record](../specs/SEC-01/spec.md) |
| The new Next.js would rewrite a heading in `AGENTS.md` | Heading changed now |
| `DEP-01C` said two different things about AC-12 | Aligned |

**Found by the existing test, not by the auditor:** the accounts group failed on both databases with the new library, because text such as `"true"` from Google was accepted one step further than before. No sign-in was possible. Corrected and passing.

## Feature review — DEP-01C hourly uptime check, 26 December 2026

An independent read-only `code-auditor` read `.github/workflows/uptime.yml` and ran its step three ways: live site (passes), test alert (fails on purpose), unreachable address (fails after 3 tries). **No findings.** It confirmed that the workflow needs no permission or secret and uses about 15 of the 100 free database hours a month. It did not run it on GitHub.

## Feature review — DOC-02 second part: architecture, name, header and YouTube text, 26 December 2026

An independent read-only `code-auditor` checked the uncommitted changes on `codex/doc-02` against the code. **6 findings (1 Medium, 5 Low), all corrected.** All were sentences in the documents. It found no code defect and no private data, and confirmed the chapter times and that no original name, contact or teacher code is shown.

| What was wrong | Now |
|---|---|
| The overview said a later policy change never recalculates past marks or payments. That is true only for completed terms | It says what a new version changes in the running term |
| The list of files that save records left out the one for students | Added |
| "A change and its audit record are one transaction" ignored personal tasks, which are not audited on purpose | It says academic records, and names the exception |
| The possible answers of an action left out "only some rows were saved" | Added |
| "The public pages read only that copy" was too broad: they also read the institution's name and logo | It says the routine is read only from that copy |
| The DOC-02 record still said that no application file changed | Updated, with the build result |

The corrections were checked directly (diagrams, links, the code behind the first finding); they were not sent to a second auditor pass.

## Feature review — DOC-02 README, guides and project video, 26 December 2026

An independent read-only `code-auditor` read the `main..codex/doc-02` diff, opened every screenshot and sampled the video. **7 findings (2 Medium, 5 Low), all corrected on the branch.** It found no lost operator instruction, no original name, phone number or email address, and no command that does not exist.

| What was wrong | Now |
|---|---|
| Three invented teacher codes in the pictures and the video were codes that real teachers use, one of them for the same person, beside that person's real classes and load | New codes exclude every original code, each picture is also scanned for codes before it is saved, and all screenshots, the preview and the video were made again. The first versions were never pushed |
| "Look around without an account" led to a sign-in page nobody could pass | The README uses `--print-cookie` and says where to paste the line |
| The first-administrator steps printed a link while the server was stopped | A fifth step starts the server and opens the link |
| The user guide claimed to cover every part and page; its publishing steps left out the second person | It is described as the main workflows, the missing pages are listed, and the approval step is there |
| "Need Microsoft Edge" is true only on Windows | The README says what to install elsewhere |
| The record ticked the audit before it ran, and its privacy note did not mention codes | Both corrected |

The corrections were checked directly (link check, code scan of every captured page, a look at the new pictures and frames); they were not sent to a second auditor pass.

## Feature review — WEB-POLISH-01 icons, OpenGraph, robots.txt, cache guard & Google race hardening, 26 December 2026

An independent read-only `code-auditor` read the full `main..13e8e46` diff on `codex/web-polish-01` before delivery. **4 findings (3 Medium, 1 Low), all confirmed and corrected on the branch.** It confirmed `src/lib/public-routine.ts` cache keying, `assertTermContext()` placement, `deepFreeze()` caller safety, runtime `resolveMetadataBase()`, `X-Robots-Tag: noindex` parity, and zero private data in metadata/icons/OG assets.

| What was wrong | Now |
|---|---|
| `Disallow: /terms` in `robots.txt` prefix-matched `/terms-of-use` under RFC 9309, blocking crawlers from the Terms of use page | Added explicit `Allow: /terms-of-use` (length 13 > 6) in `src/lib/site-metadata.ts` and RFC 9309 prefix-resolution assertions in `verify-site-metadata.ts` and `review-web-polish-01.ts` |
| A mid-callback admin email rename right after `linkAccount` (Race 2) could still let Better Auth's stale post-link `updateUser` flip `auth_user.email_verified = true` on the unverified renamed address | `session.create.before` in `src/lib/auth/provider.ts` atomically restores `emailVerified = false` when no matching Google link exists before refusing the session; Race 2 now asserts `emailVerified === false` |
| Because Drizzle adapter runs non-transactionally by default, a mid-registration suspension or rename on a brand-new invited Google account could commit an orphaned `auth_user` row | Added `databaseHooks.user.create.before` plus conditional orphan `auth_user` cleanup in `account.create.before` (only when 0 `auth_account` and 0 `auth_session` rows exist), verified by Races 3a & 3b asserting `0` orphan rows |
| `review-web-polish-01.ts` checked only any `https?://` host on `og:image`/`twitter:image`, and `auth-matrix-scenarios.ts` did not test direct-SQL `md5` snapshot invalidation, LRU cap, or active-term-to-`none` | Tightened `review-web-polish-01.ts` to assert exact runtime `BETTER_AUTH_URL` origin on `og:url`/`og:image`/`twitter:image`, and added direct-SQL `md5` invalidation, LRU cap=4, and active-term `none` assertions in `auth-matrix-scenarios.ts` |

The corrections were verified directly (`npm run audit:checks` 51/51, `AUTH-02` and `AUTH-01A` on PGlite & PostgreSQL 17.11, `CIRCLE_NODE_TOTAL=4 npm run build` + `check-build-files.ts`, and `npx tsx scripts/review-web-polish-01.ts`); they were not sent to a second auditor pass.

## Feature review — PUB-03 About, Privacy & Terms pages, 26 December 2026

An independent read-only `code-auditor` read the full `main..9fa8dc6` diff on `codex/pub-03` before delivery. **3 findings (2 Medium, 1 Low), all confirmed and corrected on the branch.** It found no database record leak on `/`, `/about`, `/privacy`, or `/terms-of-use`, and confirmed signed-in zero-role accounts on `/` still redirect to `/forbidden` before `DashboardView` runs and anonymous protected routes (including `/terms`) still redirect to `/login`.

| What was wrong | Now |
|---|---|
| Moving `/` out of `(portal)` into `src/app/page.tsx` removed the `(portal)/error.tsx` boundary between `PortalFrame` and `DashboardView`, so an `ActiveTermUnavailable` error when no term is active crashed out of the portal shell instead of keeping the sidebar and term-unavailable banner | `DashboardView` catches `ActiveTermUnavailable` and renders a link to `/terms` inside `PortalFrame`'s banner |
| Hiding the `.no-print` table of contents inside the 2-column grid on `/privacy` and `/terms-of-use` squeezed body text into the `13rem` left column when printed, and `flex flex-col` on `/public/routine` risked Chromium print pagination issues | Added `print:block` to the doc grids, `PublicInfoShell`, and `/public/routine`'s wrapper |
| `scripts/review-pub-03.ts` accepted a `#main` URL hash without verifying focus moved to `#main`, did not check print content width/wrapper display, and could skip temp-folder cleanup if seeding threw | Strictly asserts `document.activeElement.id === "main"`, checks print content width (`>= 450px`) and `display: block` on `/public/routine`, and wraps seeding in the outer `try/finally` cleanup |

The corrections were verified directly (`npm run audit:checks` 50/50, `CIRCLE_NODE_TOTAL=4 npm run build`, and `npx tsx scripts/review-pub-03.ts`); they were not sent to a second auditor pass.

## Feature review — DEP-01C search-engine rule (D-6), 26 December 2026

An independent read-only `code-auditor` read the diff on `codex/dep-01c` before it was committed. **2 findings, both Low, both corrected.** It found no other public response that shows the contacts. It did not open the data, so a phone number typed into a free-text note is not ruled out.

| What was wrong | Now |
|---|---|
| Vercel also serves the contacts page as data at `/public/routine/official.rsc`, which the new `noindex` rule did not cover | The rule covers that address too, and `smoke` checks it |
| `smoke` fails on the address of a single Vercel build, because Vercel adds its own `noindex` there | The script and the runbook say to use the site's main address |

The corrections were verified directly (a check of seven addresses against the rule, the build, both compiled checks, types, lint and domain tests) and were not sent to a second auditor pass.

## Feature review — AUTH-01B Google sign-in fix (G-1), 25 December 2026

An independent read-only `code-auditor` read the full diff on `codex/auth-01b` before it was committed. **2 findings, both Low; one corrected, one left open.** It found no way for an address Google has not verified to get an account, a link or a session, and the new check refuses cases the old setting let through.

| What was wrong | Now |
|---|---|
| The new Google test said an invited account "is activated" without checking it | Checks that the account is active, with exactly one `user.activate` audit row |
| If an administrator changes an account's email during the moments of its first Google sign-in, the old Google address can keep a session on the account. The removed setting happened to stop this | **Open, not changed.** The window is a few database round trips, the person was allowed in a moment earlier, and turning Google off or suspending the account ends the session. Possible later fix: compare the address again when the session is created |

The correction was verified by rerunning the sign-in group on PGlite and PostgreSQL; it was not sent to a second auditor pass.

## Feature review — PUB-02, 25 December 2026

An independent read-only `code-auditor` read the full diff against `main` on `codex/pub-02` before it was committed (`30c0622`). **3 findings, all Low, all corrected on the branch.** It found no public path that still shows check results and no staff output that changed; its own comparison of old and new staff output was byte-identical in 64 combinations.

| What was wrong | Now |
|---|---|
| The automated check would not notice if the public page or CSV asked for the check results, or sent whole batch records to the browser; only the compiled review would | The domain check also reads the choice made by the public page and route; the specification says which check proves what |
| The product requirements still listed the warning status for every CSV | Says staff exports only (PUB-02 D-1) |
| `review-pub-02.ts` could leave its server or folder behind if the browser failed to close | The server is always stopped, and the folder deletion retries |

The corrections were verified directly and were not sent to a second auditor pass: typecheck, lint and domain tests, the build, and both compiled reviews (`review-pub-02.ts`, `review-fix-03.ts`).

## Feature review — DEP-01B3 staging script, 25 December 2026

An independent read-only `code-auditor` read the full `main..340d729` diff on `codex/dep-01b3`: the specification and `scripts/verify-staging.ts`. **13 findings (6 Medium, 7 Low), all corrected on the branch.** It found no way to restore into or delete the wrong database, and no password in output or command lines. The script has only run on this computer, never against a hosted database.

| What was wrong | Now |
|---|---|
| `check-db` passed on any PostgreSQL version | Requires 17 |
| `check-db` passed a `portal_app` with too many rights, as a provider's console may create, or with grants missing | Checks role attributes, memberships, and rights on the database, schemas, every table and sequence, and the migration journal |
| A backup kept with `--keep-dir` could never be opened, because its only key was deleted | `--keep-dir` and `--key-file` are required together, both outside the repository |
| A lost connection, Ctrl+C or a tool that failed to start left the decrypted dump and the key on disk | All three clean up; leftovers of a killed run are named at the next start |
| `backup-drill` passed with an empty source | The source must be at this app's migrations and hold academic terms |
| `backup-drill` accepted pooled addresses, which can make a correct restore look different | Refused, with a request for the direct address |
| Low: a missing-tools message was hidden; `ssl=true` weakened TLS for the PostgreSQL tools; tool errors could show row values; the HSTS check refused a longer value; an unloaded database or the "temporarily unavailable" page passed; one failed deletion stopped the others; the restored copy's missing grants were not mentioned | Corrected; the last is now in the [deployment runbook](../operations/DEPLOYMENT.md#backup-drill) and covered by the self-test |

The fixes were verified directly and were not sent to a second auditor pass: `self-test` on disposable PostgreSQL 17.11 (with new cases for extra and missing rights, opening a kept backup, a lost connection and the restored copy's grants), a Ctrl+C probe, `npm run audit:checks` (50/50) and `CIRCLE_NODE_TOTAL=4 npm run build`.

## Feature review — FIX-04, 25 December 2026

An independent read-only `code-auditor` read the full `main..HEAD` diff (`422891d`, `deed50a`) on `codex/fix-04` before delivery. **2 findings (1 Medium, 1 Low) in `class-group-start-form.tsx` and `scripts/review-fix-04.ts`, both confirmed and corrected on the branch (`00fa713`).** `src/components/account/form-bits.tsx`, `src/components/batches/batch-form.tsx`, and all `TextField`/`PasswordField` callers had **0 findings**.

| What was wrong | Now |
|---|---|
| `sortRows()` in `class-group-start-form.tsx` placed `BUS-3101` (which has outside students *and* no teacher yet) in `Students from other departments`, so `Tick all 42` swept a teacherless vacancy into bulk selection | Partitioned `No teacher yet` (`previous.rows.length === 0`) first so `Students from other departments` holds the 41 staffed outside groups (`Tick all 41`) and `No teacher yet` holds all 3 vacant groups (including `BUS-3101`, which retains its outside-audience prompt and hidden confirmation when individually ticked) |
| `scripts/review-fix-04.ts` only checked clean load on `/batches/[id]/edit`, leaving the rewritten `Stream` `<FieldError>` path unexercised | Triggers the protected-stream validation error on `/batches/[id]/edit`, verifies `aria-invalid="true"` and `aria-describedby` (`-error` + `-hint`), and checks 0.0 px alignment + WCAG 2.1 A/AA axe rules |

The follow-up fixes were verified directly with `npm run audit:checks` (50/50), a clean `CIRCLE_NODE_TOTAL=4 npm run build`, and both compiled Edge reviews (`scripts/review-fix-04.ts --check` and `scripts/review-routine-carry.ts --groups`, with visual screenshot inspection); they were not sent to a second auditor pass.

## Feature review — FIX-03, 24 December 2026

An independent read-only `code-auditor` read the full `main..HEAD` diff (`9a88657`, `5c024d6`) on `codex/fix-03` before delivery. **5 findings (3 Medium, 2 Low) in the print CSS and review script, all confirmed and corrected on the branch.** `src/lib/auto-schedule.ts`, `scripts/verify-auto-schedule.ts`, `src/components/routine-view-controls.tsx`, and all other print pages (`OfficialRoutinePackage`, `TeacherRoutine`, `TermCalendar`, `ExpectedClasses`, `RoomOccupancy`, `ResourcePrintDocument`, `ExtraLoad`, `Certificates`) had **0 findings**.

| What was wrong | Now |
|---|---|
| `scripts/review-fix-03.ts` rendered `official-package.pdf` under `media: "screen"` (producing a broken 7-page clipped PDF without checking page count), measured print overflow at `1440 px` instead of A4 width (`1047 px`), and skipped `/routine` print | Emulates `media: "print"` before measuring and printing Official package (`pdfPageCount === sheetCount`), measures print overflow at `1047×718` with exact day-count assertions, seeds off-grid + OD entries, and tests `/routine` `printOnly` day (`1` page) and week (`4` pages) views |
| `.routine-print-day > footer` lacked `break-inside: avoid` (splitting signature lines from labels on tall days), and multi-pattern `<caption>` could orphan on a page break | Added `break-inside: avoid` on `.routine-print-day > footer`, moved multi-pattern group headings to `<h3 class="routine-group-caption">` with `aria-labelledby` and `break-after: avoid`, and added scoped `@page routine-day { size: A4 landscape; margin: 7mm 9mm; }` |
| `.routine-col-custom` (`56px`) crushed off-grid cards and collapsed `<Clock3>` to `3.1 px` | Widened `.routine-col-custom` to `90px` in print and added `shrink-0` on `<Clock3>` (`8 px` verified in print) |
| `/routine` rendered `<PageHeader>` (`Routine builder`) above `RoutineDocument`'s own header in print | Wrapped `<PageHeader>` in `no-print` on `src/app/(portal)/routine/page.tsx` |
| Fallback `<Landmark size={23} />` icon overflowed the shrunk `22px` print emblem circle | Sized `.routine-print-day > header > div:first-child svg` to `13×13 px` in print |

The follow-up fixes were verified directly with `npm run audit:checks` (50/50), a clean `CIRCLE_NODE_TOTAL=4 npm run build`, and `npx tsx scripts/review-fix-03.ts --check` (with visual PDF inspection); they were not sent to a second auditor pass.

## Feature review — FIX-02, 24 December 2026

An independent read-only `code-auditor` read the full `main..HEAD` diff (`426802d`, `570e25a`, `62de360`) on `codex/fix-02` before delivery. **One Medium finding, confirmed and corrected on the branch (`815df3c`).** All other seven parts (D-1 through D-7) were checked and found sound.

| What was wrong | Now |
|---|---|
| Clicking a date or `+ N more` on `/leave/calendar` opened `/leave/away`, where `awayOn` dropped departed teachers with historical approved leave (and `RangeGrid` only built its teacher list from `days[0]`), making Leave calendar and Who is away disagree | `awayOn` keeps any departed teacher who has approved leave on that date (while still excluding them from Teaching/Free and rendering blank instead of "Free" in `awayCell`), and `RangeGrid` unions teachers across all days in the range. Verified by domain test (`verify-leave.ts`) and browser review (`review-fix-02.ts`) |

## Run 2 — what run 1 did not cover, 24 December 2026

**In short:** five reviewers read the screens, tools and tests that run 1 had not opened, at `543336c`. They found 50 problems; with the batch form fault already known from FIX-01 that makes 51. 50 are fixed, and one waits for your decision. A sixth reviewer then read the finished fixes and found five gaps in them, which are corrected.

**State:** merged into local `main`. Nothing was pushed, and the real data was not opened.

### Most serious

| # | What was wrong | Now |
|---|---|---|
| A1 | Room maintenance chosen for one day could be saved for all seven, because the ticks came back after the impact review. A corrected day could also be dropped with "Nothing changed" | Saved for exactly the chosen days; each review needs its own tick |
| D1 | A substitute could record a class as extra load, and the change notice said it was taught, although a holiday was added for that day later | Refused with the reason; the notice and My routine say "Not held" |
| B1 | The routine builder crashed on a day that has classes but no periods | The classes are shown with their own times |

### Before the real next term

| # | What was wrong | Now |
|---|---|---|
| A2 | After its review, Prepare next term showed other choices than yours. What it saved was right. Review activation and the commitment link had the same fault | The form keeps showing your choices |
| A3 | A second press of Save on a class group, or on cancelling or restoring an offering, applied your version over another person's change without showing it | You must reload first |
| A4 | Teacher pages rounded units: 15.04 looked like 15.0 | Two decimals, as on Workload |
| A5 | A class group taught by SI, AS, MNI or HUH could not be edited | It can |
| A6 | A correct entry was refused once after switching the batch or the action | Accepted |
| — | The batch form's question closed by itself when a save was refused (found in FIX-01) | It stays until you answer |

### Routine

| # | What was wrong | Now |
|---|---|---|
| B2 | On a phone, a class on a day without periods for its batch was missing | Listed |
| B3 | Moving by keyboard: Enter on Cancel saved the move | It cancels |
| B4 | The dashboard could say 100% while a class was missing | Counted for each class group, rounded down |
| B5 | Submitting again after a version without contacts showed 0 numbers, although the ticked box would publish them | Shows what the box will publish |
| B6 | Download CSV failed for a program without teaching days | A file with headings only |
| B7 | Validation counted groups with too many minutes as gaps | Not counted |
| B8 | People without a routine role read "Approved, unchanged" for a routine that had changed | Nothing is claimed about changes |
| B9 | A booking without dates outside the periods was hidden; "in effect since" a future date; stale ticks in bulk print | Corrected |

### Certificates, extra load, settings and accounts

| # | What was wrong | Now |
|---|---|---|
| C1 | A bulk run could be recorded for good under another batch or course | Changing the source clears the recipients |
| C2 | Typing a name on an unreadable Excel row issued it without its Student ID and other cells | The row stays refused until the file is corrected |
| C3 | A custom "Position" column was printed as the grade | The template's own labels come first |
| C4, C5 | The designer treated a change made during a save as saved, and lost work when you followed a link | It stays "unsaved", and leaving asks first |
| C6 | A very large signature, logo or spreadsheet gave an error page or was sent for nothing | A message with the size limit |
| C7 | Change password could fail without a word | Says why |
| C8 | Exporting "Returned / Closed" gave every claim | Only those |
| C9, C10 | The extra-class form could show the wrong teacher's courses, and offered teachers actions that are always refused | Only teachers you may record for |
| C11 | A teacher's own claim linked to pages the teacher may not open | Plain text, and back to their own claims |
| C12 | The register's export and pages used filters that were not applied | They match the list |
| C13 | Duplicate warnings stopped after 5,000 certificates, and only 200 runs were listed without saying so | All are checked; the page says when the list is cut |
| C14 | A reissue filled in a term or default that the original did not have | What was empty stays empty |
| C15 | A refused bulk issue asked for a refresh, but had no button | The button appears |
| C16 | A revoked setup link still looked usable; Google was offered where it is not set up | Corrected |

### Class changes, leave, tasks and attendance

| # | What was wrong | Now |
|---|---|---|
| D2 | The make-up form could save a teacher it did not show | Every teacher that is saved has a box |
| D3 | Editing a monthly task in February moved the series from the 31st to the 28th | Keeps its day |
| D4 | Leave said "no limit" when the allowance was not set, on paper too | "allowance not set" |
| D5 | "Show all" on My day did nothing for claims | Works |
| D6 | Class changes did not say that a date follows another day's routine | Says so |
| D7 | The duty list missed leave after the end of the term | Marked |
| D8 | An application lost its teacher's name once that teacher had left | Named |
| D9 | "To decide" followed the page's filters | The true number |
| D10 | A tick made while a course's teachers were loading was lost | The list waits |
| D11 | Attendance history said "Try again" without a way to do so | A button |

### Tools and tests

| # | What was wrong | Now |
|---|---|---|
| E1 | The recovery guide had the portal running while a second command opened the same database, which can damage it | Stop the portal first; the order is corrected |
| E3 to E8 | Six groups of checks would have passed with the feature broken. The drag test accepted a refused move as a success | They fail when it is broken |

The reviewer found no way for the planned backup and rehearsal (TERM-01) to change, skip or wrongly verify your real data. This was read, not run.

### Needs your decision

None of these blocks anything. Until you decide, the portal works as described. *(Items 1, 2, 3 and 5 are resolved in [FIX-02](../specs/FIX-02/spec.md), accepted and merged into `main` on 24 December 2026; item 4 stays as-is.)*

1. **Future payment date.** A payment batch can be marked paid with any future date, and then cannot be changed. Refuse dates after today?
2. **Contacts when submitting again.** The box "Include approved public contacts" starts ticked, even if you left it out the last time. Remember the last choice?
3. **Administrator recovery (E2).** `npm run auth:bootstrap` can choose an account whose Google sign-in is off, and then says that Google will work. It does not; `--reset-link` does. May the command switch Google on for that account?
4. **A class held on a closed day (D1).** If a substitute did teach it and took the roll-call, a coordinator must add a make-up before it counts as extra load. Keep it so, or let the roll-call count?
5. **Teachers who have left (D8).** Their approved leave is missing from the leave calendar. Show it to everyone, or leave it out as now?

### Fixes without their own test

Read by two agents, but neither tested nor tried in a browser for the fault itself: A4 to A6, B5, B7 to B9, C2, C7, C9 to C16, D4 to D11, the batch form, and the locked menus in C1.

### Left open

- `scripts/review-*`, and parts of some test scenarios, were only searched.
- The importer marks a class without a room as "Confirm the class time" ([FIX-01](../specs/FIX-01/spec.md)). No class has that mark now.

### Checks and merge

| Check, on the final code | Result |
|---|---|
| Typecheck, lint, all 48 domain tests | Passed |
| 15 safety groups, each on PGlite and PostgreSQL | All 30 passed. AUTH-01A on PostgreSQL ran out of time twice, with no error in the test itself; it passed on the third run in 79 seconds |
| Production build | Passed; Windows blocked a process stop at the end of one run |
| Browser reviews on made-up data | [`review-audit-02.ts`](../../scripts/review-audit-02.ts), `review-next-term.ts` and `review-leftovers.ts` passed |
| Browser tests on sample data | 98 passed, 1 skipped: routine builder, page-wide checks, teacher routines and records, periods, commitments and accounts |
| Fresh review of the finished changes | 5 gaps found and corrected. The corrections were tested, but not reviewed again |

| Commit | Contents |
|---|---|
| `729b531` | Planning forms, class changes, leave, tasks: A1 to A6, D1 to D11 |
| `7f41c9a` | Routine: B1 to B9 |
| `50d5241` | Certificates, extra load, settings, accounts: C1 to C16 |
| `28ad67e` | Tests and recovery guides: E1, E3 to E8 |
| `f936c06`, `bb4f6fe` | The browser review, and the corrections after the fresh review |

## Feature review — FIX-01, 24 December 2026

An independent reviewer read the changes on `codex/fix-01` before you were asked to accept them. **One small finding, confirmed and corrected on the branch.**

| What was wrong | Now |
|---|---|
| On the course and room forms, "Leave without saving?" closed by itself if a save was refused while it was open. Nothing typed was lost | It stays until you answer. A browser check fails without the correction |

The batch form had the same fault. It is older than this work and was corrected in run 2; see the [specification](../specs/FIX-01/spec.md).

## Feature review — RUT-07, 24 December 2026

An independent reviewer read the changes on `codex/rut-07` before you were asked to accept them. **No error in how the routine chooses its batches.** Five small findings, all confirmed and corrected on the branch:

| What was wrong | Now |
|---|---|
| The new browser check looked at the wrong day and could not pass | Checks Sunday |
| The same check would also have passed without the correction | Fails without it |
| No test showed that a current batch keeps its own day exceptions | A domain test does |
| With no batch in the term, the builder said that no periods were set | Says that no batch is in the term, with a link to Batches |
| Days & periods still counted the extra day of a batch that has left | No longer counted; the exception stays in the list |

The older safety tests then showed one side effect, described in the [specification](../specs/RUT-07/spec.md): an unused batch without a semester can be deleted after a publication.

## Follow-up — future extra classes, 24 December 2026

**Approved ("Yes, refuse them", 24 December 2026) and merged into local `main`.** An extra class entered by hand can no longer have a date after today. It is recorded on its date or later, as was already the rule for classes linked to a make-up or a substitute. The date field stops at today, and the server refuses a later date. Records that already exist are not changed.

A fresh reviewer found no defect in the change. All 14 related safety groups (PGlite and PostgreSQL), typecheck, lint, the domain tests and the production build passed. `git revert cfe0453` undoes the rule.

## Run 1 — full audit, 23 December 2026

**In short:** five reviewers read the code at `b312cde` and found 33 separate problems. All 33 were checked again and are real; the final browser tests then showed one more (B1). 27 are plain defects. Seven needed your decision, and you approved all seven recommendations ("Yes, all seven", 23 December 2026). A sixth reviewer then read the finished changes and found 5 mistakes in them, which were corrected.

**State:** all 34 are fixed and merged into local `main`. Nothing was pushed, and the real data was not opened.

### Most serious

| # | What was wrong | Now |
|---|---|---|
| M1 | Extra load: a manual teacher row was refused whenever a rate or amount was typed. An earlier fix (HARDEN-01) caused this | Typed amounts are saved exactly |
| R1 | A coordinator limited to CSE could undo a copied or suggested set that held other departments' classes | Refused, with the reason on the page |

### Extra load and certificates

| # | What was wrong | Now |
|---|---|---|
| M2 | Amount in words ignored paisa: 601.50 was "Six Hundred Two taka" | "Six Hundred One taka and Fifty paisa only"; sheets print 601.50 |
| M3 | University and department names were not filled in on certificate forms | Filled in from the institution profile |
| M4 | *Decision 1.* The same extra class could be recorded and paid twice | A second record at an overlapping time is refused, and My day stops offering it |
| M5 | Two departments with one certificate prefix blocked each other | The second department must choose another prefix |
| M6 | Picking a second student kept the first one's course or batch | Replaced; text you typed stays |
| M7 | Reissuing from an archived template silently used another template | You are asked to choose one |
| M8 | The certificate register export stopped at 5,000 rows without saying so | All rows are exported |
| M9 | A manual claim could be submitted without a payment policy, and then never approved | Refused at submission |

### Attendance, class changes and leave

| # | What was wrong | Now |
|---|---|---|
| A2 | A voided roll-call could be restored to a cancelled class or a withdrawn make-up | Refused |
| A3 | My day hid pending leave whose dates had passed | Shown until it is decided |
| A4 | The attendance form still applied a cancellation that needs review | It follows the schedule |
| A5 | *Decision 2.* Withdrawing a cancellation could double-book a room, teacher or batch | Refused, naming the class in the way |
| A6 | The expected-class report counted cancellations that no longer apply | Same rule as the schedule |
| A7 | A roll-call and a cancellation at the same moment could both succeed | One waits for the other |
| A8 | *Decision 5.* Marks could be 0.01 too low when the maximum is 7 or 7.5 | Exact half steps round up, finished terms included |
| A9 | "Recorded after the leave" was missing between midnight and 6 AM | Uses the Dhaka date |
| A10 | The change notice CSV could show broken characters in Excel | Marked as UTF-8, like the other exports |

### Routine, rooms and periods

| # | What was wrong | Now |
|---|---|---|
| R2 | *Decision 3.* An approved class on a day its stream does not teach was missing from the public page, CSV and official print | Shown, in published routines too |
| R3 | *Decision 4.* A moved class could still print its old time | The stored time is always printed, in published routines too |
| R4 | "Check a date" for a room ignored the dates of other departments' bookings | Dates are respected and shown |
| R5 | Undo could fail for a class with no teacher or room, and lost its dates | The class comes back exactly as it was |
| R6 | Two people saving the same periods at once could overwrite each other (PostgreSQL) | The second person is asked to reload |

### Accounts, privacy, data and tools

| # | What was wrong | Now |
|---|---|---|
| P2 | *Decision 6.* A temporary administrator could leave the portal with no administrator | One without an end date always stays; the recovery command works when nobody is left, suspended administrators included |
| P3 | *Decision 7.* The class changes page could reveal a pending leave request | No leave wording until approval, and the link to the request is no longer sent to the browser |
| P4 | A long password with many emoji could be set but never used | It works; both limits now count characters |
| D1 | Deleting a teacher who had only a duty, leave, class change or claim crashed | Refused with the reason |
| D3 | A mistyped safety-test name ran nothing and still looked like a pass | It fails; several names can be given |
| D4 | `db:reset` failed on a development database with leave records | Leave records are cleared too |
| D5 | An interrupted first load was later called "ready" | A warning is printed. It does not stop the start, so real data can never be locked out by it |
| D6 | A teacher whose code was changed could be deleted although a published routine names them | Earlier codes are checked too |
| D7 | The student workbook tests were in no test run | Part of the domain tests |
| B1 | The batch form still used an old browser pop-up | The portal's own dialog |

### Old tests that were changed

`verify-routine-projection.ts` expected an approved Friday class to be missing from the HSC pages. That was problem R2, so the test now expects the class to be shown.

`load-basis-scenarios.ts` recorded one class at the same time again and again, which decision 1 now refuses. Each attempt has its own date, so every refusal still tests its own rule.

`commitments.spec.ts` (browser) waited for a button whose label and next page TERM-01 changed on purpose. It now follows the new steps.

### Fixes without their own test

| # | Why, and what was done instead |
|---|---|
| A7 | Needs two PostgreSQL requests stopped at an exact moment. The lock order was read by two agents |
| A9 | One date expression on two pages; the date function has its own tests |
| D5 | Needs a process killed half-way through a load. The path was read |
| M7 | Browser form only. The type check and a reading of the form cover it |
| M9 | The sample term always has a policy. The refusal is the same one that recorded claims already use |

### Left open

- **Future extra classes:** settled on 24 December; see the follow-up above.
- **Old browser pop-ups** remain on the course and room forms (4 files). They work, but do not look like the rest of the portal, and the browser test does not see them. *Corrected in FIX-01, 24 December 2026.*
- **Bangla text in the bulk certificate ZIP** may use a fallback font on the first download. Not proven; it needs a check in a browser. *Proven and corrected in FIX-01, 24 December 2026.*
- **Not reviewed in full:** some screen components, the room pages and parts of the scripts. Finding nothing there does not mean they were checked. *Covered in run 2.*

### Checks and merge

| Check, on the combined code with CON-01 | Result |
|---|---|
| Typecheck and lint | Passed |
| Domain tests | All 47 steps passed |
| Safety groups, PGlite and PostgreSQL | All 108 passed. Three needed a rerun: one ran out of time while memory was short, and two were the changed test above |
| Production build | Passed |
| Browser tests on sample data | 100 passed, 2 skipped. 2 failed at first for reasons older than this audit (B1 and the TERM-01 button); both were put right and pass |
| By hand on sample data | 23 pages opened without errors; a manual row of 3 classes at 250.50 saved as 751.50 |
| Fresh review of the finished changes | 5 mistakes found and corrected. A second review of those corrections found 1 more, also corrected (reissue for the same student kept losing its course) |

| Commit | Contents |
|---|---|
| `93dc2ae` | Accounts, teacher records and tools: P2, P4, D1, D3 to D7 |
| `480cb60` | Certificates: M3, M5 to M8 |
| `ce76f2f` | Routine, rooms and periods: R1 to R6 |
| `c7b1811`, `0bdc773` | Extra load, attendance, class changes and leave: M1, M2, M4, M9, A2 to A10, P3 |
| `db940b7` | B1 and the browser test |
| `b70c04e` | The same-student correction to M6 |

The safety groups ran before B1, which changes only one form's pop-up and two function names. The build, typecheck, lint, domain tests and the affected browser tests were run again after it.

### CON-01 review, `b312cde..1378081`

An independent reviewer read the delivery at that session's request: **no findings.** It read the code and ran one small script; CON-01's own tests passed in the run above.
