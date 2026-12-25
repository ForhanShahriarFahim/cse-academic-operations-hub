# FIX-04 — Batch form alignment & outside-department tick-all

Combined specification, sole checklist, verification record and handoff.

Issue: none on GitHub yet. Noted during Spring 2027 term entry (`TERM-01` T-07) on 25 December 2026.
Status: **Accepted on 25 December 2026 ("Accept and merge and sync with GitHub"), merged into `main`, and synchronized to GitHub.** Real database `.data/` untouched.
Updated: 25 December 2026 (Asia/Dhaka)
Branch / base: `codex/fix-04` from local `main` (`6df5d72`); one checkout/writer, no additional worktrees.

## Authorization

On 25 December 2026, after completing `TERM-01` (T-05 & T-07) and reviewing the next options, the owner selected both **FIX-04** (align `Intake (optional)` with `Sort order` on `/batches/new`, and add a one-click tick-all control for the `"Students from other departments"` groups on `/terms/[id]/groups/start`) and **GitHub synchronization** (push `FIX-03` and `TERM-01` T-05/T-07 to `origin/main` and update GitHub issues), replying **"Finish both of this task."**

GitHub synchronization (`68b3ec7..6df5d72` pushed to `origin/main` and `#16` updated) completed first on `main`. This authorization covers T-01 through T-05 on `codex/fix-04` using disposable/synthetic data only. It does not authorize touching `.data/` or merging `codex/fix-04` into `main` before owner inspection and acceptance (amending `CRS-01E` D-3 adds a new UI control rather than a defect-only fix).

## Problem

1. **`Intake (optional)` does not align with `Sort order` on `/batches/new` (and `/batches/[id]/edit`).** Both fields sit side-by-side in a 2-column CSS grid (`sm:grid-cols-2`) without `items-start`. Because `Sort order` has a helper hint (`Signed whole number.`) and `Intake (optional)` does not, CSS Grid stretches the `Intake (optional)` `<TextField>` wrapper (`grid gap-1.5` without `content-start`) to match `Sort order`'s taller cell, distributing extra vertical space between `Intake (optional)`'s label and input box so the two inputs sit at different vertical offsets. In the first row, `Stream` also uses a different label/hint font scale (`text-sm` regular weight, `text-xs` hint) than `Batch label`'s `TextField` (`text-[13.5px]` semibold, `text-[12.5px]` hint).
2. **`Students from other departments` on `/terms/[id]/groups/start` requires 42 individual ticks.** Under `CRS-01E` D-3, only the `Ready` list received a `Tick all` button. During real Spring 2027 term entry, confirming 42 outside-department groups one by one added repetitive friction when all (or nearly all) still apply.

## Inspected facts (25 December 2026)

| ID | Finding | Evidence |
|---|---|---|
| **F-1** | **Outer 2-column grid stretches uneven cells and `TextField` lacks `content-start`.** `BatchForm` renders `mode === "identity"` inside `<div className="grid min-w-0 gap-4 sm:grid-cols-2">` (default `align-items: stretch`). `TextField` renders `<div className="grid gap-1.5 text-[13.5px]">` (default `align-content: normal`). When `Sort order` has a 3rd row (`hint`) and `Intake (optional)` has 2 rows (`label` + `input`), `Intake (optional)`'s auto tracks stretch vertically and push its `<input>` out of alignment with `Sort order`. | `src/components/batches/batch-form.tsx:40`, `src/components/account/form-bits.tsx:36-45` |
| **F-2** | **`Stream` in `BatchForm` uses a mismatched wrapper and label style.** `<label className="grid gap-1.5 text-sm">Stream<select ...>` differs from `TextField`'s `font-semibold text-[13.5px]` label and `text-[12.5px]` hint; aligning its wrapper/typography keeps both Row 1 (`Stream`/`Batch label`) and Row 2 (`Intake (optional)`/`Sort order`) pixel-aligned, including when validation errors appear on one side. | `src/components/batches/batch-form.tsx:40` |
| **F-3** | **`ClassGroupStartForm` already has a reusable `together` flag in `list()`.** Passing `together = true` renders `<button type="button">` (`Tick all <N>` / `Untick all <N>`) whenever `rows.length > 1`, calling `pick(rows.map(r => r.sourceGroupId), !all)`. Ticking an outside-department row automatically renders `<input type="hidden" name="outside" value={row.sourceGroupId} />`, so server-side confirmation (`class-group-start-store.ts:203-205`) stays enforced without server changes. | `src/components/class-groups/class-group-start-form.tsx:113-140`, `src/lib/class-group-start-store.ts:202-205` |
| **F-4** | **`Ready` and `Students from other departments` could share a count on smaller terms.** Adding `aria-describedby={id}` (linking each tick-all button to its section `<h2>`) preserves the short visual label (`Tick all 42` / `Untick all 42`) and existing accessible name while giving screen readers explicit section context. `No teacher yet` stays individual (`together = false`). | `src/components/class-groups/class-group-start-form.tsx:118-123` |

## Decisions (applied per owner authorization)

| ID | Rule | Rationale / note |
|---|---|---|
| **D-1** | **Align the identity grid in `BatchForm` and harden `TextField`.** Add `items-start` to `BatchForm`'s 2-column identity grid, add `content-start` to `TextField` (`src/components/account/form-bits.tsx`), move the hidden `command` input outside the 2-column grid, and style `Stream` with the same `grid content-start gap-1.5 text-[13.5px]` / `font-semibold` label / `FieldError` / `text-[12.5px]` hint structure as `TextField` (using `useId()` and `aria-describedby`). | Fixes `/batches/new` and `/batches/[id]/edit` alignment across normal and validation-error states, and prevents the same stretch bug in any other 2-column `TextField` grid. |
| **D-2** | **Enable `Tick all <N>` / `Untick all <N>` on `"Students from other departments"`** in `src/components/class-groups/class-group-start-form.tsx` (amending `CRS-01E` D-3) for staffed outside-department groups. Partition vacant groups (`previous.rows.length === 0`) into `No teacher yet` first so teacherless outside-audience groups (such as `BUS-3101`) remain individual while keeping their outside-audience prompt and server confirmation. Keep initial selection empty (`0` ticked), keep single-row untick working (flipping the button back to `Tick all <N>`), keep `aria-describedby={id}` on the button, and update the section helper text to clarify that ticking (or using Tick all) confirms outside students still attend and individual groups can be unticked. | Cuts full-term group start from ~45 clicks to 5 actions (`Tick all 101`, `Tick all 41`, 3 vacant groups) with zero server relaxation and zero teacherless vacancies swept into bulk selection. |
| **D-3** | **Verify with compiled Edge checks and existing safety suites.** Update `scripts/review-routine-carry.ts` (`--groups`) to exercise `Tick all 42` / `Untick all 42` + partial untick + save, and add `scripts/review-fix-04.ts` (`--check` and `--serve`) to check `/batches/new`, `/batches/[id]/edit`, and `/terms/[id]/groups/start` alignment, keyboard operation, `1440`/`390`/`320` px overflow, and WCAG 2.1 A/AA axe rules on disposable data under `.tmp/fix-04`. | Ensures pixel-level alignment and full form/server parity without touching `.data/`. |

**Out of scope:** schema migrations, server-action rule changes, relaxing `outside` confirmation in `class-group-start-store.ts`, `No teacher yet` tick-all, real `.data/` database, merging into `main` before owner acceptance.

## Acceptance criteria

| ID | Criterion | Evidence |
|---|---|---|
| AC-01 | On `/batches/new` and `/batches/[id]/edit` at `1440 px` (both clean load and after triggering validation errors on one column), `Intake (optional)` and `Sort order` share the exact same label top `y` and input top `y` (`<= 1 px` delta), and `Stream` and `Batch label` share the exact same label top `y` and control top `y` (`<= 1 px` delta); single-column stacking at `390` and `320` px has `0 px` horizontal overflow. | Compiled Edge bounding-box check & screenshots (`scripts/review-fix-04.ts --check`) |
| AC-02 | On `/terms/[id]/groups/start` (Summer 2026 source -> next term), `"Students from other departments · 41 groups"` shows `Tick all 41` (initial state `0` ticked). Activating it (including by keyboard) ticks all 41 staffed outside rows, renders all 41 hidden `outside` confirmation inputs, updates the Selection count & projected workloads, and flips the button to `Untick all 41`; unticking 1 row flips it back to `Tick all 41`; `Untick all 41` clears only outside rows without disturbing `Ready` ticks. `"No teacher yet · 3 groups"` (including teacherless `BUS-3101` with its outside-audience prompt) has no tick-all button. | Compiled Edge check (`scripts/review-routine-carry.ts --groups` & `scripts/review-fix-04.ts --check`) |
| AC-03 | Starting all 145 groups via `Tick all 101` + `Tick all 41` + 3 vacant ticks creates 145 groups with 42 outside audiences (`count unknown`) and preserves stale-page refusal; server-side `CRS-01D` refusal when an `outside` confirmation is omitted remains intact on both PGlite and PostgreSQL 17.11. | `scripts/review-routine-carry.ts --groups`, `CRS-01D` safety group |
| AC-04 | Both changed screens have `0 px` horizontal overflow at `1440`, `390`, and `320` px, keyboard operation, and `0` WCAG 2.1 A/AA axe violations. | Compiled Edge review (`scripts/review-fix-04.ts --check`) |
| AC-05 | `npm run audit:checks`, affected safety groups (`BAT-01A`, `CRS-01D`) on both PGlite and PostgreSQL 17.11, clean `CIRCLE_NODE_TOTAL=4 npm run build`, and an independent read-only `code-auditor` review of `main..HEAD` all pass, with `.data/` untouched and the review logged in `docs/reviews/AUDIT_LOG.md`. | Command output & `AUDIT_LOG.md` |

## Plan

**Files:**
- `src/components/account/form-bits.tsx`
- `src/components/batches/batch-form.tsx`
- `src/components/class-groups/class-group-start-form.tsx`
- `scripts/review-routine-carry.ts`
- `scripts/review-fix-04.ts`
- `docs/specs/FIX-04/spec.md`, `docs/reviews/AUDIT_LOG.md`

No migration, no new dependency, no server-action change.

- [x] **T-01** Inspect both UI items in code and write this specification on `codex/fix-04`.
- [x] **T-02** Commit this specification on `codex/fix-04` before code edits (`422891d`).
- [x] **T-03** Fix `/batches/new` (and `/batches/[id]/edit`) grid alignment in `form-bits.tsx` and `batch-form.tsx` (`deed50a`) (AC-01).
- [x] **T-04** Add one-click `Tick all <N>` / `Untick all <N>` for `"Students from other departments"` in `class-group-start-form.tsx` and update `scripts/review-routine-carry.ts` (`deed50a`, refined in `00fa713`) (AC-02, AC-03).
- [x] **T-05** Add `scripts/review-fix-04.ts`, run `npm run audit:checks`, affected both-adapter safety groups (`BAT-01A`, `CRS-01D`), clean `CIRCLE_NODE_TOTAL=4 npm run build`, compiled Edge review (`--check` + `--groups`), and independent read-only `code-auditor` review; fix both findings (`00fa713`), re-verify, and log in `AUDIT_LOG.md` (AC-01–AC-05).
- [x] **T-06** Owner inspection and acceptance ("Accept and merge and sync with GitHub", 25 December 2026), `--no-ff` merge into `main`, push to `origin/main`, and `#16` sync update.

**Recovery:** UI/test-only change with zero schema or stored-data changes; any commit reverts cleanly with `git revert`.

## Verification (25 December 2026)

Everything ran on disposable synthetic databases under `.tmp/`. The real institutional database `.data/` was never opened; the safety run confirmed its directory metadata was unchanged before and after.

| ID | Result | Evidence |
|---|---|---|
| AC-01 | Pass | Compiled Edge bounding-box measurements (`scripts/review-fix-04.ts --check`, `1440 px`): `/batches/new` clean (`Stream`/`Batch label` `y = 244.2 / 244.2`, `Intake (optional)`/`Sort order` `y = 351.2 / 351.2`), `/batches/new` validation errors (`287.3 / 287.3`, `437.8 / 437.8`), `/batches/1/edit` clean (`240.3 / 240.3`, `347.3 / 347.3`), and `/batches/1/edit` protected-stream error (`283.4 / 283.4`, `415.1 / 415.1`, `aria-invalid="true"`, `aria-describedby` with `-error` & `-hint`). `0 px` overflow at `1440`/`390`/`320` px; screenshots visually inspected |
| AC-02 | Pass | `scripts/review-fix-04.ts --check` & `scripts/review-routine-carry.ts --groups`: lists partition into `101` Ready, `41` staffed outside-department (`Tick all 41`, `aria-describedby="start-outside"`), `3` vacant (`No teacher yet`, containing `BUS-3101`, 0 tick-all buttons), and `7` manual; keyboard `Enter` on `Tick all 41` ticks all 41 with 41 hidden `outside` inputs, single-row untick flips back to `Tick all 41`, and `Untick all 41` clears outside rows without disturbing `Ready` ticks |
| AC-03 | Pass | `scripts/review-fix-04.ts --check` & `scripts/review-routine-carry.ts --groups`: 145 groups started in 5 actions (`Tick all 101` + `Tick all 41` + 3 vacant including `BUS-3101`) with 42 outside audiences (`count unknown`) and stale-page refusal intact; `CRS-01D` safety group passes on both PGlite and PostgreSQL 17.11 confirming server-side `outside` confirmation enforcement |
| AC-04 | Pass | `scripts/review-fix-04.ts --check` & `scripts/review-routine-carry.ts --groups`: `0 px` horizontal overflow across `1440`, `390`, and `320` px, full keyboard operation, and `0` WCAG 2.1 A/AA axe violations on all tested views |
| AC-05 | Pass | `npm run audit:checks` (50/50 in `117 s`: typecheck, lint, 48 domain tests); affected safety groups `BAT-01A` and `CRS-01D` passed on both PGlite and PostgreSQL 17.11 (`.data/` metadata unchanged; untouched older safety groups not rerun); clean `CIRCLE_NODE_TOTAL=4 npm run build` (`check-build-files`: 157 lists, 2697 files, 63.9 MB, no private files); independent read-only `code-auditor` review logged in [AUDIT_LOG.md](../../reviews/AUDIT_LOG.md#feature-review--fix-04-25-december-2026) |

**Inspect it:** run `npx tsx scripts/review-fix-04.ts --serve` and open `http://localhost:3309` (disposable copy under `.tmp/fix-04`, never touches `.data/`).

## Handoff

On 25 December 2026, the owner replied **"Accept and merge and sync with GitHub."** `codex/fix-04` (`422891d`, `deed50a`, `00fa713`, `73c0806`, and this acceptance commit) is merged `--no-ff` into `main` (branch retained), `main` is pushed to `origin/main`, and `#16` is updated.

**Next:** the owner starts the next session from `main` — e.g., completing the operational steps before publishing `Spring 2027` (Routine contacts, Step 11 unknown-teacher groups & `BUS-3101` teacher, second approver account), or starting `DEP-01B` (#19 staging) or `AUTH-01B` (#1 live Google OAuth).

Leave `next-env.d.ts`, `output/perf-01/verified-pglite.json`, and `output/perf-01/verified-postgresql.json` uncommitted; they were modified before this work.
