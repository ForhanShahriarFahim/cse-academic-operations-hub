# Institutional decisions and open gates

Reconciled initially: 30 September 2026 (Asia/Dhaka). Status clarification: 26 October 2026, D-03 updated to reflect the later recorded SAFE-01 acceptance. Other institutional gates retain their recorded scope; this planning pass grants no new institutional approval.

Use the [roadmap](../ROADMAP.md) for order, [requirements](../PRODUCT_REQUIREMENTS.md) for behavior and [glossary](../../CONTEXT.md) for terms. Technical architecture choices remain in [ADRs](../architecture/ADR-001-academic-operations-boundaries.md). Record owner, actual evidence, status, effective term and affected modules when resolving a question. Unspecified owners/dates remain unknown. This repository register is distinct from the future SET-01 application feature.

## D-01 — First administrator

Status: **done.** Google sign-in was verified live on staging and on production on 26 December 2026 ([AUTH-01B](../specs/AUTH-01B/spec.md), [DEP-01C](../specs/DEP-01C/spec.md)). Retain the owner's existing personal Google account for first administrator. Configure the exact address privately at bootstrap; keep it out of public issues and this register. Evidence: recorded owner choice in the prior execution plan and AUTH-01 (#1). Effective scope: first-admin bootstrap. Gate: approved credentials and live sign-in/out/provider verification.

## D-02 — Public contact scope

Status: **implemented** in [AUTH-01A](../specs/AUTH-01A/spec.md) (18 December 2026) and first used for `Spring 2027 v1` ([PUB-01](../specs/PUB-01/spec.md)). The rest of this section is the original record. Evidence: recorded owner choice in the prior execution plan and AUTH-01 (#1); source sections below. Effective scope: the approved Summer 2026 published routine version.

the owner selected the checked-in Summer 2026 routine transcription as the publication source: [teacher table, §4](../source/CSE_SUMMER_2026_ROUTINE_V1_6.md#section-4-list-of-teachers), [HSC/Diploma CR tables, §5](../source/CSE_SUMMER_2026_ROUTINE_V1_6.md#section-5-list-of-class-representatives), and [departmental query table, §6](../source/CSE_SUMMER_2026_ROUTINE_V1_6.md#section-6-department-contacts--coordinators-for-any-query). Teacher names/codes, listed email and personal mobile; CR name/batch/mobile; and listed query role/mobile may appear in the approved public routine package. This is **not** permission to expose unrelated teacher/student directory fields or draft contacts. Preserve the source/version and allow a later correction/opt-out through a new approved version; never silently alter an older published snapshot. Two teacher mobile fields and some email fields are absent; Diploma 23rd CR is not listed; `UT` is an upcoming-teacher placeholder, not a named person. Render absence explicitly, not as invented data. Existing redaction remains until #1 implements and tests this allowlist and #3 clears publication blockers. The originally supplied PDF is not available at its earlier local path during this planning pass, so verify the transcription against the original before approval if it becomes available.

**Later terms (23 December 2026, owner, [CON-01 D-3](../specs/CON-01/spec.md#decisions-for-the-owner)):** mobiles of class representatives and query contacts may also be published after Summer 2026, person by person. A "Print mobile" tick decides. People filled in from the earlier term keep their setting; a new or replaced person starts unticked until they agree.

## D-03 — Next feature priority

Status: historical priority fulfilled. The owner selected SAFE-01 (#2) before master-data editing; it was subsequently approved, accepted and merged on 30 September 2026 ([acceptance](../specs/SAFE-01/verification.md)). This decision does not approve the next feature. The current proposed sequence and local-first agreement are in the [local delivery plan](../plans/LOCAL_DELIVERY_2026-10-26.md); each new slice still needs its own scope approval.

## D-04 — Missing specification and source sign-off

Status: **resolved 26 December 2026 (owner).** The original specification was not found. Asked whether the portal's current rules are then final, the owner replied: "Yes I am accepting portal current rule." The rules in the portal and the decisions in this register are the reference from now on; the missing file no longer blocks anything. Summer 2026 is over and is not corrected (D-05). This is the portal owner's decision; no department signature is recorded. History: Can `pundra-cse-academic-portal-specification.md` be restored, and who signs off the decision count and Summer 2026 corrections? Documented Settings shows 21 decisions while older context claimed 31; reconcile against the original rather than infer missing choices. Owner/approver and effective term: pending source confirmation. Affects SET-01 (#14), RUT-03 (#3) and related policy work.

## D-05 — Routine source corrections

Status: unresolved. Confirm teacher codes `SI`, `AS`, `MNI`, `HUH`, NB-508/NB-608 lab use and HSC-25B Saturday–Tuesday replacements for imported Friday entries. Do not invent names, capabilities or placements. The recorded import has 13 blockers. Owner/approver: institutional coordinator to be identified. Effective term: Summer 2026. Affects RUT-03 (#3); retain before/after source evidence. **Update, 23 December 2026:** the owner confirmed that Summer 2026 is over, so its routine will not be corrected or published. The room, teacher and joint-class questions stay open for the next term; they are in the [question sheet](../specs/RUT-03/question-sheet.html).

## D-06 — Policy authority and separation of duties

Status: **resolved.** **Timetable exceptions and attendance (26 December 2026, owner):** asked who approves them and whether the approver must be a different person, the owner replied "Go with your recommendation" and "Not necessarily". The recommendation is the rule the portal already applies, so no code changed:

| Action | Who |
|---|---|
| Mark a class as an approved timetable exception (a note is required) | Routine coordinator or system administrator |
| Set different days or periods for a batch | The same, or an academic administrator |
| Lock attendance; reopen, void or restore locked or voided attendance (a reason is required, except for locking) | Academic or system administrator |
| Attendance rounding | Two decimals for marks and one for percentages, for everyone. A different rule would be a change to the portal |

For these actions the same person may ask and approve; the history shows who did it. Routine publication and extra-class claims still need two people, as decided below. **Routine publication (25 November 2026, owner, [GOV-01A D-2](../specs/GOV-01A/spec.md#owner-decisions-approved-as-recommended-on-25-november-2026)):** the person who submits a routine version and the person who approves it must differ, with no fallback; approvers are those assigned the department approver role (or system administrators). **Extra-load claims and payment status (11 December 2026, owner, [GOV-01B D-2](../specs/GOV-01B/spec.md#owner-decisions-approved-as-recommended-on-11-december-2026)):** teachers (`submit_extra_load`) submit their own claims (or system administrators broadly); `review_extra_load` is held by `department_approver`, `academic_administrator` and `system_administrator` (removed from `accounts_officer`) with strict no-fallback separation of duties forbidding a reviewer from approving/rejecting/revoking a claim they submitted or that pays their own linked teacher record; `record_extra_load_payments` is held by `accounts_officer` and `system_administrator` to batch and mark already-approved claims paid without modifying academic records (and never paying their own linked teacher record). Policy changes follow SET-01B D-3. Affects SET-01 (#14), ATT-03/04 (#10/#11), GOV-01 (#15). Preserve current rules/history until reviewed effective changes exist.

## D-07 — Operational ownership

Status: **owners named 26 December 2026** under [DEP-01C](../specs/DEP-01C/spec.md) (#19): the portal owner holds all seven duties in the [deployment runbook](../operations/DEPLOYMENT.md#before-anything-else). Open: a second holder of the backup keys. Recovery evidence for production is still to come. History: deferred to DEP-01 (#19) by the owner on 30 September 2026 when accepting SAFE-01 (#2). SAFE-01 closed without it because its recovery tooling only touches disposable targets. Name owners for encrypted backups (including backup keys), restore drills, PostgreSQL hosting and Google OAuth credentials. Effective scope: staging/production operations. Affects SAFE-01 (#2), AUTH-01 (#1), DEP-01 (#19). Production requires named owners and recovery/provider evidence.

## Gate handling

Answer questions when their issue is planned; independent work needs its own approval. Keep redaction until the source-bounded contact projection is implemented/tested and an approved routine is published. Preserve history; never invent academic facts. Internal deployment must pass operational/identity/recovery gates; official public publication additionally needs source correction and institutional approval. This document grants no deployment authorization.
