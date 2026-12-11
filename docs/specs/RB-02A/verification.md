# RB-02A — Inspection and verification record

[Issue #33](https://github.com/ForhanShahriarFahim/cse-academic-operations-hub/issues/33) · [Specification](spec.md) · [Implementation plan](plan.md) · [Workflow sketches](mockups/index.html)

Verified revision: Implementation checkpoint `aa252fe` + review script `scripts/review-routine-rows.ts` on `codex/rb-02a` (base `main` `8b8f19b`) · 11 December 2026, Asia/Dhaka

## Inspection, 11 December 2026 (Asia/Dhaka)

- **Git.** Branch `codex/rb-02a` was created from local `main` (`8b8f19b`, merged `GOV-01B`). Three pre-existing unrelated working-tree changes (`next-env.d.ts`, `output/perf-01/verified-pglite.json`, `output/perf-01/verified-postgresql.json`) were inspected and preserved untouched (never staged or committed).
- **GitHub (read-only).** Issue #33 (`RB-02: Routine builder follow-ups`) was read with `gh issue view 33 --json number,title,state,body,comments`: open, zero comments, listing `L1` (teacher and room rows), `L3` (copy/bulk moves), `L4` (compare with published — already covered on `/publications` by `GOV-01A`), `L5` (keyboard grid navigation), and `L6` (concurrent edit warnings). No remote writes were made.
- **Inspected codebase seams:** `src/app/(portal)/routine/page.tsx`, `src/lib/data.ts`, `src/lib/time-grid.ts`, `src/lib/time-grid-legacy.ts`, `src/lib/routine-workbench.ts`, `src/lib/commitment-records.ts`, `src/lib/room-maintenance.ts`, `src/lib/room-records.ts`, `src/lib/teacher-records.ts`, `src/components/routine-workbench/*`, `src/lib/auth/policy.ts`, and `tests/ux/routine-builder.spec.ts`.

## Acceptance evidence

| Criterion | Status | Method and observed evidence |
| --- | --- | --- |
| **AC-01** | **Passed** | `scripts/verify-routine-resource-projection.ts` (`parseBuilderRowMode`, `parseResourceDay`, `view=week` normalization) + compiled Edge check (`scripts/review-routine-rows.ts --check`: `Batches` default preserved, `rows=teachers`/`rows=rooms` URL persistence across reload, `View -> Week` clears `rows=`, `/routine/export` returns 200 UTF-8 BOM CSV). |
| **AC-02** | **Passed** | `scripts/verify-routine-resource-projection.ts` (Saturday overlapping HSC + Diploma patterns, merged class counted once, half-open `[start, end)` lane packing, custom-time axis expansion, no-plan day custom class, Friday Jumu'ah shared break vs Saturday no false break) + visual inspection of compiled Edge `1440px` captures (`01-teachers-desktop-1440.png`, `04-rooms-desktop-1440.png`). |
| **AC-03** | **Passed** | `scripts/verify-routine-resource-projection.ts` + compiled Edge check (`OD · EEE` teaching-only shown on Teacher rows and absent from Room rows; `OD · CE` room reservation shown on Room rows; `NB-505` active-term dated maintenance `2026-07-04–2026-08-29` shown with reason; `UT` badged `Vacancy`, `OLD` hidden in Active scope; `Seats unrecorded` shown instead of `0`; pinned `No teacher assigned` / `No room assigned` rows). |
| **AC-04** | **Passed** | `scripts/verify-routine-resource-projection.ts` (`filterTeacherRows`, `filterRoomRows` parity with `teacherAvailability`, `roomAvailability`, `roomFit`) + compiled Edge check (`Free during` `720-795` / `570-645`, Lab filter excluding `NB-505` during overlapping maintenance and showing `NB-505` free at `12:00–1:15 PM`, live count status). |
| **AC-05** | **Passed** | Compiled Edge check (`CSE-2401` click opens `ClassPanel` + gold related outlines + `Escape` closes and restores exact focus to clicked card; `Free during` MHR free-gap click opens prefilled `New class` listing unscheduled `workload_allocations` group `CSE-3109` under `Allocated to MHR`; live conflict engine catches `NB-506` cross-stream overlap; `NB-505` schedules cleanly and deletes via confirmation dialog) + `resourceFitsForGroup` domain tests + `T-04` audit atomicity check. |
| **AC-06** | **Passed** | Compiled Edge check (anonymous redirect to `/login`; `read_only_viewer` sees `"View only — routine coordinators edit the working draft"`, zero `+ Add` / `Save changes` / `Delete class` controls, zero `Suggest placements` link; planted teacher private phone `+880-1799-887766` and email `private-secret-rb02a@example.invalid` absent from coordinator and viewer `/routine` HTML) + both-adapter `AUTH-02` and `TCH-01` safety groups. |
| **AC-07** | **Passed** | Compiled Edge check at `1440px`, `390px`, and `320px` for Coordinator Teachers, Coordinator Rooms, and Read-only Viewer Teachers: `0 px` horizontal page overflow and `0` `axe-core` WCAG 2.1 A/AA violations at all three widths; visually verified all five PNG captures (`01`, `02`, `04`, `05`, `07`). |
| **AC-08** | **Passed** | Compiled Edge `emulateMedia({ media: "print" })` verified `Teacher Day Schedule (Working Draft) — Saturday` and `Room Day Schedule (Working Draft) — Saturday` headings and generated real A4 landscape PDFs (`03-teachers-a4-landscape.pdf`, `06-rooms-a4-landscape.pdf`, `%PDF-` verified); Batch `/routine/export` CSV and `GOV-01A`/`T-03` publication/export parity preserved. |
| **AC-09** | **Passed** | `verify-db-free.ts` (guards `routine-resource-projection.ts`), `npx tsc --noEmit`, `npm run lint`, all 35 scripts in `npm run test:domain`, default Next.js 16.3.4 Turbopack `npm run build`, and 13 affected safety groups across PGlite and PostgreSQL 17.11 passed on disposable synthetic data with zero schema changes and untouched default PGlite metadata. |

## Checks run

1. **Typecheck, lint & domain tests:**
   - `npx tsc --noEmit` — passed (`0` errors).
   - `npm run lint` (`eslint .`) — passed (`0` errors, `0` warnings).
   - `npm run test:domain` — all **35** scripts passed, including `scripts/verify-db-free.ts` (with `routine-resource-projection`) and `scripts/verify-routine-resource-projection.ts`.
2. **Production build:**
   - `npm run build` (default Next.js 16.3.4 Turbopack) — passed cleanly (`Compiled successfully`, TypeScript check passed, all routes built; only the pre-existing `src/db/target.ts` Turbopack tracing warning).
3. **Both-adapter safety regressions (`SAFE01_PG_BIN=F:\AI\tools\pgsql-17.11\pgsql\bin`):**
   - Passed **13** affected groups: `T-01 isolation`, `T-03 two-term history`, `T-04 audit atomicity`, `AUTH-02 accounts` (PGlite + PostgreSQL 17.11), `ROM-01C maintenance` (PGlite + PostgreSQL 17.11), `OD-01A commitments` (PGlite + PostgreSQL 17.11), `GOV-01A publication review` (PGlite + PostgreSQL 17.11), and `TCH-01 teacher records` (PGlite + PostgreSQL 17.11). Default PGlite directory metadata verified unchanged before and after every run (`present`; never opened).
   - **Disclosure of unrun checks:** The remaining 71 untouched older safety groups (out of 84 total) were not rerun because `RB-02A` makes zero schema, migration, or server-action changes; `tests/ux/routine-builder.spec.ts` (`npm run test:ux`) was not run separately because `scripts/review-routine-rows.ts --check` verified the compiled production build directly on disposable PostgreSQL 17.11.
4. **Compiled Edge, A4 PDF, CSV, privacy & axe review:**
   - `npx tsx scripts/review-routine-rows.ts --check` — passed completely (`0 px` overflow at `1440px`/`390px`/`320px`, `0` WCAG 2.1 A/AA axe violations, real A4 landscape PDFs in `.tmp/rb-02a/browser/`, UTF-8 BOM CSV readback, zero private contact leaks, read-only viewer & coordinator flows).
   - Visually inspected captured screenshots (`01-teachers-desktop-1440.png`, `02-teachers-mobile-390.png`, `04-rooms-desktop-1440.png`, `05-rooms-mobile-320.png`, `07-viewer-readonly-1440.png`).

## Review findings

| Finding | Correction / disposition | Reverification |
| --- | --- | --- |
| Planning sketch (T-01): `320px` `scrollable-region-focusable` axe violation on day segmented bar | Allowed clean `flex-wrap` on `.seg` and wrapped print table in a focusable scroll region | Re-ran headless Edge + axe at `1440`/`390`/`320` px (`0` violations) |
| TypeScript `Omit<ResourceItem, "lane">` collapsed discriminated union fields in `assignLanes` (T-03) | Replaced with distributive `ResourceItemInput` conditional omit type | Re-ran `tsc --noEmit` and `verify-routine-resource-projection.ts` (`0` errors) |
| Visual check of `07-viewer-readonly-1440.png`: `Related` label truncates to `Rel...` beside the time pill when a card is narrow | Minor cosmetic truncation only (`aria-label` and gold halo remain complete); kept intact to avoid unnecessary rebuild churn | Documented honestly for owner inspection |

## Owner inspection path (disposable synthetic PostgreSQL 17.11)

Start the guarded synthetic review server (never opens the institutional database):

```bash
npx tsx scripts/review-routine-rows.ts --serve
```

- **Role switcher:** `http://localhost:3267` (direct synthetic sign-in links for Routine Coordinator and Read-only Viewer)
- **App origin:** `http://localhost:3266/routine?rows=teachers&day=0`
- **Suggested review checks:**
  1. Open **Teacher rows (Saturday)** as Routine Coordinator: verify cross-stream HSC + Diploma classes (`SYN-4101` + `CSE-2401` stacked in 2 lanes on `SYA`), pinned `No teacher assigned`, `OD · EEE`, `RKA` (`EEE · On leave`), and `UT` (`Vacancy`).
  2. Filter **Free during → 12:00 PM – 1:15 PM (HSC)**, click `+ Add` on `MHR`'s highlighted band, confirm `CSE-3109` appears under `Allocated to MHR`, schedule it in `NB-505`, then delete it.
  3. Switch to **Room rows (Saturday)**: verify `NB-505` dated maintenance (`2026-07-04–2026-08-29`), `SX-406` `OD · CE` clash (and absence of `OD · EEE`), `Seats unrecorded`, and `Free during` Lab filtering.
  4. Use **Print & export → Print this view** in Teachers or Rooms mode to inspect the A4 landscape `DRAFT — NOT OFFICIAL` sheet, and switch **View → Week** to verify return to the Batch Week document.
  5. Switch to **Read-only Viewer** via `http://localhost:3267`: verify `"View only"` banner, no `+ Add` or edit/delete controls, and read-only class inspection.

## Delivery and acceptance

- Branch: `codex/rb-02a` (base `8b8f19b`), commits `7c7c429` (T-01), `668ce21` (T-02), `10d759c` (T-03), `aa252fe` (T-04/T-05), `28f7316` (T-06), plus T-07 acceptance commit.
- Remaining gates: None for `RB-02A`; parent `#33` remains open for `L3`/`L5`/`L6`.
- Owner acceptance: **Accepted** (`"accept"`, 11 December 2026, covering delivery `28f7316`).
- Local merge: Merged into local `main` via `--no-ff` from `codex/rb-02a` (branch retained; zero conflicts, zero source edits at merge).
- GitHub synchronization / issue #33 status: Open as read on 11 December 2026; `#33` stays open after `RB-02A` for remaining `L3`/`L5`/`L6` slices, and remote synchronization is deferred until an agreed boundary.
