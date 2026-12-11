# GOV-01B — Inspection and verification record

[Issue #15](https://github.com/ForhanShahriarFahim/cse-academic-operations-hub/issues/15) · [Specification](spec.md) · [Implementation plan](plan.md) · [Workflow sketches](mockups/index.html)

Verified revision: Accepted delivery (`2faf69f`, T-01–T-08) on `codex/gov-01b` from local `main` (`5e6f1aa`) · 11 December 2026, Asia/Dhaka

## Inspection, 11 December 2026 (Asia/Dhaka)

- **Git.** Branch `codex/gov-01b` was created from local `main` (`5e6f1aa`, merged CERT-01B). Three pre-existing unrelated working-tree changes (`next-env.d.ts`, `output/perf-01/verified-pglite.json`, `output/perf-01/verified-postgresql.json`) were preserved untouched (not staged or committed).
- **GitHub (read-only).** Issue #15 was read with `gh issue view 15 --json number,title,state,body,comments`: open, containing the original GOV-01 goal/acceptance ("claims move through review without losing their original class records; every transition has actor, time, and reason") and the 28 November 2026 GOV-01A progress comment. No remote writes were made.
- **Approved scope:** Owner replied `"Approve as recommended"` on 11 December 2026, approving D-1–D-7 unchanged (including updating [D-06](../../decisions/INSTITUTIONAL_DECISIONS.md#d-06--policy-authority-and-separation-of-duties) for extra-load claims) and authorizing T-02–T-08.

## Verification, 11 December 2026 (Asia/Dhaka)

All database checks ran exclusively on disposable `.tmp/` PGlite and PostgreSQL 17.11 (`SAFE01_PG_BIN=F:\AI\tools\pgsql-17.11\pgsql\bin`) clusters. Every safety run confirmed `Default PGlite directory metadata unchanged (present); it was never opened.`

### Static, domain and build checks

| Check | Command | Result |
| --- | --- | --- |
| Typecheck | `npx tsc --noEmit` | **Passed** (0 errors) |
| Lint | `npm run lint` (`eslint .`) | **Passed** (0 errors, 0 warnings) |
| Domain suite (34 scripts) | `npm run test:domain` (includes `verify-db-free.ts`, `verify-extra-load-claims.ts`, `verify-auth-policy.ts`, `verify-account-rules.ts`, `verify-policy-versions.ts`) | **Passed** (34 / 34) |
| Production build | `npm run build` (default Next.js 16.3.4 Turbopack) | **Passed** (all `/extra-load/*` and `/terms/[id]/extra-load` routes compiled cleanly) |

### Safety suite (both adapters — 22 of 84 registered groups)

| Group | PGlite | PostgreSQL 17.11 | Key assertions covered |
| --- | --- | --- | --- |
| `GOV-01B extra-load claims & payments` | **Passed** | **Passed** | Populated `0032 → 0033` migration & repeat idempotency; DB constraints & immutability/separation-of-duties triggers (`extra_load_claims_guard`, `extra_load_claim_items_guard`, `extra_load_payment_batches_guard`, `extra_load_classes_claim_guard`, `extra_load_manual_summaries_claim_guard`); 7-role permission matrix (including Accounts denied academic class/manual writes and Department Approver granted review/view); submit/withdraw/approve/reject/revoke lifecycle; own-teacher & self-approval refusal at action and DB layers; concurrent double-submit race; `RUT-05B` class-change withdrawal lock; `SET-01B` policy drift & frozen approved/paid rates; manual top-sheet claim flow; payment batch create/edit/cancel/mark-paid & immutable snapshots; audit-fault rollback; `POST`-only UTF-8 BOM formula-safe CSV exports (`GET` → `405`, `private, no-store`); term-switch closure of `submitted` claims & completed-term settlement of `approved` claims; cold PGlite and encrypted PostgreSQL backup/restore parity |
| `BUG-29 time zones` | **Passed** | **Passed** | All 101 instant columns (including new `0033` `timestamptz` columns) verified on both adapters |
| `T-01 isolation` | **Passed** | — | Scratch target isolation & import boundaries |
| `T-03 two-term history` | **Passed** | — | Two-term extra-load scoping, cross-term write refusals & repeat migrations |
| `BUG-26 reset keeps access` | **Passed** | **Passed** | `ACADEMIC_TABLES` reset order includes new `0033` tables while preserving accounts/roles |
| `BUG-LOAD-BASIS eligibility` | **Passed** | **Passed** | Workload-based eligibility, zero-load claims, date-filtered payments & manual overrides intact |
| `SET-01A workspace` | **Passed** | **Passed** | Protected term-reference checks (`TERM_PROTECTED_TABLES` includes new `0033` tables) & 30 active-term context/stale/ABA refusals (including the 4 new active-term claim actions) |
| `SET-01B policy versions` | **Passed** | **Passed** | Effective-date repricing & policy history remain intact alongside frozen-claim exclusions |
| `GOV-01A publication review` | **Passed** | **Passed** | Existing two-person routine publication governance unaffected |
| `RUT-05B extra-load links and search` | **Passed** | **Passed** | Make-up/substitute extra-load linking & withdrawal guard unaffected |
| `TASK-01A my day` | **Passed** | **Passed** | Read-only `My day` contract preserved with new extra-load cues (zero writes on visit) |
| `AUTH-02 accounts` | **Passed** | **Passed** | Account/role/session enforcement & capability rules unaffected |

**Honest scope disclosure:** The remaining 62 older safety groups unrelated to extra load, policies, term switching, auth, time zones, resets or `My day` (such as room maintenance, attendance ledgers, leave files, certificates, and course catalog) were **not** rerun for this delivery.

### Compiled Edge, PDF, CSV and WCAG 2.1 AA review (`scripts/review-extra-load-gov.ts --check`)

Ran against the compiled `next start` server on disposable PostgreSQL 17.11 (`http://localhost:3264`), exercising Teacher, Department Approver, Accounts Officer, System Administrator and Viewer personas:

- **Accessibility & layout:** **0 axe-core WCAG 2.1 AA violations** across every tested view (`/my-day`, `/extra-load`, `/extra-load?tab=claims`, `/extra-load/claims/[id]`, `/extra-load?tab=payments`, `/extra-load/batches/[id]` in both `prepared` and `paid` states), with `<= 2 px` horizontal overflow at `1440 px`, `390 px` and `320 px`.
- **Visual inspection & polish fixes applied before final commit:**
  1. Initial 1440 px capture (`01-teacher-classes-1440.png`) showed the `Recorded extra classes` table horizontally clipping its `Status` and `Remove` columns inside a side-by-side grid. Stacking `Record a daily extra class` (2-column grid) above a full-width `Recorded extra classes` card resolved the clipping cleanly on rerun.
  2. Initial Accounts Officer capture (`05-accounts-payments-1440.png`) showed `"My claims"` as the tab label for an unlinked Accounts Officer; renamed to `"Term claims"` when the user views all term claims (`canReview || canPay || canManage`).
- **Real PDF & CSV readback (captures in `.tmp/gov-01b/browser/`):**
  - `04-claim-sheet-draft-a4.pdf` (87,532 B, valid `%PDF-` A4 portrait): verified rendered claim number, teacher snapshot, frozen itemized classes, totals and approval/audit summary.
  - `07-batch-top-sheet-paid-letter.pdf` (84,799 B, valid `%PDF-` Letter portrait): verified rendered paid batch header, voucher/bank reference (`ACC-2026-EDGE-01`), frozen per-teacher summary, totals and institutional signature lines.
  - `08-batch-export.csv` (507 B): real browser download via `POST` verified UTF-8 BOM (`\uFEFF`), `ACC-2026-EDGE-01`, and exact frozen total (`400.00`).
  - Role checks verified Accounts Officer does not see the `Manual entries` tab, Viewer is refused `/extra-load`, Approver sees pending-review cue on `/my-day` and Accounts Officer sees ready-for-payment cue on `/my-day`.

## Acceptance evidence

| Criterion | Status | Evidence |
| --- | --- | --- |
| AC-01 (Grouped claims & original records preserved) | **Passed** | `verify-extra-load-claims.ts`, `GOV-01B` both-adapter safety group (active-claim triggers, `ON DELETE SET NULL` history retention, unclaimable double-submit refusal) |
| AC-02 (7-role permissions & two-person separation of duties) | **Passed** | `verify-auth-policy.ts`, `GOV-01B` both-adapter safety group (7-role matrix + server & DB trigger refusal of self-review and own-teacher review) |
| AC-03 (Policy-drift detection & frozen approved/paid rates) | **Passed** | `verify-extra-load-claims.ts`, `GOV-01B` & `SET-01B` both-adapter safety groups (drift disclosure, frozen item rates unaffected by later `SET-01B` versions, Settings frozen-claim count) |
| AC-04 (Accounts payment batches without academic edits) | **Passed** | `GOV-01B` both-adapter safety group (Accounts denied class/manual mutations, prepared → paid/cancelled batch lifecycle, immutable paid/cancelled DB triggers) & Edge review |
| AC-05 (Manual top-sheet entries in claim/payment flow) | **Passed** | `GOV-01B` both-adapter safety group (manual draft → submit → approve → batch → paid & deletion lock while active) |
| AC-06 (Concurrency, RUT-05B lock & audit atomicity) | **Passed** | `GOV-01B` & `RUT-05B` both-adapter safety groups (concurrent double-submit race, linked class-change withdrawal refusal, injected audit-failure full rollback) |
| AC-07 (Official prints & audited POST CSV exports) | **Passed** | `GOV-01B` safety group (`GET` → `405`, same-origin, `private, no-store`, UTF-8 BOM, audit rows) + compiled Edge real A4/Letter PDF & CSV download readback |
| AC-08 (Term-switch closure & completed-term settlement) | **Passed** | `GOV-01B`, `SET-01A` & `T-03` safety groups (rollover closes `submitted` claims; completed-term `/terms/[id]/extra-load` settles already-`approved` claims) |
| AC-09 (Additive migration `0033` & backup/restore parity) | **Passed** | Populated `0032 → 0033` migration, repeat migration idempotency, cold PGlite & encrypted PostgreSQL 17.11 backup/restore parity, `BUG-26` & `BUG-29` |
| AC-10 (Build, lint, domain tests, responsive UI & axe) | **Passed** | `tsc`, `eslint`, 34 domain tests, default Turbopack `next build`, compiled Edge review at 1440/390/320 px with 0 axe violations |

## Runnable owner review path

Run the compiled review server on disposable PostgreSQL 17.11 (never opens or touches the institutional database):

```powershell
$env:SAFE01_PG_BIN='F:\AI\tools\pgsql-17.11\pgsql\bin'
npx tsx scripts/review-extra-load-gov.ts --serve
```

1. Open the synthetic persona switcher at `http://localhost:3265` (app runs at `http://localhost:3264`).
2. **Teacher (`teacher@synthetic.local`):** Open `/extra-load`, inspect eligible recorded classes, select classes and submit a claim (`CLM-1`), verify claimed rows lock against deletion and open the A4 Claim Sheet (`/extra-load/claims/[id]/print`).
3. **Department Approver (`approver@synthetic.local`):** Check the pending-review cue on `/my-day`, open `/extra-load?tab=claims`, open the claim detail, inspect frozen class items/policy rate, and approve (or reject with a reason). Verify the submitter cannot approve their own claim.
4. **Accounts Officer (`accounts@synthetic.local`):** Check the ready-for-payment cue on `/my-day`, confirm the `Manual entries` tab is absent, open `/extra-load?tab=payments`, create a payment batch, mark it `Paid` with payment date/method/reference, open the Letter Batch Top Sheet (`/extra-load/batches/[id]/print`), and click `Export CSV` to download the UTF-8 BOM ledger.
5. **System Administrator (`admin@synthetic.local`):** Inspect `Manual entries`, `/extra-load/top-sheet/print` (approved-only default vs `?scope=draft` stamped preview), and `Settings → Policy history` frozen-claim notes.
6. Press `Ctrl+C` when finished; the disposable PostgreSQL cluster cleans up automatically.

## Delivery and acceptance

- Branch: `codex/gov-01b` (base `5e6f1aa`)
- Implementation approval: **Approved as recommended** on 11 December 2026 (D-1–D-7, authorizing T-03–T-08)
- Implementation & verification: **Completed (T-03–T-08)** on 11 December 2026
- Owner acceptance: **Accepted** (`"accepted."`, 11 December 2026) covering delivery `2faf69f`
- Local merge (T-09): **Merged locally into `main`** on 11 December 2026
- Institutional database migration (`0022`–`0033`): **Not performed** (separate backed-up, owner-approved operation)
- GitHub synchronization / issue #15 status: Complete locally (GOV-01A + GOV-01B); remote push and closing #15 remain deferred until an owner-requested synchronization boundary.
