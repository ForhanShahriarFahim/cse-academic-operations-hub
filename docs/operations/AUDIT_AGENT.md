# Audit agent — how it works

Set up on 23 December 2026 at the owner's request: *"set a subagent/agent … that audit the codebase and fix issues/errors if present. So, that will work as a reviewer and fix and merge automatically. Also keep log so that I can understand."*

The results are in the [audit log](../reviews/AUDIT_LOG.md). This page holds the rules.

## The two agents

| Agent | Job | How many at once |
|---|---|---|
| [`code-auditor`](../../.claude/agents/code-auditor.md) | Reads one area or one diff and proves defects. Changes nothing. | Several, one per area |
| [`audit-fixer`](../../.claude/agents/audit-fixer.md) | Re-checks the findings, fixes, tests, logs and merges. | One only |

Reading runs in parallel because readers cannot disturb each other. Fixing does not: two writers in one folder would overwrite each other's files and change the branch under each other.

## When it runs

- **After each feature:** when the implementation and its own checks are finished, before the owner is asked to accept it. One `code-auditor` reads the branch's diff against local `main`. The feature's own agent fixes what is real on the feature branch. The feature itself still needs the owner's acceptance.
- **Full audit:** when the owner asks for one. Auditors read separate areas in parallel, then one `audit-fixer` works on `codex/audit-NN`.

## What may merge without asking

The owner's request of 23 December 2026 allows an audit fix to be merged into local `main` without a separate acceptance when **all** of these are true:

1. The defect is proven, not suspected.
2. The fix restores behaviour that is already approved or documented, or plainly intended. It adds no feature and no new rule.
3. It needs no migration or schema change, no new or upgraded dependency, and no institutional answer.
4. It does not widen anyone's access, show more private data, or change saved history, published routines or issued documents.
5. A check fails before the fix and passes after it. Where a check is not practical, the log says why and what was done instead.
6. Every check below passes, and a fresh `code-auditor` has read the finished diff.

Anything else is written in the log under "Needs your decision" and is not built.

## Checks before a merge

| Check | Command | Note |
|---|---|---|
| Typecheck, lint, all domain tests | `npm run audit:checks` | Runs them side by side; the same steps as the separate commands |
| Affected safety groups, PGlite and PostgreSQL | `npm run test:safety` with one or more group names; a name that matches nothing fails | At most two groups at once: the disk is slow, and more makes results unreliable |
| Production build | `npm run build` | Alone: beside other work it runs out of memory |

## Never

- Push, open pull requests or change GitHub issues.
- Open, migrate, seed or reset the institutional database in `.data/`.
- Merge when a check failed or was not run.
- Weaken a check to make it pass, or stage unrelated changes.
- Accept a feature on the owner's behalf.

## Undoing a fix

Fixes are committed one by one, or by area when several change the same files. The log names each commit and what it holds. `git revert <commit>` undoes that commit; ask an agent to undo a single fix inside an area.
