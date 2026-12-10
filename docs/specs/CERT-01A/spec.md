# CERT-01A — Certificate templates, field designer, single issue and issue register

[Issue #42](https://github.com/ForhanShahriarFahim/cse-academic-operations-hub/issues/42) · Approved by the owner · 10 December 2026, Asia/Dhaka

[Implementation plan](plan.md) · [Inspection record](verification.md) · [Desktop, phone and print sketches](mockups/index.html) · Builds on: [STU-01A](../STU-01A/spec.md) (private student directory), [LEAVE-01B](../LEAVE-01B/spec.md) (database-stored binary files and A4 print) · Delivery sequence: [row 26](../../plans/LOCAL_DELIVERY_2026-10-26.md)

Issue #42 proposes template-based certificate generation: uploading an existing design as a versioned background, placing fixed, data-bound and custom fields (with Bangla font support), filling recipients singly or in bulk from the portal or spreadsheets, printing/saving PDFs, and keeping an issue register with serial numbers and reprint history.

Following row 26 of the delivery sequence ("Template preview/issue register, then bulk output"), this proposal splits #42 into two reviewable slices (D-1):

- **CERT-01A (this slice):** department certificate templates with immutable versions, a visual field designer with Bangla and Latin fonts and optional signature/seal overlays, single-certificate preview, issuing and exact printing/reprinting, and a searchable issue register with voiding, reissuing and CSV export.
- **CERT-01B (later slice):** bulk certificate runs from portal batches/courses and CSV/`.xlsx` files, row preview and validation, multi-page PDF/ZIP output and bulk run history. Parent issue #42 stays open until CERT-01B is accepted.

## Problem and inspected baseline

Inspected on `codex/cert-01a` from local `main` `4fd6747`. Issue #42 was read on 10 December 2026: open, no comments, unchanged since 30 September.

- **No certificate workflow or tables exist.** The last migration is `0030_tasks-and-duties`. `docs/source/` holds no certificate artwork or university logo, and `src/lib/constants.ts` marks `"PUST"` provisional (it must not be hardcoded as an official serial prefix).
- **No certificate capability exists.** `ROLE_CAPABILITIES` (`src/lib/auth/policy.ts`) covers routine, attendance, students, extra load, leave and duties, with no capability for certificate templates or issuing.
- **The student directory is strictly private.** `manage_students` (STU-01A D-1) is an unscoped capability held only by `system_administrator` and `academic_administrator`; private student phones stay on identity detail/edit only and must never enter certificates, audit payloads or URLs. The portal stores student identity, home batch, course enrollments and attendance, **not** exam grades or event awards — fields such as Grade/Award or Event/Reason must always be enterable at issue time.
- **Backups cover the database only.** PGlite cold backup copies the data directory and PostgreSQL uses `pg_dump` ([database recovery](../../operations/DATABASE_RECOVERY.md)). Hosted deployment has no durable local disk. `leave_attachments` (migration `0029`, `src/lib/leave-files.ts`) established database `bytea` storage with magic-byte sniffing and authenticated download routes. `next.config.ts` currently sets `serverActions.bodySizeLimit: "3mb"` (LEAVE-01B D-7).
- **Fonts and Bangla typography.** `src/app/layout.tsx` loads Latin fonts via Google Fonts (`Fraunces`, `Inter`, `IBM Plex Mono`, `IBM Plex Sans Condensed`, `Source Serif 4`); no Bangla font is loaded yet. `package.json` includes `fflate`, `yauzl` and `saxes`, and no server PDF library. Pure-JavaScript PDF builders (such as `pdf-lib`) do not reliably shape complex Bengali scripts (conjuncts/*juktakkhor*, pre-base *e-kar* reordering and split vowels), whereas the browser's layout and Print → Save as PDF engine (HarfBuzz/DirectWrite) shapes Bangla accurately and matches the visual designer 1-to-1.
- **Printable sheets follow one pattern.** Official routine (`297mm × 210mm` A4 landscape), teacher routine (`210mm × 297mm` A4 portrait), calendar, roll-call and leave prints use exact `@page` CSS rules, screen-only controls, `print-color-adjust: exact` and `Cache-Control: private, no-store, max-age=0` (`next.config.ts`).

## Proposed delivery (CERT-01A)

1. **Certificates** (`/certificates`), a new page under **Administration** in the navigation for holders of the new `manage_certificates` capability (D-5), with three tabs: **Templates**, **Issue register** and **Signatures & seals**, plus a primary **Issue certificate** action.
2. **Templates and immutable versions** (`/certificates/templates/new`, `/certificates/templates/[id]`, `/certificates/templates/[id]/design`): upload a PNG or JPEG certificate background (D-2), design fields on the canvas with drag, keyboard and numeric controls, choose Bangla or Latin fonts (D-3), optionally place signature/seal overlays (D-4), preview with English or Bangla sample data, and activate a frozen version (D-6).
3. **Signatures & seals library** (`/certificates/signatures`): upload transparent PNG or JPEG signature/seal images for the department, reuse them across templates, and retire old ones without breaking historical reprints (D-4).
4. **Single-certificate preview, issue and exact print** (`/certificates/issue`, `/certificates/issued/[id]`, `/certificates/issued/[id]/print`): choose an active template, optionally prefill from the student directory (for `manage_students` holders) or enter details manually, check the live preview, issue with an atomic sequential serial number and frozen snapshot, and print or save as PDF at exact A4/Letter dimensions (D-6, D-7).
5. **Issue register, reprint tracking, voiding and CSV export** (`/certificates/register`, `/certificates/register/export`): search and filter issued certificates, log audited reprints using the exact locked template version, void mistaken certificates with a reason and **Reissue as new**, and export the filtered register as formula-safe UTF-8 CSV (with BOM for Bangla in Excel).

## Required behavior

### Who can do what (D-5)

| Person | Certificates pages, templates, signatures, issuing, register, prints and CSV | Student directory prefill while issuing |
| --- | --- | --- |
| Holders of `manage_certificates` for a department (`system_administrator`, `academic_administrator`, `department_approver`) | Full access for their authorized departments | Only if they also hold `manage_students` (unscoped `system_administrator` and `academic_administrator`) |
| `routine_coordinator`, `teacher`, `accounts_officer`, `read_only_viewer` | None — no navigation entry; direct page, action, file, print and export requests are refused | None |
| Unauthenticated / public visitors | None (D-8: no public verification route in CERT-01A) | None |

- **Server checks on every entry point.** Every page, Server Action, image file route, print page and CSV export verifies the signed-in actor and `hasCapability(actor, "manage_certificates", departmentId)`. Requests for another department's template, file or certificate return "not found" so existence is not revealed.
- **Student privacy preserved.** The **Pick from student directory** search inside Issue certificate requires `manage_students` (matching STU-01A D-1), runs through a POST Server Action (keeping names and IDs out of GET URLs), returns only `id`, `studentCode`, `fullName`, `homeBatch`, `department` and active-term courses, and never loads or prints private phone numbers or legacy notes. Holders of `manage_certificates` without `manage_students` (such as `department_approver`) enter recipient details manually and may pick a non-private batch or course label from the term.
- **Audited atomically.** Every mutation — file upload/retire/delete, template create/edit/archive/reactivate/delete, version create/edit/activate/discard, certificate issue, reprint, void and register CSV export — runs inside `auditedChange` in one database transaction. Audit payloads record IDs, serials, counts and non-sensitive field names, never raw binary bytes or private student phone numbers.

### Templates, backgrounds and immutable versions (D-2, D-6)

A template belongs to one department.

| Field | Rule |
| --- | --- |
| Name | Required, 2–120 characters, trimmed; unique per department (case-insensitive) |
| Category | Required, one of: `Participation`, `Completion`, `Appreciation`, `Achievement`, `Academic`, `Other` |
| Serial prefix | Required, 2–20 uppercase ASCII characters (`A–Z`, `0–9`, `-`), starting with a letter or digit (e.g. `CSE-CERT`, `CSE-WKS`). Never defaults to provisional `PUST` |
| Description | Optional, up to 500 characters |
| Background image | PNG or JPEG verified by magic bytes (never SVG, PDF or browser MIME type); 1 byte to **5 MB** (`5,242,880` bytes); parsed dimensions `1 × 1` to `6000 × 6000 px`. Non-blocking notice if the shorter edge is under `1000 px` (low print resolution) or if aspect orientation differs from the chosen page orientation |
| Page geometry | `A4 landscape` (`297 × 210 mm`), `A4 portrait` (`210 × 297 mm`), `Letter landscape` (`279.4 × 215.9 mm`), or `Letter portrait` (`215.9 × 279.4 mm`). Default suggested from the uploaded image's orientation |

- **Immutable versions.** Every template has numbered versions (`v1`, `v2`, …) with states `draft`, `active` or `superseded`:
  - At most **one `draft`** and **one `active`** version per template (enforced by partial unique indexes).
  - Only a `draft` version can be edited (replace background, change page geometry, move/edit fields and signature overlays) or discarded (after confirmation).
  - **Activate version** freezes the draft as `active` and transitions any previous `active` version to `superseded`. A database trigger blocks any future edit or deletion of `active` and `superseded` versions (allowing only `active → superseded`).
  - **New version** clones the active version's background reference (without duplicating bytes), page geometry, fields and signature overlays into a new editable `draft` with an optional change note (up to 300 characters).
  - A draft needs at least 1 placed field before activation; activating without `Recipient name` or `Serial number` placed on the canvas shows a clear warning before confirming.
- **Template lifecycle.**
  - **Edit details** updates name, category, serial prefix or description with an `updated_at` stale check; changing a template's name or serial prefix never alters already-issued certificates.
  - **Archive / Reactivate:** an archived template cannot issue new certificates and leaves the Issue picker, while staying readable in the register and allowing reprints of its issued certificates.
  - **Delete:** allowed only for a draft-only template (no version activated yet and zero certificates issued, after explicit confirmation); once a version has been activated and frozen by the immutability trigger, use **Archive**. *(Clarified during implementation, 10 December: matches the version immutability trigger and PRODUCT_REQUIREMENTS §17 — draft mistakes are deleted, activated templates are archived.)*

### Visual field designer and fonts (D-3)

Each draft version holds up to **30 text fields** and up to **4 signature/seal image overlays**.

- **Text field kinds:**
  1. **Fixed text:** static wording printed on every certificate (English or Bangla, 1–300 characters).
  2. **Standard data field:** bound to one of 9 named keys:
     - `recipient_name` — Recipient name *(always required at issue, even if omitted from canvas)*
     - `student_code` — Student ID *(text, preserves leading zeroes)*
     - `batch` — Batch *(e.g. `HSC-22B`)*
     - `course` — Course *(e.g. `CSE-3101 · Database Systems`)*
     - `grade_award` — Grade / Award *(e.g. `First Place`, `A+`)*
     - `event_reason` — Event / Reason *(e.g. `CSE Programming Contest 2026`)*
     - `term` — Term *(e.g. `Summer 2026`)*
     - `issue_date` — Issue date *(Dhaka civil date; field chooses display format: `10 December 2026`, `10 Dec 2026`, `10/12/2026`, or Bangla `১০ ডিসেম্বর ২০২৬`)*
     - `serial_number` — Serial number *(auto-generated at issue; designer previews `<PREFIX>-<YYYY>-0001`)*
  3. **Custom field:** creator defines a unique field key (normalized slug, 2–40 chars) and display label (1–60 chars, e.g. *"Role"*, *"Duration"*, *"Supervisor"*), required/optional toggle and optional default value.
- **Positioning and accessibility:**
  - Coordinates `x` (`0–95%`), `y` (`0–95%`) and box `width` (`5–100%`, with `x + width <= 100%`) are percentages of the physical page (2 decimal places), so screen and print match identically.
  - On desktop, fields can be **dragged** with a pointer (with optional horizontal-center guide snap) and resized by their width handle.
  - Every field is equally editable by **keyboard** (focus field on canvas: Arrow nudges `0.5%`, Shift+Arrow nudges `2%`) and via **numeric inputs** in the field inspector (full support on phones and for exact placement).
- **Typography and Bangla support:**
  - Curated print-ready font families:
    - `source-serif` — Classic Serif (`Source Serif 4`, Georgia, serif)
    - `fraunces` — Editorial Display (`Fraunces`, Georgia, serif)
    - `inter` — Clean Sans (`Inter`, Arial, sans-serif)
    - `mono` — Monospace (`IBM Plex Mono`, Courier New, monospace)
    - `noto-serif-bn` — **Bangla Serif** (`Noto Serif Bengali`, `Nikosh`, `SolaimanLipi`, `Nirmala UI`, serif)
    - `noto-sans-bn` — **Bangla Sans** (`Noto Sans Bengali`, `Kalpurush`, `Nirmala UI`, sans-serif)
  - Font size `6–72 pt` (0.5 pt steps), weight (`400`, `600`, `700`), italic toggle, hex color (`#RRGGBB`, with 5 department swatches), alignment (`left`, `center`, `right`), line height (`1.0–1.8`, default `1.25`), automatic wrapping inside the field's width, and optional uppercase toggle (for Latin text).
  - `Noto Serif Bengali` and `Noto Sans Bengali` load through the certificate layout's font stylesheet (matching `src/app/layout.tsx`'s existing Google Fonts strategy) with Windows/Bangladesh local fallbacks (`Nikosh`, `SolaimanLipi`, `Kalpurush`, `Nirmala UI`) when offline.
- **Live designer preview:**
  - Uses CSS container query units (`calc(<pt> * 100cqw / <pageWidthPt>)`) inside an exact-aspect-ratio container so text wraps identically at desktop, phone and full print scale.
  - Toggles for **English sample** / **Bangla sample** and **Show field frames**.
  - Unsaved changes prompt before navigating away; stale saves (`updated_at` changed) are refused with a clear message.

### Signature and seal overlays (D-4)

- Stored in the department's `certificate_files` table (`kind = 'signature'`), PNG or JPEG by content bytes, up to **500 KB** (`512,000` bytes) and `2000 × 2000 px`, with a label (2–120 characters, e.g. *"Head of CSE — Signature"*).
- Placed on a draft version with `x`, `y` and `width` (`3–50%` of page width); height follows the image's natural aspect ratio automatically so signatures never stretch.
- **Immutability:** binary bytes are never updated. A signature referenced by any template version cannot be deleted; **Retire** removes it from the designer picker for new drafts while preserving exact rendering for all existing versions and reprints. Unused signatures can be deleted after confirmation.
- **Protected delivery:** `/certificates/files/[fileId]` serves both backgrounds and signatures only to holders of `manage_certificates` for the file's department, with the checked MIME type (`image/png` or `image/jpeg`), `X-Content-Type-Options: nosniff`, `Cache-Control: private, no-store, max-age=0` and `Content-Security-Policy: default-src 'none'; sandbox`.

### Issuing a single certificate, printing and exact regeneration (D-6, D-7)

- **Issue form (`/certificates/issue`):**
  - Lists active templates that have an `active` version.
  - Accepts **Recipient name** (required, 1–160 characters), optional **Student ID** (up to 64 characters, leading zeroes preserved), optional **Term** (defaults to active term if present), **Issue date** (defaults to `dhakaToday()`), and every data-bound and custom field placed on the active version (with required validation).
  - For actors holding `manage_students`, an optional **Pick from student directory** search prefills matching standard fields and links `student_id`. Changing a student's name later in the directory never rewrites an already-issued certificate's snapshot.
  - Live preview shows the exact certificate layout with a screen-only **`PREVIEW — NOT ISSUED`** banner and placeholder serial `<PREFIX>-<YYYY>-####`. No serial number is consumed until **Issue certificate** succeeds.
- **Atomic issuing:**
  - Server transaction checks `manage_certificates` for the department, verifies the template is `active` and its active version still matches the version previewed (refusing stale forms if a newer version was activated meanwhile), allocates the next sequential counter from `certificate_serial_counters` for `(department_id, serial_prefix, issue_year)`, formats `<PREFIX>-<YYYY>-<NNNN>` (4-digit zero-padded, expanding naturally past 9999), inserts `issued_certificates` with locked `template_version_id` and resolved `field_values` snapshot (including exact formatted date and serial), and writes `certificate.issue` audit in the same commit.
- **Print / Save as PDF (`/certificates/issued/[id]/print`):**
  - Served with `Cache-Control: private, no-store, max-age=0`.
  - Renders the locked `template_version_id` (background image, page geometry, signature overlays, field positions and typography) and the frozen `field_values` snapshot verbatim — even if the template has moved to `v2`, been archived, or its signature has been retired.
  - Print CSS sizes the sheet to exact physical millimeters (`297mm × 210mm`, `210mm × 297mm`, etc.) with named `@page { margin: 0 }`, `-webkit-print-color-adjust: exact`, `print-color-adjust: exact` and exact physical `pt` font sizes matching the screen container ratio.
- **Reprinting:**
  - Initial issue opens the certificate detail page with **Print original** (opening the read-only print page).
  - Subsequent prints use **Record reprint & open print** (POST action with optional note up to 300 characters), which appends an immutable row to `certificate_reprints` and audits `certificate.reprint` atomically before opening the print page. GET print pages never mutate the database.
- **Voiding and reissuing:**
  - Issued certificates are never edited or deleted (enforced by a database trigger).
  - **Void certificate** requires a reason (3–300 characters) and confirmation, transitions `issued → voided`, keeps the serial permanently occupied (never reused), refuses ordinary reprints on the server, shows a diagonal **`VOID`** watermark on the inspection print view, and offers **Reissue as new** (prefilling `/certificates/issue` from the voided certificate onto the template's current active version and recording `replaces_certificate_id`).

### Issue register and CSV export

- **Register (`/certificates/register`):** lists the department's issued certificates newest first, 25 per page, showing serial number, recipient name and Student ID, template and version, issue date, issuer, reprint count, status (`Issued` / `Voided`) and **Open**.
- **Search and filters:** filter by template, category, status (`All`, `Issued`, `Voided`) and issue date range; search by serial number, recipient name or Student ID via POST Server Action (keeping recipient identities out of GET URLs, matching STU-01A D-1).
- **CSV export (`/certificates/register/export`):** authenticated POST/download using `safeCsv` (formula-injection escaping + UTF-8 BOM so Bangla recipient names open cleanly in Excel), `Cache-Control: private, no-store, max-age=0`, `X-Content-Type-Options: nosniff`, audited as `certificate.register_export` with filter summary and row count. Columns: `Serial Number`, `Status`, `Template`, `Version`, `Category`, `Recipient Name`, `Student ID`, `Issue Date`, `Issued By`, `Issued At (Dhaka)`, `Reprints`, `Void Reason`, `Replaces Serial`.

### Storage, migration and unchanged outputs

- **Forward-only additive migration `0031_certificates`:** creates `certificate_files`, `certificate_templates`, `certificate_template_versions`, `certificate_serial_counters`, `issued_certificates` and `certificate_reprints`, with named `CHECK` constraints (no `BETWEEN`), partial unique indexes, and immutability guard triggers on `certificate_files` bytes, `certificate_template_versions`, `issued_certificates` and `certificate_reprints`. Changes no existing table or row.
- **`next.config.ts`:** raises `experimental.serverActions.bodySizeLimit` from `"3mb"` to `"6mb"` so a 5 MB certificate background plus form fields fits (leave attachments remain enforced at 2 MB in `src/lib/leave-files.ts` and migration `0029`), and adds `Cache-Control: private, no-store, max-age=0` on `/certificates/issued/:id/print`.
- **Unchanged outputs:** routine publications, snapshots, fingerprints, public routine, archive, routine CSV, official package, teacher routines, class changes, attendance, extra load, leave, My day, tasks and duties are untouched.

### States

Every screen works at desktop (1440 px), 390 px and 320 px with keyboard access, labels, focus, announced feedback and no page-wide overflow:

- empty template library, empty signature library and empty issue register;
- template with Draft only (blocked from issuing with clear explanation), Active version, Superseded version, and Archived template;
- refused uploads (SVG, PDF, corrupt bytes, empty file, > 5 MB background, > 500 KB signature, > 6000 px dimensions) and low-DPI/orientation warnings;
- designer with fixed text, standard fields, custom fields, Bangla text (with conjuncts and vowel signs) and a signature overlay, moved by pointer drag, keyboard arrows and numeric inputs;
- issuing with student directory prefill (unscoped admin, no phone shown) and manual entry (department approver, no directory access);
- stale draft save refused and stale template version refused at issue time;
- exact reprint of a v1 certificate after v2 is activated and the original signature is retired;
- voided certificate (reprint refused, `VOID` watermark on print inspection) and Reissue as new linking to the voided serial;
- unauthorized roles (`teacher`, `routine_coordinator`, `accounts_officer`, `read_only_viewer`) refused on every page, action, file route, print page and CSV export;
- A4 landscape and A4 portrait print previews without clipping or unintended second pages.

## Out of scope (later, or a decision for the institution)

- **Bulk certificate generation** from portal batches/courses and CSV/`.xlsx` uploads, multi-page PDF/ZIP output and bulk run history (**CERT-01B**, keeping #42 open).
- **Public online / QR certificate verification** (D-8: requires an institutional decision on which recipient fields may be public).
- **PDF or Word (`.docx`) background uploads** and server-side PDF rendering engines (D-2, D-7).
- **Emailing certificates to recipients** (no mail provider yet).
- **Exam grades or CGPA computation** (not stored in the portal).
- **Two-person approval before issuing a certificate.**
- **Migrating the institutional database** (separate, backed-up, owner-approved operation).

## Acceptance criteria

| ID | Observable condition | Verification method |
| --- | --- | --- |
| AC-01 | **Certificates** appears under Administration only for holders of `manage_certificates`. Every page, action, file route, print route and CSV export enforces `manage_certificates` for the resource's department; other roles and cross-department requests are refused without disclosing existence. Student directory prefill additionally requires `manage_students` and never exposes private phone numbers. | Safety group permission matrix; compiled Edge review per role |
| AC-02 | Background (PNG/JPEG, up to 5 MB, up to 6000 × 6000 px) and signature (PNG/JPEG, up to 500 KB, up to 2000 × 2000 px) uploads validate content bytes and parsed dimensions; invalid, oversized, empty and SVG/PDF files write nothing. Stored files are served only to authorized department holders with checked MIME type, `nosniff`, `no-store` and sandbox CSP. | Domain tests; both-adapter safety group |
| AC-03 | Templates follow the Draft → Active → Superseded lifecycle: at most one Draft and one Active per template, DB triggers refuse editing or deleting Active/Superseded versions or mutating file bytes, New version clones without duplicating background bytes, Archive blocks new issuance while keeping reprints working, and Delete is allowed only with zero issued certificates. | Domain tests; both-adapter safety group (triggers and constraints) |
| AC-04 | The field designer supports fixed text, all 9 standard fields, custom fields (up to 30), signature overlays (up to 4), Bangla and Latin font families, size/weight/italic/color/alignment/wrapping, pointer drag, keyboard arrows and numeric controls, and English/Bangla live preview with stale-save refusal. | Domain tests; compiled Edge review (desktop, 390 px, 320 px, Bangla text) |
| AC-05 | Issuing allocates sequential, unique, non-reusable `<PREFIX>-<YYYY>-<NNNN>` serials atomically under concurrent requests, freezes `template_version_id` and `field_values`, refuses stale template versions, and writes the issue and audit event in one transaction (rolled back if audit fails). | Both-adapter safety group (concurrency and audit rollback) |
| AC-06 | Printing renders exact A4/Letter dimensions matching the designer layout, including Bangla conjuncts/vowels and signature overlays, served `private, no-store`. Reprinting a v1 certificate after v2 is activated and the v1 signature is retired produces the exact v1 layout and logs an immutable reprint record + audit event. | Compiled Edge A4 print review; both-adapter safety group |
| AC-07 | Issued certificates cannot be edited or deleted (DB trigger). Voiding requires a reason, blocks ordinary reprints, shows a `VOID` watermark on inspection print, preserves the serial, and supports Reissue as new linked via `replaces_certificate_id`. | Both-adapter safety group; compiled Edge flow |
| AC-08 | The Issue register filters by template, category, status and date range, searches serial/name/Student ID without putting recipient identities in GET URLs, and exports formula-safe UTF-8 CSV (with BOM) matching the filtered register, audited without raw PII. | Domain tests; safety group; compiled Edge review |
| AC-09 | Forward-only migration `0031` applies to populated PGlite and PostgreSQL copies, changes no existing row, preserves full binary checksums across backup and restore, passes BUG-26 reset and BUG-29 time-zone checks, and leaves all publication fingerprints and unrelated outputs unchanged. | Both-adapter migration and backup/restore evidence; full safety suite |
| AC-10 | All listed states work at 1440, 390 and 320 px with keyboard access, labels, focus, announcements, no page-wide overflow and zero axe WCAG 2.1 AA violations. Typecheck, lint, domain tests, default build and safety checks pass (or unavailable checks are recorded honestly). No institutional database is opened or migrated. | Recorded commands, Edge review and axe checks |

## Owner decisions (approved as recommended on 10 December 2026)

| ID | Question | Recommendation |
| --- | --- | --- |
| D-1 | Split #42 into two slices? | **Yes, matching row 26:** **CERT-01A** delivers templates with immutable versions, field designer, signature overlays, single-certificate preview/issue/print/reprint and the issue register (migration `0031`); **CERT-01B** delivers bulk generation from portal batches/courses and CSV/`.xlsx` files, multi-page PDF/ZIP output and bulk run history. #42 stays open until CERT-01B is accepted. *Alternative:* combine single and bulk into one larger delivery. |
| D-2 | Which template background format, upload cap and storage should we use? | **PNG or JPEG images** (checked by file bytes and parsed dimensions, up to **5 MB** and **6000 × 6000 px**) stored in the database (`bytea`) so existing PGlite backups and PostgreSQL dumps include them and hosted deployment needs no disk storage. Raise `serverActions.bodySizeLimit` from `"3mb"` to `"6mb"` (leave attachments stay capped at 2 MB). Designers export once from Canva, Illustrator, PowerPoint or Word to PNG/JPEG. *Alternatives:* accept PDF backgrounds too (needs a PDF engine and breaks Bangla shaping in pure-JS PDF tools); keep a 2 MB background limit; or store files on local disk (outside backups). |
| D-3 | Which certificate types, fields and Bangla fonts should the designer support? | Fixed categories (`Participation`, `Completion`, `Appreciation`, `Achievement`, `Academic`, `Other`), a per-template serial prefix (never hardcoding provisional `PUST`), fixed text, 9 standard data fields (including formatted English and Bangla dates), and arbitrary **custom fields** (up to 30 per version). Curated print fonts including **Bangla Serif (`Noto Serif Bengali`)** and **Bangla Sans (`Noto Sans Bengali`)** with local fallbacks (`Nikosh`, `SolaimanLipi`, `Kalpurush`, `Nirmala UI`), plus Latin serif, display, sans and monospace. *Alternatives:* bundle self-hosted `.woff2` font files in the repo instead of Google Fonts + local fallbacks; or omit custom fields. |
| D-4 | Include optional signature and seal image overlays in CERT-01A? | **Yes:** a department **Signatures & seals** library (PNG or JPEG up to 500 KB, up to 4 overlays per version, positioned with fixed aspect ratio). Referenced images are immutable and can be retired when leadership changes so historical reprints keep the exact original signature. Templates signed by hand or with baked-in signatures simply add none. *Alternative:* defer signature uploads to a later slice and rely on hand signatures or artwork-baked signatures for now. |
| D-5 | Who can manage templates, issue certificates and view the issue register? | New department-scoped capability **`manage_certificates`** for `system_administrator`, `academic_administrator` and `department_approver` (Head of Department). Prefilling from the student directory additionally requires `manage_students` (preserving STU-01A's privacy boundary; phone is never loaded). Other roles have no access. *Alternatives:* also grant `manage_certificates` to `routine_coordinator`; split template design and issuing into two capabilities; or allow `read_only_viewer` read-only access to the register. |
| D-6 | How should versioning, serial numbers, reprints and mistakes work? | Editable **Draft** → frozen **Active** → **Superseded** versions (DB-trigger immutable); sequential unique serials `<PREFIX>-<YYYY>-<NNNN>` allocated atomically per `(department, prefix, year)`; reprints always render the locked version + value snapshot and log an immutable reprint entry; mistakes are **Voided** with a mandatory reason (serial never reused, ordinary reprint refused, `VOID` watermark on inspection) with **Reissue as new** linking to the voided record. *Alternatives:* allow editing issued certificates in place; or allow issuing directly from a Draft. |
| D-7 | How should certificates print and save as PDF in CERT-01A? | **One HTML/CSS page projection** at exact physical A4/Letter millimeter dimensions matching the visual designer 1-to-1, using browser **Print / Save as PDF** (`print-color-adjust: exact`). This uses native HarfBuzz/DirectWrite shaping so Bangla conjuncts and vowel signs render accurately with zero heavy PDF dependencies locally or on serverless hosts. *Alternative:* add a server-side PDF generator now (note: `pdf-lib` mishandles Bangla complex script shaping; headless browser rendering on serverless hosts adds deployment weight; bulk ZIP/PDF output will be decided in CERT-01B). |
| D-8 | Should certificates be publicly verifiable online (QR / lookup link) now? | **No — internal issue register only in CERT-01A.** No public endpoint or QR code is added now, so no recipient name or Student ID is exposed publicly without an explicit institutional privacy decision (matching D-02). Revisit online/QR verification as a separate decision once the university sets its public field policy. *Alternative:* add a public `/public/verify/[serial]` lookup and optional QR overlay now. |

## Sources

- Issue #42, read 10 December 2026 (`gh issue view 42`: open, no comments). Its proposed scope and open questions are addressed in D-1–D-8 above.
- [Local delivery plan row 26](../../plans/LOCAL_DELIVERY_2026-10-26.md), [owner brainstorm triage](../../plans/owner-brainstorm-2026-09-30.md), [roadmap](../../ROADMAP.md), [product requirements](../../PRODUCT_REQUIREMENTS.md) (§17 data migration/deletion rules), [institutional decisions](../../decisions/INSTITUTIONAL_DECISIONS.md) (D-02 public contact discipline; no certificate decisions recorded), [database recovery](../../operations/DATABASE_RECOVERY.md), [STU-01A specification](../STU-01A/spec.md) (D-1 private student directory), [LEAVE-01B specification](../LEAVE-01B/spec.md) (D-1/D-7 `bytea` storage and upload limits).
- Code: `src/db/schema.ts`, `src/db/reset-access.ts`, `src/lib/auth/policy.ts`, `src/lib/auth/index.ts`, `src/lib/auth/audit.ts`, `src/lib/leave-files.ts`, `src/app/(portal)/leave/[id]/attachments/[attachmentId]/route.ts`, `src/app/(portal)/leave/[id]/print/page.tsx`, `src/lib/student-directory.ts`, `src/lib/csv-safe.ts`, `src/lib/constants.ts`, `src/components/nav.tsx`, `src/app/layout.tsx`, `src/app/globals.css`, `next.config.ts`, `drizzle/0025_routine-publication-requests.sql`, `drizzle/0029_leave-attachments.sql`, `drizzle/0030_tasks-and-duties.sql`, `scripts/safety/time-zone.check.ts`, `scripts/verify-db-free.ts`, `package.json`.
- Next.js 16 docs in `node_modules/next/dist/docs/`: `01-app/03-api-reference/05-config/01-next-config-js/serverActions.md` (`bodySizeLimit` and multipart overhead).
