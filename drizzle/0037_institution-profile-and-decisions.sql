-- SET-01C (#14): Editable Institution Profile (singleton + append-only PNG/JPEG logo assets)
-- and Actionable Institutional Decision Register (seeded idempotently with 21 documented items).
-- Strictly additive and idempotent for populated databases and reapply checks.

CREATE TABLE IF NOT EXISTS "institution_logo_assets" (
  "id" serial PRIMARY KEY NOT NULL,
  "file_name" text NOT NULL,
  "content_type" text NOT NULL,
  "byte_size" integer NOT NULL,
  "width_px" integer NOT NULL,
  "height_px" integer NOT NULL,
  "sha256" text NOT NULL,
  "content" bytea NOT NULL,
  "uploaded_by_user_id" integer REFERENCES "portal_users"("id"),
  "uploaded_at" timestamp with time zone DEFAULT now() NOT NULL,
  "retired_by_user_id" integer REFERENCES "portal_users"("id"),
  "retired_at" timestamp with time zone,
  CONSTRAINT "institution_logo_assets_type_chk" CHECK ("content_type" IN ('image/png', 'image/jpeg')),
  CONSTRAINT "institution_logo_assets_size_chk" CHECK ("byte_size" > 0 AND "byte_size" <= 512000),
  CONSTRAINT "institution_logo_assets_dims_chk" CHECK ("width_px" >= 16 AND "width_px" <= 2000 AND "height_px" >= 16 AND "height_px" <= 2000)
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "institution_logo_assets_uploaded_idx" ON "institution_logo_assets" ("uploaded_at");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "institution_profile" (
  "id" integer PRIMARY KEY NOT NULL DEFAULT 1,
  "university_name" text NOT NULL,
  "department_name" text NOT NULL,
  "department_short_name" text NOT NULL,
  "programme_name" text NOT NULL,
  "campus_location" text,
  "acronym" text,
  "acronym_confirmed" boolean NOT NULL DEFAULT false,
  "portal_title" text NOT NULL,
  "time_zone" text NOT NULL DEFAULT 'Asia/Dhaka',
  "logo_file_id" integer REFERENCES "institution_logo_assets"("id"),
  "revision" integer NOT NULL DEFAULT 1,
  "updated_by_user_id" integer REFERENCES "portal_users"("id"),
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "institution_profile_singleton_chk" CHECK ("id" = 1),
  CONSTRAINT "institution_profile_revision_chk" CHECK ("revision" >= 1),
  CONSTRAINT "institution_profile_names_chk" CHECK (
    length(btrim("university_name")) >= 2
    AND length(btrim("department_name")) >= 2
    AND length(btrim("department_short_name")) >= 2
    AND length(btrim("programme_name")) >= 2
    AND length(btrim("portal_title")) >= 2
  ),
  CONSTRAINT "institution_profile_acronym_chk" CHECK (NOT "acronym_confirmed" OR length(btrim(coalesce("acronym", ''))) > 0)
);
--> statement-breakpoint
INSERT INTO "institution_profile" (
  "id", "university_name", "department_name", "department_short_name",
  "programme_name", "campus_location", "acronym", "acronym_confirmed",
  "portal_title", "time_zone", "logo_file_id", "revision"
) VALUES (
  1,
  'Pundra University of Science & Technology',
  'Department of Computer Science & Engineering',
  'Department of CSE',
  'B.Sc. in CSE',
  'Bogura',
  'PUST',
  false,
  'Pundra Academic Operations',
  'Asia/Dhaka',
  NULL,
  1
) ON CONFLICT ("id") DO NOTHING;
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "institutional_decisions" (
  "id" serial PRIMARY KEY NOT NULL,
  "code" text NOT NULL,
  "category" text NOT NULL,
  "title" text NOT NULL,
  "status" text NOT NULL DEFAULT 'open',
  "owner_name" text,
  "current_assumption" text,
  "evidence" text,
  "decision_text" text,
  "effective_term_id" integer REFERENCES "academic_terms"("id") ON DELETE RESTRICT,
  "affected_modules" text[] NOT NULL DEFAULT ARRAY[]::text[],
  "decided_by_user_id" integer REFERENCES "portal_users"("id"),
  "decided_at" timestamp with time zone,
  "sort_order" integer NOT NULL DEFAULT 100,
  "revision" integer NOT NULL DEFAULT 1,
  "archived_by_user_id" integer REFERENCES "portal_users"("id"),
  "archived_at" timestamp with time zone,
  "created_by_user_id" integer REFERENCES "portal_users"("id"),
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_by_user_id" integer REFERENCES "portal_users"("id"),
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "institutional_decisions_category_chk" CHECK ("category" IN ('blocking', 'operational')),
  CONSTRAINT "institutional_decisions_status_chk" CHECK ("status" IN ('open', 'in_review', 'decided', 'deferred')),
  CONSTRAINT "institutional_decisions_title_chk" CHECK (length(btrim("title")) >= 3),
  CONSTRAINT "institutional_decisions_revision_chk" CHECK ("revision" >= 1),
  CONSTRAINT "institutional_decisions_decided_complete_chk" CHECK (
    "status" <> 'decided' OR (
      length(btrim(coalesce("owner_name", ''))) > 0
      AND length(btrim(coalesce("evidence", ''))) > 0
      AND length(btrim(coalesce("decision_text", ''))) > 0
    )
  )
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "institutional_decisions_code_uq" ON "institutional_decisions" ("code");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "institutional_decisions_cat_status_idx" ON "institutional_decisions" ("category", "status", "archived_at");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "institutional_decisions_term_idx" ON "institutional_decisions" ("effective_term_id");
--> statement-breakpoint
INSERT INTO "institutional_decisions" (
  "code", "category", "title", "status", "owner_name", "current_assumption", "affected_modules", "sort_order"
)
SELECT v."code", v."category", v."title", v."status", v."owner_name"::text, v."current_assumption", v."affected_modules", v."sort_order"
FROM (VALUES
  ('DEC-01', 'blocking', 'Approved institution acronym and official branding (do not assume “PUST”).', 'open', NULL, 'Acronym “PUST” is displayed as provisional on Settings and omitted from official printed sheets until formally confirmed.', ARRAY['settings', 'publications', 'certificates'], 1),
  ('DEC-02', 'blocking', 'Official HSC permitted days and the Friday exception policy.', 'open', NULL, 'HSC teaches Saturday–Tuesday by default; batch-specific Friday exceptions are modeled per batch rather than stream-wide.', ARRAY['routine', 'publications'], 2),
  ('DEC-03', 'blocking', 'Exact HSC Friday/Saturday exceptional times (incl. the blue 12:00 PM–2:30 PM label).', 'open', NULL, 'Exact start/end minutes are stored per meeting and displayed alongside period columns.', ARRAY['routine', 'publications'], 3),
  ('DEC-04', 'blocking', 'Exact Diploma Saturday morning windows and breaks.', 'open', NULL, 'Term-owned period patterns and breaks in Days & periods govern Diploma windows.', ARRAY['routine', 'publications'], 4),
  ('DEC-05', 'blocking', 'Resolution of the shared Friday 12:00–13:00 vs 12:00–13:15 timing for merged CSE-2101.', 'open', NULL, 'Preserved as a source reconciliation blocker until confirmed against the official source routine.', ARRAY['routine', 'publications'], 5),
  ('DEC-06', 'blocking', 'Meaning of each OD record type (teaching vs room reservation vs both).', 'open', NULL, 'Cross-department commitments distinguish room-only, partial-teacher, teaching, and unresolved notes without fabricating missing facts.', ARRAY['external_commitments', 'routine', 'workload'], 6),
  ('DEC-07', 'blocking', 'Verified teacher identities and home departments (import-time counts unconfirmed).', 'open', NULL, 'Unknown codes (SI, AS, MNI, HUH) remain unresolved and UT stays a vacancy placeholder rather than a named teacher.', ARRAY['teachers', 'routine', 'publications'], 7),
  ('DEC-08', 'blocking', 'Actual room capacities, types, and control/ownership.', 'open', NULL, 'Rooms 406/407/408 are modeled as computer labs and 505 as computer/microprocessor/networking/theory-capable; unknown capacity is never zero.', ARRAY['rooms', 'routine'], 8),
  ('DEC-09', 'blocking', 'Student counts for shared departmental classes (EEE-22B).', 'open', NULL, 'Unverified student counts display as unverified/unknown rather than zero.', ARRAY['batches', 'courses', 'rooms'], 9),
  ('DEC-10', 'blocking', 'Approved course contact-time requirements by stream and course type.', 'open', NULL, 'Weekly meeting counts and required minutes are configured per teaching group.', ARRAY['courses', 'routine'], 10),
  ('DEC-11', 'blocking', 'Workload calculation policy for merged classes, separate sections, co-teaching, supervision, and external teaching.', 'open', NULL, 'Workload totals sum explicit teaching-group allocation units (hundredths); extra-load threshold is strictly above 15 units.', ARRAY['workload', 'extra_load', 'courses'], 11),
  ('DEC-12', 'blocking', 'Publication approver and permitted policy overrides.', 'open', NULL, 'Two-person approval is enforced for routine publication (GOV-01A), extra-load claims (GOV-01B), and policy changes (SET-01B); remaining override authority is pending D-06 confirmation.', ARRAY['publications', 'settings', 'extra_load', 'attendance'], 12),
  ('OPS-01', 'operational', 'Public viewer scope and share policy.', 'open', NULL, 'Public viewer exposes only approved published snapshots at /public/routine; working drafts remain authenticated.', ARRAY['publications', 'access'], 101),
  ('OPS-02', 'operational', 'Public staff/CR contact visibility.', 'open', NULL, 'Governed by owner-approved D-02 allowlist (schemaVersion 6) with per-contact opt-outs; older snapshots stay redacted.', ARRAY['publications', 'teachers'], 102),
  ('OPS-03', 'operational', 'Hosting budget and worker/PDF requirements.', 'open', NULL, 'Deployment uses Next.js on Vercel with hosted PostgreSQL and browser/A4 print generation; final hosting sign-off deferred to DEP-01.', ARRAY['deployment'], 103),
  ('OPS-04', 'operational', 'Domain ownership.', 'open', NULL, 'Final HTTPS production origin and DNS owner to be confirmed under DEP-01 / D-07.', ARRAY['deployment', 'access'], 104),
  ('OPS-05', 'operational', 'Data retention policy.', 'open', NULL, 'Historical terms, publications, attendance, claims, certificates, and audits are preserved read-only; no destructive cascade deletes.', ARRAY['settings', 'deployment'], 105),
  ('OPS-06', 'operational', 'Backup/recovery objectives (RPO/RTO sign-off).', 'open', NULL, 'Encrypted logical PostgreSQL backup/restore and cold PGlite copy procedures are verified; named owners and RPO/RTO await D-07 / DEP-01.', ARRAY['deployment'], 106),
  ('OPS-07', 'operational', 'Email/notification provider.', 'open', NULL, 'Password setup/reset links are issued directly by administrators in-portal; no outbound email provider is configured yet.', ARRAY['access', 'deployment'], 107),
  ('OPS-08', 'operational', 'Need for Bangla UI.', 'open', NULL, 'Portal interface is English; certificates support Bangla fonts and Bangla date/digit formatting (CERT-01A/B).', ARRAY['settings', 'certificates'], 108),
  ('OPS-09', 'operational', 'Expected concurrent users and future department expansion.', 'open', NULL, 'Role assignments support department scoping and multi-department courses/enrollments; single-department CSE profile is active.', ARRAY['deployment', 'access', 'settings'], 109)
) AS v("code", "category", "title", "status", "owner_name", "current_assumption", "affected_modules", "sort_order")
WHERE NOT EXISTS (
  SELECT 1 FROM "institutional_decisions" d WHERE d."code" = v."code"
)
ON CONFLICT ("code") DO NOTHING;
