# SET-01C — Verification and inspection record

Issue: [#14 SET-01](https://github.com/ForhanShahriarFahim/cse-academic-operations-hub/issues/14) · Specification: [spec.md](spec.md) · Plan: [plan.md](plan.md) · Sketches: [mockups/index.html](mockups/index.html)
Verified revision: T-01 planning package on `codex/set-01c` from `main` (`4e664da`)
Date: 18 December 2026, Asia/Dhaka

## T-01 code and issue inspection (18 December 2026)

Read-only inspection of `main` (`4e664da`) and GitHub issue `#14` (zero institutional `.data/` commands run):

1. **Settings & hardcoded branding surface:**
   - `src/app/(portal)/settings/page.tsx` renders static arrays `BLOCKING_DECISIONS` (12 items) and `OPERATIONAL` (9 items), read-only `INSTITUTION` constants from `src/lib/constants.ts`, a hardcoded September `"synthetic development data"` note, and calls `getPortalData()` directly (failing if no term is active).
   - 15+ print and chrome consumers hardcode `INSTITUTION.*` or literal university/department strings (`PrintHeader`, `IndividualRoutineSheets`, `OfficialRoutinePackage`, `RoutineDocument`, `ResourcePrintDocument`, `extra-load` top sheet/batch/claim/teacher prints, `leave` application/calendar prints, `routine/changes/notice`, `terms/[id]/calendar` & `expected` prints, `PortalShell`, `GateLayout`, `/public/routine`).
   - `TCH-02` (`src/components/teacher-routine/sheet.tsx` + `src/lib/teacher-routine-sheet.ts`) budgets `TEACHER_SHEET_MM.capacity = 220` mm with `.teacher-routine-mark` absolutely positioned on the right; a left-aligned `16mm × 16mm` logo adds `0 mm` vertical height.
   - `OfficialRoutinePackage` (`src/app/globals.css` `.official-sheet-head`) uses a 3-column grid (`62mm 1fr 62mm`); placing a compact `12mm × 12mm` emblem inline with `.official-institution` adds `0 mm` vertical height.
2. **Immutability & image storage seams:**
   - `src/lib/serialize.ts`, `src/lib/term-publication.ts`, `src/lib/public-routine.ts`, and `src/lib/publication-fingerprint.ts` enforce `schemaVersion: 6` strict projection and SHA-256 `contentFingerprint` hashing over `...content`. Adding an optional validated `institutionHeader` keeps `v3`–`v6` backward compatibility while freezing branding immutably for new publications.
   - `src/lib/certificates.ts` already provides pure DB-free `sniffCertImageType` & `parseImageDimensions` (PNG/JPEG magic bytes + IHDR/SOF dimension parsing); `src/db/schema.ts` defines a cross-adapter `bytea` custom type used by `leave_attachments` and `certificate_files`.
   - `src/components/certificates/certificate-canvas.tsx` and `src/lib/certificate-canvas-renderer.ts` both load overlays from `/certificates/files/${overlay.fileId}`; copying the active institution logo into `certificate_files` (`kind = "signature"`, SHA-256 deduplicated) integrates cleanly with zero changes to `CertificateLayout` (`schemaVersion: 1`) or already-issued certificates.
3. **Cross-cutting safety contracts:**
   - `scripts/safety/auth-matrix.check.ts` statically verifies 100% classification of all `"use server"` actions (currently 150) and `route.ts` handlers (currently 20).
   - `scripts/safety/time-zone.check.ts` (`BUG-29`) verifies every post-0007 `timestamptz`/`date` column in `ADDED_AFTER_BUG29`.
   - `src/db/reset-access.ts` (`BUG-26`) truncates `academic_terms` without `CASCADE`, and `scripts/safety/reset.check.ts` asserts `ACCESS_ENTITIES` audit invariants — requiring `institutional_decisions.effective_term_id = NULL` prior to truncate while preserving profile, logo assets, and decisions.
   - `src/lib/auth/policy.ts`, `src/lib/auth/index.ts`, `src/lib/auth/access-summary.ts`, and `scripts/verify-account-rules.ts` define global-only capabilities (`departmentId == null` like `manage_students`) and plain-English capability labels.

## Planning verification (T-01)

Static checks only (no application code, build, or database commands):

| Check | Result | Notes |
|---|---|---|
| Relative Markdown links & GFM anchors (`docs/specs/SET-01C/*`) | **Passed** | All relative links and GFM heading anchors across `spec.md`, `plan.md`, and `verification.md` resolve to existing files and headings. |
| Whitespace & diff cleanliness (`git diff --check docs/specs/SET-01C`) | **Passed** | `exit 0` with zero trailing-whitespace or conflict-marker warnings. |
| Static sketches (`mockups/index.html`) rendered in headless Edge at `1440 px`, `390 px`, `320 px` & A4 print | **Passed** | `0 px` horizontal overflow across all 9 rendered views (`profile`, `decisions`, `policy`, `status`, `print` at 1440 px; `profile` & `decisions` at 390 px and 320 px). Visual inspection caught and fixed a narrow-card overlap between the `TCH-02` preview university line and right publication stamp plus raw backticks in two subtitles; re-rendered and confirmed clean. |

## Acceptance evidence

| Criterion | Result | Method and evidence |
|---|---|---|
| AC-01 | Pending | Awaits T-02 approval and T-03–T-06 implementation/verification. |
| AC-02 | Pending | Awaits T-02 approval and T-03–T-06 implementation/verification. |
| AC-03 | Pending | Awaits T-02 approval and T-04–T-06 implementation/verification. |
| AC-04 | Pending | Awaits T-02 approval and T-04–T-06 implementation/verification. |
| AC-05 | Pending | Awaits T-02 approval and T-05–T-06 implementation/verification. |
| AC-06 | Pending | Awaits T-02 approval and T-04–T-06 implementation/verification. |
| AC-07 | Pending | Awaits T-02 approval and T-04–T-06 implementation/verification. |
| AC-08 | Pending | Awaits T-02 approval and T-05–T-06 implementation/verification. |
| AC-09 | Pending | Awaits T-02 approval and T-03–T-06 implementation/verification. |
| AC-10 | Pending | Awaits T-02 approval and T-06 final verification. |

## Delivery and acceptance

- **Branch / base:** `codex/set-01c` from `main` (`4e664da`).
- **Owner approval (D-1–D-7):** Approved as recommended (`"Approve as recommended"`, 18 December 2026, Asia/Dhaka), authorizing T-02–T-06.
- **Owner acceptance:** Pending.
- **Local merge:** Pending.
- **GitHub issue `#14` status:** Remains **open** (also stays open after `SET-01C` for institutional D-04 specification reconciliation and remaining D-06 policy authority answers).
