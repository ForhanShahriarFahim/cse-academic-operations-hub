-- CERT-01A: certificate templates with immutable versions, database-stored PNG/JPEG backgrounds and signatures,
-- atomic sequential serials, immutable issued certificates and append-only reprint history (D-1–D-8).
-- Additive; writes no rows and changes no existing table or value.
-- Checks avoid BETWEEN so restored definitions deparse identically (dump/restore fingerprint parity).
CREATE TABLE IF NOT EXISTS "certificate_files" (
  "id" serial PRIMARY KEY NOT NULL,
  "department_id" integer NOT NULL REFERENCES "departments"("id"),
  "kind" text NOT NULL,
  "label" text NOT NULL,
  "file_name" text NOT NULL,
  "content_type" text NOT NULL,
  "byte_size" integer NOT NULL,
  "width_px" integer NOT NULL,
  "height_px" integer NOT NULL,
  "sha256" text NOT NULL,
  "content" bytea NOT NULL,
  "status" text DEFAULT 'active' NOT NULL,
  "uploaded_by_user_id" integer NOT NULL REFERENCES "portal_users"("id"),
  "uploaded_at" timestamp with time zone DEFAULT now() NOT NULL,
  "retired_by_user_id" integer REFERENCES "portal_users"("id"),
  "retired_at" timestamp with time zone,
  CONSTRAINT "certificate_files_kind_ck" CHECK ("kind" IN ('background', 'signature')),
  CONSTRAINT "certificate_files_label_ck" CHECK (char_length("label") >= 2 AND char_length("label") <= 120 AND "label" = btrim("label")),
  CONSTRAINT "certificate_files_name_ck" CHECK (char_length("file_name") >= 1 AND char_length("file_name") <= 120),
  CONSTRAINT "certificate_files_type_ck" CHECK ("content_type" IN ('image/png', 'image/jpeg')),
  CONSTRAINT "certificate_files_limits_ck" CHECK (
    ("kind" = 'background' AND "byte_size" >= 1 AND "byte_size" <= 5242880 AND "width_px" >= 1 AND "width_px" <= 6000 AND "height_px" >= 1 AND "height_px" <= 6000)
    OR ("kind" = 'signature' AND "byte_size" >= 1 AND "byte_size" <= 512000 AND "width_px" >= 1 AND "width_px" <= 2000 AND "height_px" >= 1 AND "height_px" <= 2000)
  ),
  CONSTRAINT "certificate_files_content_ck" CHECK (octet_length("content") = "byte_size"),
  CONSTRAINT "certificate_files_sha256_ck" CHECK ("sha256" ~ '^[0-9a-f]{64}$'),
  CONSTRAINT "certificate_files_status_ck" CHECK (
    ("status" = 'active' AND "retired_at" IS NULL AND "retired_by_user_id" IS NULL)
    OR ("status" = 'retired' AND "retired_at" IS NOT NULL AND "retired_by_user_id" IS NOT NULL)
  )
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "certificate_files_dept_kind_idx" ON "certificate_files" ("department_id", "kind", "status");
--> statement-breakpoint
CREATE OR REPLACE FUNCTION "certificate_files_guard"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW."department_id" <> OLD."department_id" OR NEW."kind" <> OLD."kind" OR NEW."file_name" <> OLD."file_name"
    OR NEW."content_type" <> OLD."content_type" OR NEW."byte_size" <> OLD."byte_size"
    OR NEW."width_px" <> OLD."width_px" OR NEW."height_px" <> OLD."height_px"
    OR NEW."sha256" <> OLD."sha256" OR NEW."content" <> OLD."content"
    OR NEW."uploaded_by_user_id" <> OLD."uploaded_by_user_id" OR NEW."uploaded_at" <> OLD."uploaded_at" THEN
    RAISE EXCEPTION 'certificate file binary content and metadata are immutable' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint
DROP TRIGGER IF EXISTS "certificate_files_guard_trg" ON "certificate_files";
--> statement-breakpoint
CREATE TRIGGER "certificate_files_guard_trg" BEFORE UPDATE ON "certificate_files" FOR EACH ROW EXECUTE FUNCTION "certificate_files_guard"();
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "certificate_templates" (
  "id" serial PRIMARY KEY NOT NULL,
  "department_id" integer NOT NULL REFERENCES "departments"("id"),
  "name" text NOT NULL,
  "category" text NOT NULL,
  "serial_prefix" text NOT NULL,
  "description" text,
  "status" text DEFAULT 'active' NOT NULL,
  "created_by_user_id" integer NOT NULL REFERENCES "portal_users"("id"),
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  "archived_by_user_id" integer REFERENCES "portal_users"("id"),
  "archived_at" timestamp with time zone,
  CONSTRAINT "certificate_templates_name_ck" CHECK (char_length("name") >= 2 AND char_length("name") <= 120 AND "name" = btrim("name")),
  CONSTRAINT "certificate_templates_category_ck" CHECK ("category" IN ('participation', 'completion', 'appreciation', 'achievement', 'academic', 'other')),
  CONSTRAINT "certificate_templates_prefix_ck" CHECK ("serial_prefix" ~ '^[A-Z0-9][A-Z0-9-]{1,19}$'),
  CONSTRAINT "certificate_templates_description_ck" CHECK ("description" IS NULL OR (char_length("description") >= 1 AND char_length("description") <= 500 AND "description" = btrim("description"))),
  CONSTRAINT "certificate_templates_status_ck" CHECK (
    ("status" = 'active' AND "archived_at" IS NULL AND "archived_by_user_id" IS NULL)
    OR ("status" = 'archived' AND "archived_at" IS NOT NULL AND "archived_by_user_id" IS NOT NULL)
  )
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "certificate_templates_dept_name_uq" ON "certificate_templates" ("department_id", lower("name"));
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "certificate_templates_dept_status_idx" ON "certificate_templates" ("department_id", "status");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "certificate_template_versions" (
  "id" serial PRIMARY KEY NOT NULL,
  "template_id" integer NOT NULL REFERENCES "certificate_templates"("id"),
  "version_number" integer NOT NULL,
  "status" text DEFAULT 'draft' NOT NULL,
  "page_size" text DEFAULT 'a4' NOT NULL,
  "orientation" text DEFAULT 'landscape' NOT NULL,
  "background_file_id" integer NOT NULL REFERENCES "certificate_files"("id"),
  "layout" jsonb NOT NULL,
  "change_note" text,
  "created_by_user_id" integer NOT NULL REFERENCES "portal_users"("id"),
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  "activated_by_user_id" integer REFERENCES "portal_users"("id"),
  "activated_at" timestamp with time zone,
  "superseded_at" timestamp with time zone,
  CONSTRAINT "certificate_template_versions_number_ck" CHECK ("version_number" >= 1),
  CONSTRAINT "certificate_template_versions_page_ck" CHECK ("page_size" IN ('a4', 'letter')),
  CONSTRAINT "certificate_template_versions_orientation_ck" CHECK ("orientation" IN ('landscape', 'portrait')),
  CONSTRAINT "certificate_template_versions_note_ck" CHECK ("change_note" IS NULL OR (char_length("change_note") >= 1 AND char_length("change_note") <= 300 AND "change_note" = btrim("change_note"))),
  CONSTRAINT "certificate_template_versions_state_ck" CHECK (
    ("status" = 'draft' AND "activated_at" IS NULL AND "activated_by_user_id" IS NULL AND "superseded_at" IS NULL)
    OR ("status" = 'active' AND "activated_at" IS NOT NULL AND "activated_by_user_id" IS NOT NULL AND "superseded_at" IS NULL)
    OR ("status" = 'superseded' AND "activated_at" IS NOT NULL AND "activated_by_user_id" IS NOT NULL AND "superseded_at" IS NOT NULL)
  )
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "certificate_template_versions_number_uq" ON "certificate_template_versions" ("template_id", "version_number");
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "certificate_template_versions_one_active_uq" ON "certificate_template_versions" ("template_id") WHERE "status" = 'active';
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "certificate_template_versions_one_draft_uq" ON "certificate_template_versions" ("template_id") WHERE "status" = 'draft';
--> statement-breakpoint
CREATE OR REPLACE FUNCTION "certificate_template_versions_guard"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF OLD."status" <> 'draft' THEN
      RAISE EXCEPTION 'only draft certificate template versions can be deleted' USING ERRCODE = 'check_violation';
    END IF;
    RETURN OLD;
  END IF;
  IF OLD."status" = 'draft' THEN
    IF NEW."status" NOT IN ('draft', 'active') THEN
      RAISE EXCEPTION 'draft certificate template version can only remain draft or become active' USING ERRCODE = 'check_violation';
    END IF;
    IF NEW."template_id" <> OLD."template_id" OR NEW."version_number" <> OLD."version_number"
      OR NEW."created_by_user_id" <> OLD."created_by_user_id" OR NEW."created_at" <> OLD."created_at" THEN
      RAISE EXCEPTION 'template version identity cannot change' USING ERRCODE = 'check_violation';
    END IF;
    RETURN NEW;
  END IF;
  IF OLD."status" = 'active' AND NEW."status" = 'superseded' THEN
    IF NEW."template_id" <> OLD."template_id" OR NEW."version_number" <> OLD."version_number"
      OR NEW."page_size" <> OLD."page_size" OR NEW."orientation" <> OLD."orientation"
      OR NEW."background_file_id" <> OLD."background_file_id" OR NEW."layout" <> OLD."layout"
      OR NEW."change_note" IS DISTINCT FROM OLD."change_note"
      OR NEW."created_by_user_id" <> OLD."created_by_user_id" OR NEW."created_at" <> OLD."created_at"
      OR NEW."activated_by_user_id" IS DISTINCT FROM OLD."activated_by_user_id"
      OR NEW."activated_at" IS DISTINCT FROM OLD."activated_at" THEN
      RAISE EXCEPTION 'an active certificate template version is immutable' USING ERRCODE = 'check_violation';
    END IF;
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'frozen certificate template version cannot change from % to %', OLD."status", NEW."status" USING ERRCODE = 'check_violation';
END $$;
--> statement-breakpoint
DROP TRIGGER IF EXISTS "certificate_template_versions_guard_trg" ON "certificate_template_versions";
--> statement-breakpoint
CREATE TRIGGER "certificate_template_versions_guard_trg" BEFORE UPDATE OR DELETE ON "certificate_template_versions" FOR EACH ROW EXECUTE FUNCTION "certificate_template_versions_guard"();
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "certificate_serial_counters" (
  "department_id" integer NOT NULL REFERENCES "departments"("id"),
  "serial_prefix" text NOT NULL,
  "issue_year" integer NOT NULL,
  "last_number" integer NOT NULL,
  PRIMARY KEY ("department_id", "serial_prefix", "issue_year"),
  CONSTRAINT "certificate_serial_counters_prefix_ck" CHECK ("serial_prefix" ~ '^[A-Z0-9][A-Z0-9-]{1,19}$'),
  CONSTRAINT "certificate_serial_counters_year_ck" CHECK ("issue_year" >= 2000 AND "issue_year" <= 2100),
  CONSTRAINT "certificate_serial_counters_num_ck" CHECK ("last_number" >= 1)
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "issued_certificates" (
  "id" serial PRIMARY KEY NOT NULL,
  "department_id" integer NOT NULL REFERENCES "departments"("id"),
  "template_id" integer NOT NULL REFERENCES "certificate_templates"("id"),
  "template_version_id" integer NOT NULL REFERENCES "certificate_template_versions"("id"),
  "serial_number" text NOT NULL,
  "recipient_name" text NOT NULL,
  "recipient_code" text,
  "student_id" integer REFERENCES "students"("id"),
  "term_id" integer REFERENCES "academic_terms"("id"),
  "issue_date" date NOT NULL,
  "field_values" jsonb NOT NULL,
  "status" text DEFAULT 'issued' NOT NULL,
  "issued_by_user_id" integer NOT NULL REFERENCES "portal_users"("id"),
  "issued_at" timestamp with time zone DEFAULT now() NOT NULL,
  "voided_by_user_id" integer REFERENCES "portal_users"("id"),
  "voided_at" timestamp with time zone,
  "void_reason" text,
  "replaces_certificate_id" integer REFERENCES "issued_certificates"("id"),
  CONSTRAINT "issued_certificates_serial_ck" CHECK ("serial_number" ~ '^[A-Z0-9][A-Z0-9-]{1,19}-[0-9]{4}-[0-9]{4,8}$'),
  CONSTRAINT "issued_certificates_name_ck" CHECK (char_length("recipient_name") >= 1 AND char_length("recipient_name") <= 160 AND "recipient_name" = btrim("recipient_name")),
  CONSTRAINT "issued_certificates_code_ck" CHECK ("recipient_code" IS NULL OR (char_length("recipient_code") >= 1 AND char_length("recipient_code") <= 64 AND "recipient_code" = btrim("recipient_code"))),
  CONSTRAINT "issued_certificates_void_reason_ck" CHECK ("void_reason" IS NULL OR (char_length("void_reason") >= 3 AND char_length("void_reason") <= 300 AND "void_reason" = btrim("void_reason"))),
  CONSTRAINT "issued_certificates_state_ck" CHECK (
    ("status" = 'issued' AND "voided_at" IS NULL AND "voided_by_user_id" IS NULL AND "void_reason" IS NULL)
    OR ("status" = 'voided' AND "voided_at" IS NOT NULL AND "voided_by_user_id" IS NOT NULL AND "void_reason" IS NOT NULL)
  ),
  CONSTRAINT "issued_certificates_replaces_ck" CHECK ("replaces_certificate_id" IS NULL OR "replaces_certificate_id" <> "id")
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "issued_certificates_serial_uq" ON "issued_certificates" ("serial_number");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "issued_certificates_dept_issued_idx" ON "issued_certificates" ("department_id", "issued_at");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "issued_certificates_template_idx" ON "issued_certificates" ("template_id", "status");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "issued_certificates_student_idx" ON "issued_certificates" ("student_id");
--> statement-breakpoint
CREATE OR REPLACE FUNCTION "issued_certificates_guard"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'issued certificates are never deleted; void instead' USING ERRCODE = 'check_violation';
  END IF;
  IF NOT (OLD."status" = 'issued' AND NEW."status" = 'voided') THEN
    RAISE EXCEPTION 'an issued certificate can only move from issued to voided' USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."department_id" <> OLD."department_id" OR NEW."template_id" <> OLD."template_id"
    OR NEW."template_version_id" <> OLD."template_version_id" OR NEW."serial_number" <> OLD."serial_number"
    OR NEW."recipient_name" <> OLD."recipient_name" OR NEW."recipient_code" IS DISTINCT FROM OLD."recipient_code"
    OR NEW."student_id" IS DISTINCT FROM OLD."student_id" OR NEW."term_id" IS DISTINCT FROM OLD."term_id"
    OR NEW."issue_date" <> OLD."issue_date" OR NEW."field_values" <> OLD."field_values"
    OR NEW."issued_by_user_id" <> OLD."issued_by_user_id" OR NEW."issued_at" <> OLD."issued_at"
    OR NEW."replaces_certificate_id" IS DISTINCT FROM OLD."replaces_certificate_id" THEN
    RAISE EXCEPTION 'issued certificate content cannot be edited; void and reissue instead' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint
DROP TRIGGER IF EXISTS "issued_certificates_guard_trg" ON "issued_certificates";
--> statement-breakpoint
CREATE TRIGGER "issued_certificates_guard_trg" BEFORE UPDATE OR DELETE ON "issued_certificates" FOR EACH ROW EXECUTE FUNCTION "issued_certificates_guard"();
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "certificate_reprints" (
  "id" serial PRIMARY KEY NOT NULL,
  "certificate_id" integer NOT NULL REFERENCES "issued_certificates"("id"),
  "reprinted_by_user_id" integer NOT NULL REFERENCES "portal_users"("id"),
  "reprinted_at" timestamp with time zone DEFAULT now() NOT NULL,
  "note" text,
  CONSTRAINT "certificate_reprints_note_ck" CHECK ("note" IS NULL OR (char_length("note") >= 1 AND char_length("note") <= 300 AND "note" = btrim("note")))
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "certificate_reprints_cert_idx" ON "certificate_reprints" ("certificate_id", "reprinted_at");
--> statement-breakpoint
CREATE OR REPLACE FUNCTION "certificate_reprints_guard"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'certificate reprint records are append-only' USING ERRCODE = 'check_violation';
END $$;
--> statement-breakpoint
DROP TRIGGER IF EXISTS "certificate_reprints_guard_trg" ON "certificate_reprints";
--> statement-breakpoint
CREATE TRIGGER "certificate_reprints_guard_trg" BEFORE UPDATE OR DELETE ON "certificate_reprints" FOR EACH ROW EXECUTE FUNCTION "certificate_reprints_guard"();
