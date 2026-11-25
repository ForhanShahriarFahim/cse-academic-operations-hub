# GOV-01A — Reviewed routine publication

[Issue #15](https://github.com/ForhanShahriarFahim/cse-academic-operations-hub/issues/15) · Approved by the owner · 25 November 2026, Asia/Dhaka

[Implementation plan](plan.md) · [Desktop and phone sketches](mockups/index.html) · Requirements: [GOV-01](../../PRODUCT_REQUIREMENTS.md#gov-01--publication-and-payment-approvals) · Open authority question: [D-06](../../decisions/INSTITUTIONAL_DECISIONS.md#d-06--policy-authority-and-separation-of-duties)

GOV-01A is the first slice of #15: reviewing and approving the routine before it is published. Extra-load claim review and payment status are a later slice (GOV-01B), and #15 stays open for them.

## Problem and inspected baseline

Inspected on local `main` at `bb242a9`.

- **One person, one press.** `/publications` has one action, **Validate & publish new version** (`publishAction`, `src/lib/actions.ts:432`). Anyone with `approve_publication` can publish the live working draft at once. That is the `department_approver` and `system_administrator` roles. Nobody else looks at it first. The coordinator who builds the routine (`manage_routine`) cannot publish, and cannot ask for publication either.
- **No record of approval.** `schedule_versions` stores `published_by`, `published_at` and an optional change summary. There is no submitter, no approver, no decision note and no rejected attempt. The audit event `publish` records only the publisher.
- **What is already safe and stays.** Publication rechecks blockers and room maintenance against current data inside one transaction. BUG-25 serializes publishers of a term with an advisory lock, refuses a stale page (`expectedLatestVersionId`) and keeps one number per version. Snapshots are immutable. The public viewer and archive read only `published` and `superseded` rows, and `frozenPublication` redacts contacts.
- **Approval already works this way for policy.** SET-01B D-3 lets one person propose a policy change and another approve it, against a fingerprint of the impact the approver saw. The server refuses self-approval, and if no second approver exists, nothing can be approved. GOV-01A reuses that model.
- **Gaps in the issue's acceptance.** Issue #15 asks that "unapproved or blocking-conflict routines cannot become public" and that "every transition has actor, time, and reason". Today the blocking-conflict part holds, but the approval part does not exist.
- **Dependencies.** #25 (BUG-25 concurrency) is merged. #3 (RUT-03 source reconciliation) and the institutional decisions D-04, D-05 and D-06 are still open. They gate *official* public release, which this slice does not change (see D-7).

## Proposed delivery

1. **Submit.** A coordinator sends the working draft for approval with a change summary. The draft must have no blockers. The portal records exactly what was submitted.
2. **Review.** A department approver sees what changed compared with the published version, then approves or rejects it with a note. The submitter can never approve their own request.
3. **Publish.** Once approved, and while the draft is still exactly what was approved, a coordinator or approver publishes it. Only then does the public routine change.

Every step is audited with who did it, when and why. There is no longer any way to publish without approval.

## Required behavior

### Request states

| State | Meaning | Next |
| --- | --- | --- |
| Awaiting approval | Submitted; the draft is unchanged since then | Approve, reject or withdraw |
| Approved | Approved by someone other than the submitter | Publish or withdraw |
| Published | A version was created from it | Final |
| Rejected | Refused with a note | Final; submit again after changes |
| Withdrawn | Withdrawn by the submitter | Final |
| Closed: changed | The draft changed, or the term changed, before publication | Final; submit again |

At most one request per term is *awaiting approval* or *approved*. Final requests stay in history and are never deleted.

### What is approved

At submission the server builds the publication content exactly as publishing would, then stores its fingerprint and a short summary (class, warning and change counts). The content covers classes, rooms, teachers, audiences, verified commitments, breaks, the time grid, issues and publication metadata. It excludes the generation time and version number.

On every later read and action the server recomputes the fingerprint from current data. If it differs, the request is **changed since submission**. It cannot be approved or published. The page says so and links to the routine. The first action that finds the change closes the request as *Closed: changed*, and the submitter or another coordinator submits again. Routine editing is never locked during review.

### Comparison for the approver

The review shows the draft against the currently published version (or "First publication for this term"):

- classes added, removed or changed, grouped by day, with the field that changed (day, time, room, teacher, audience or course);
- the count of blockers (always zero to submit) and warnings;
- links to the working routine, teacher and room views, which show exactly the submitted content while it is unchanged.

The comparison matches classes by their routine class id. A class moved to a new slot is shown as *changed*, not removed and added.

### Who can do what

| Step | Capability | Rule |
| --- | --- | --- |
| Submit | `manage_routine` | Draft has no blockers; no other open request; change summary 3–500 characters |
| Approve | `approve_publication` | Not the submitter; optional note up to 500 characters; must match the fingerprint shown |
| Reject | `approve_publication` | Not the submitter; note 1–500 characters required |
| Withdraw | The submitter | Optional note up to 500 characters |
| Publish | `manage_routine` or `approve_publication` | Request approved and unchanged; blockers and room maintenance rechecked |

A system administrator holds both capabilities, but still cannot approve a request they submitted. If nobody but the submitter can approve, nothing is approved: the page says so, and there is no fallback.

### Integrity and audit

- Each step runs in the term's write context and takes the BUG-25 publication lock, so a submission, decision and publication of one term never interleave. Decisions and publication check the request's state and the page's fingerprint, and refuse with `stale` and no write if either moved.
- Publication keeps the BUG-25 checks, inserts the version, supersedes the previous one, links the request to the new version and marks it *Published* in one transaction.
- Each transition writes one audit event (`routine_request.submit`, `approve`, `reject`, `withdraw`, `close`, and the existing `publish`), with actor, time, note and fingerprint.
- Only the active term can have requests. Switching the active term closes open requests of the earlier term as *Closed: changed*. Completed terms are read-only.

### Screens

- **Publications** shows the current request as one card at the top. Its content and actions depend on its state and on what the viewer may do. History below shows earlier requests and versions.
- **Version history** gains *Submitted by*, *Approved by* and *Published by*, each with time and note. Versions published before GOV-01A read "Approval not recorded".
- **Overview** shows a notice to people who can act on an open request: "Routine version awaits your approval" for approvers who did not submit it, or "Approved routine ready to publish".
- All states (empty, awaiting approval, changed, approved, rejected, denied, stale, pending) work at desktop, 390 px and 320 px, and are keyboard-operable with labelled fields and announced results. Statuses are stated in words, not just color.

## Out of scope

- Extra-load claim submission, review and payment status (GOV-01B).
- Effective dates for routine versions, including the BUG-25 D-2 question about `effective_to`. RUT-05 / #39 owns effective-date schedules.
- Official public release. The redaction and source sign-off gates (D-04, D-05, RUT-03) are unchanged. The public viewer shows the published version as it does today.
- Email or push notifications, multi-level approval chains, approver assignment per department, and scheduled publication.
- Changing published versions, snapshots, exports or prints.
- Migrating the institutional database.

## Acceptance criteria

| ID | Observable condition | Verification method |
| --- | --- | --- |
| AC-01 | Only `manage_routine` holders submit. Submission with blockers, a second open request, a missing or long summary, or a completed term is refused with no write. A valid submission stores the fingerprint, summary and submitter, writes one audit event and leaves published versions and the public viewer unchanged. | Domain tests; both-adapter safety group |
| AC-02 | Only `approve_publication` holders decide. The submitter is refused even with both capabilities. Rejection needs a note. A decision against a changed fingerprint or a moved state is refused as `stale` with no write. Each decision writes one audit event. | Safety group; permission matrix |
| AC-03 | Only an approved, unchanged request can be published, by `manage_routine` or `approve_publication`. Publication rechecks blockers and maintenance and keeps the BUG-25 lock and stale guards. The version links to its request, and the public viewer changes only then. No other server path publishes. | Safety group, including two concurrent publishers |
| AC-04 | Any change to the published content after submission shows as *changed since submission*, blocks approval and publication, and closes the request on the next action. Withdrawal works only for the submitter. A term switch closes open requests. | Safety group |
| AC-05 | The comparison lists exactly the added, removed and changed classes and their changed fields, and treats a moved class as changed. | Domain tests with fixtures |
| AC-06 | Version history shows submitter, approver and publisher with times and notes. Earlier versions read "Approval not recorded". Existing versions, snapshots, public routine, archive, CSV and A4 outputs are byte-identical before and after migration. | Before and after fingerprints |
| AC-07 | Forward-only migration `0025` adds the request table with state constraints and one-open-request-per-term, and changes no existing row. Backup, restore and reapply succeed on populated PGlite and PostgreSQL copies. | Both-adapter migration evidence |
| AC-08 | The states in "Screens" work at desktop, 390 px and 320 px with keyboard access, labels, focus, announcements and no page-wide overflow. | Compiled Edge review with axe |
| AC-09 | Typecheck, lint, domain tests, the default build and the affected safety groups pass, or an unavailable check is recorded as pending. No institutional database is opened or migrated. | Recorded commands and results |

## Owner decisions (approved as recommended on 25 November 2026)

| ID | Question | Recommendation |
| --- | --- | --- |
| D-1 | How does a routine reach publication? | Submit → approve or reject → publish, as above. Remove direct publishing. Store requests in their own table (`0025`), so version numbers stay reserved for published versions and rejected attempts leave no gaps. |
| D-2 | Who may do each step, and may one person do two? | As in "Who can do what". The submitter and the approver must differ, with no fallback. The publisher may be the submitter or the approver: the two-person control sits on the approval. This answers D-06 for routine publication only. Claims and attendance corrections stay open. |
| D-3 | What exactly is approved, and what happens if the routine changes during review? | The fingerprint of the content that would be published. Any later change, including commitments or contacts that appear in the publication, closes the request and needs a new submission. Editing is never locked. |
| D-4 | What does the approver see? | The class-level comparison with the published version, warning counts, the coordinator's summary, and links to the live routine views. No separate candidate rendering, because approval requires the draft to be unchanged. |
| D-5 | Which notes are required? | Change summary 3–500 to submit, note 1–500 to reject, optional notes to approve or withdraw. All are kept in history. |
| D-6 | Should anything show outside Publications? | An Overview notice to people who can act on an open request. No email or push notifications. |
| D-7 | What stays as it is? | Effective dates (deferred to RUT-05, including BUG-25 D-2). The public viewer and redaction. Official-release gates D-04, D-05 and RUT-03. Earlier versions, shown as "Approval not recorded". The disposable review fixture's direct seed publication, which stays as a test tool only. |

## Sources

- Issue #15, read on 25 November 2026 (open, no comments).
- [GOV-01 requirements](../../PRODUCT_REQUIREMENTS.md#gov-01--publication-and-payment-approvals); [roadmap row 11](../../ROADMAP.md); [local delivery plan row 22](../../plans/LOCAL_DELIVERY_2026-10-26.md).
- [BUG-25 specification](../BUG-25/spec.md) (lock, stale guard, open D-2); [SET-01B D-3](../SET-01B/spec.md#d-3--propose-review-approve) (second-person approval pattern).
- Code: `src/lib/actions.ts` (`publishAction`), `src/db/schema.ts` (`schedule_versions`, `audit_events`), `src/lib/auth/policy.ts`, `src/app/(portal)/publications/page.tsx`, `src/components/publish-panel.tsx`, `src/lib/term-publication.ts`, `src/lib/public-routine.ts`.
