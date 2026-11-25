# GOV-01A — Verification

[Specification](spec.md) · [Plan](plan.md) · [Sketches](mockups/index.html)

## Verification, 25 November 2026 (Asia/Dhaka)

The owner approved D-1–D-7 unchanged. Every check below used disposable synthetic data: in-memory or temporary PGlite, disposable PostgreSQL 17.11 clusters (`SAFE01_PG_BIN=F:/AI/tools/pgsql-17.11/pgsql/bin`) and the disposable UX review database under `.tmp/ux-review`. No institutional database was opened or migrated. Migrating the institutional database to `0022`–`0025` remains a separate, backed-up, owner-approved operation.

### Commands

| Check | Result |
| --- | --- |
| `npm run typecheck` | Passed, no errors. |
| `npm run lint` (`eslint .`) | Passed, no findings. |
| `npm run test:domain` | Passed, including the new `verify-publication-review.ts` (comparison, digest, summary and note parsing, transition refusals) and the db-free import check for `publication-review` and `publication-fingerprint`. |
| `npm run test:safety` with `SAFE01_PG_BIN` | All 66 groups passed. The full run stopped at BUG-25 (PGlite): its invalid-page loop went through the test helper, which fills in a missing latest version, so `undefined` published instead of returning stale. The loop now calls the publish action directly. T-04 then failed because the helper created the synthetic approver inside a denied probe; the T-04 fixture now creates that approver up front and the success case expects the request table to change. Groups 1–33 passed in the full run, and BUG-25 and every later group passed when rerun by prefix after the fixes. |
| `npm run build` (default) | Passed (Turbopack, compiled in 4.1 min). Its one warning, filesystem tracing from the PGlite directory setting, predates this change. |
| Compiled review server (`npm run ux:review -- --fresh --publishable`, then `npm run ux:review`) with a synthetic reviewer (system administrator) and a synthetic department approver | Passed (below). |
| Playwright Edge sweep of `/publications` and `/` for both accounts at 1440, 390 and 320 px with axe (WCAG 2 A/AA, 2.1 AA) | 12 of 12 pages: no violations and no page-wide overflow. |

### New safety group: GOV-01A publication review (PGlite and PostgreSQL)

- A populated `0024` database (both fixture terms, publications, policy, attendance) migrated to `0025` adds the empty request table. Every existing table and sequence has an identical fingerprint, and repeating the migration changes nothing.
- Constraints refuse an unknown status, a malformed fingerprint, a short or untrimmed summary, self-approval, an approval without a decider, a rejection without a note, a publication without a version, withdrawal by someone else, a closure without a note, a submitted row carrying a decision, and a second open request in a term. The guard trigger refuses delete, reopening, editing the summary and skipping approval.
- No Server Action publishes directly. The old `publishAction` is gone and only the non-action publication core inserts versions.
- Submission, decisions, publication, changed-content closing and the term switch behave as listed under AC-01–AC-04 below.
- A cold PGlite backup and a separate restore, and an encrypted PostgreSQL backup and a separate restore, of a database holding a decided request have identical full fingerprints. Reapplying migrations to each restore changes nothing.

The existing publication groups now publish through the reviewed flow (submit, approve as a separate synthetic approver, publish): BUG-25 publication races and the database backstop, SET-01B term workspace, OD-01B commitments, room maintenance, batch boundary races, active-term and fresh-term actions.

### Compiled browser review

1. As the reviewer, the publishable draft was submitted with a summary. The card showed "Waiting for another approver", the comparison against v2 (one changed class) and the number of people who can approve.
2. As the approver, the Overview showed "Routine draft awaits your approval". On Publications, rejecting without a note showed the linked validation message. Approving opened a confirmation dialog and led to "Approved — ready to publish as v3".
3. As the reviewer, "Publish v3" opened a confirmation dialog. Publishing showed "Version 3 published (183 classes, 184 advisory warning(s) acknowledged)". Version history lists v3 with submitter, approver and publisher and their times. v1 and v2 read "Approval not recorded". The public viewer shows Publication v3.
4. At 390 px the reviewer submitted a second request with no class changes. At 320 px, as the approver, the note was typed and "Reject with note" was activated from the keyboard. The status region announced "Rejected. The coordinator can see your note and submit again." The reviewer then saw "The last request was rejected" with the note, a "Submit again" button, and the request under "Requests not published".
5. The version history table cells have right padding, so the headers no longer run together at narrow widths.

The *changed since submission* state was exercised by the safety scenario (the page data reports the change, approval and publication are refused, and the request is closed with an audit event), not in the browser. After rejection, the action buttons unmount and focus returns to the page; the outcome is announced through the status region.

Screenshots are in `.tmp/gov-01a/` (local, not committed).

### Acceptance criteria

| Criterion | Evidence |
| --- | --- |
| AC-01 | Safety submit scenarios (capability, summary bounds, blockers, second open request, one audit, no version); the SET-01B active-term and term-workspace groups, where all three request actions are refused for a stale or non-active term with no write; browser step 1. |
| AC-02 | Safety decision scenarios (capability, self-approval refused even with both capabilities, stale fingerprint, note required, one audit per transition) and the database separation-of-duties check; browser steps 2 and 4. |
| AC-03 | Safety publish scenarios (approved and unchanged only, viewer and stale version list refused, version linked to its request, publish audit names the request); BUG-25, OD-01B and room-maintenance groups through the reviewed flow; browser step 3. |
| AC-04 | Safety changed-content and term-switch scenarios; withdrawal limited to the submitter. |
| AC-05 | Domain tests: added, removed and changed classes with their fields; a moved class counts as changed; a first publication lists no changes. |
| AC-06 | Browser step 3. The migration check shows every existing table, including versions and snapshots, is identical after `0025`. The public routine, archive, CSV and A4 renderers were not changed, so their outputs from those rows are unchanged; they were not separately byte-compared. |
| AC-07 | Both-adapter migration, constraint, trigger, backup, restore and reapply checks. |
| AC-08 | Browser steps 1–5 with keyboard and the axe sweep at 1440, 390 and 320 px. |
| AC-09 | The commands table. No institutional database was opened or migrated. |
