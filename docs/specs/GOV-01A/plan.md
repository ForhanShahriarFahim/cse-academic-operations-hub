# GOV-01A — Implementation plan

[Issue #15](https://github.com/ForhanShahriarFahim/cse-academic-operations-hub/issues/15) · Approved · 25 November 2026, Asia/Dhaka

Branch `codex/gov-01a` from local `main` at `bb242a9`. [Specification and decisions](spec.md) · [Workflow sketches](mockups/index.html)

## Proposed approach

- **Storage.** Forward-only migration `0025` adds `routine_publication_requests`:
  - `term_id`, `status` (checked against `submitted`, `approved`, `published`, `rejected`, `withdrawn`, `closed`), `content_fingerprint`, `change_summary`, and a small `digest` JSON with class, warning and change counts;
  - `submitted_by_user_id` and `submitted_at`; `decided_by_user_id`, `decided_at` and `decision_note`; `closed_at`, `close_reason` and `withdraw_note`;
  - `published_version_id` (foreign key to `schedule_versions`), `published_by_user_id` and `published_at`.

  Check constraints keep each status consistent with its fields. A partial unique index allows one `submitted` or `approved` request per term. Existing tables and rows are not changed.
- **Rules.** A database-free module computes the content fingerprint from `buildSnapshot` output without `generatedAt` and `versionNumber`, the class-level comparison (matched by routine class id), and the transition rules: allowed states, capabilities, the submitter-is-not-approver rule and note lengths. Domain tests cover all of them.
- **Writes.** `src/lib/publication-request-actions.ts` holds `submit`, `approve`, `reject`, `withdraw` and `publish`. Each runs in the term write context, takes the BUG-25 publication lock, rereads the request, recomputes the fingerprint, writes its row change and one audit event in one transaction, and returns the shared `ActionResult` (`stale`, `conflict`, `denied`). `publish` reuses the body of today's `publishActionInTerm` and adds the request link. The old direct `publishAction` is removed from the term actions. A term switch closes open requests in the same transaction that changes the active term.
- **Reads.** The Publications loader adds the open request, its recomputed fingerprint and changed flag, the comparison with the published version, the request history, and per-version submitter and approver names. The Overview loader adds a single flag for the notice.
- **Interface.** The publish panel becomes a request card with one state per row of the spec's state table, with role-aware actions and confirmation dialogs. The version history table gains the approval trail. The Overview page gains the notice. The ATT-02 feedback and the existing dialog and focus rules are reused.

## Approval record

- 25 November 2026, owner: "Start GOV-01", in reply to the question of which item to inspect next. This starts GOV-01 inspection and specification from local `main`. It does not approve implementation.
- 25 November 2026, owner: "Approve as recommended", in reply to "Approve D-1–D-7 as recommended?". D-1–D-7 are accepted unchanged and implementation of T-03–T-05 is authorized. Institutional migration and the out-of-scope items are not authorized.

## Tasks

- [x] T-01 — Inspect issue #15, the GOV-01 requirements, D-06, BUG-25, SET-01B and the current publication code. Present this specification, its decisions and the sketches.
- [x] T-02 — Record and commit the owner's decisions and implementation approval. Update D-06 in the decision register for routine publication only.
- [x] T-03 — Add migration `0025`, the fingerprint, comparison and transition rules with domain tests, and the five audited actions. Remove direct publishing. Covers AC-01–AC-05 and AC-07.
- [x] T-04 — Add the request card, the review comparison, the version-history approval trail and the Overview notice. Covers AC-06 and AC-08.
- [x] T-05 — Verify on disposable data: both adapters, migration recovery, output fingerprints, a new safety group, the affected safety groups and compiled Edge review at desktop, 390 px and 320 px with two review users (coordinator and approver). Record the evidence and a runnable owner review. Covers AC-01–AC-09.
- [x] T-06 — Record owner acceptance and merge into local `main`. #15 stays open for GOV-01B.

## Verification and delivery

Run typecheck, lint, domain tests and the default build with disposable configuration. Add a SAFE-01 group for both adapters covering:

- migration from a populated database, with existing versions unchanged;
- each transition with allowed and refused capabilities, self-approval refusal, note bounds and blockers;
- stale fingerprints, changed drafts, withdrawal, term switch closure and two concurrent publishers;
- backup, restore and reapply, and before/after fingerprints of public routine, archive, CSV and A4 outputs.

Re-run the BUG-25, SET-01B, OD-01B and room-maintenance publication groups. Extend the UX review fixture with a coordinator and an approver account. Review compiled Edge with keyboard and axe. If the default Turbopack build fails, report its actual result and the isolated Webpack result, as in earlier deliveries.

## Current checkpoint and exact handoff

- **25 November — accepted and merged locally at `bfba7d8`.** Acceptance `f2f7c1d` covers delivery `8a5b626`. The merged tree is identical to the verified branch. **Next:** the owner starts GOV-01B (claim review and payment status, the rest of #15) or RUT-05 / #39 (next in the delivery sequence), or chooses another item, from local `main` with inspection and specification only. Nothing new is authorized.
- **25 November — delivered for owner inspection.** T-03–T-05 are implemented and verified on `codex/gov-01a` ([verification](verification.md)).

> GOV-01A is complete locally. #15 stays open for GOV-01B. Start the next item from local `main` with inspection and specification only. Migrating the institutional database to `0022`–`0025` stays a separate, backed-up, owner-approved operation.
