-- CERT-01B: immutable bulk certificate runs and nullable immutable bulk_run_id link on issued_certificates (D-5).
-- Additive; writes no rows and changes no existing CERT-01A row or value.
-- Checks avoid BETWEEN so restored definitions deparse identically (dump/restore fingerprint parity).
CREATE TABLE IF NOT EXISTS "certificate_bulk_runs" (
  "id" serial PRIMARY KEY NOT NULL,
  "department_id" integer NOT NULL REFERENCES "departments"("id"),
  "template_id" integer NOT NULL REFERENCES "certificate_templates"("id"),
  "template_version_id" integer NOT NULL REFERENCES "certificate_template_versions"("id"),
  "title" text NOT NULL,
  "source_kind" text NOT NULL,
  "source_label" text NOT NULL,
  "source_batch_id" integer REFERENCES "batches"("id"),
  "source_teaching_group_id" integer REFERENCES "teaching_groups"("id"),
  "term_id" integer REFERENCES "academic_terms"("id"),
  "issue_date" date NOT NULL,
  "issued_count" integer NOT NULL,
  "first_serial" text NOT NULL,
  "last_serial" text NOT NULL,
  "review_digest" text NOT NULL,
  "created_by_user_id" integer NOT NULL REFERENCES "portal_users"("id"),
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "certificate_bulk_runs_title_ck" CHECK (char_length("title") >= 2 AND char_length("title") <= 160 AND "title" = btrim("title")),
  CONSTRAINT "certificate_bulk_runs_source_kind_ck" CHECK ("source_kind" IN ('batch', 'course', 'csv', 'xlsx')),
  CONSTRAINT "certificate_bulk_runs_source_label_ck" CHECK (char_length("source_label") >= 1 AND char_length("source_label") <= 180 AND "source_label" = btrim("source_label")),
  CONSTRAINT "certificate_bulk_runs_source_refs_ck" CHECK (
    ("source_kind" = 'batch' AND "source_batch_id" IS NOT NULL AND "source_teaching_group_id" IS NULL)
    OR ("source_kind" = 'course' AND "source_teaching_group_id" IS NOT NULL AND "term_id" IS NOT NULL AND "source_batch_id" IS NULL)
    OR ("source_kind" IN ('csv', 'xlsx') AND "source_batch_id" IS NULL AND "source_teaching_group_id" IS NULL)
  ),
  CONSTRAINT "certificate_bulk_runs_count_ck" CHECK ("issued_count" >= 1 AND "issued_count" <= 200),
  CONSTRAINT "certificate_bulk_runs_first_serial_ck" CHECK ("first_serial" ~ '^[A-Z0-9][A-Z0-9-]{1,19}-[0-9]{4}-[0-9]{4,8}$'),
  CONSTRAINT "certificate_bulk_runs_last_serial_ck" CHECK ("last_serial" ~ '^[A-Z0-9][A-Z0-9-]{1,19}-[0-9]{4}-[0-9]{4,8}$'),
  CONSTRAINT "certificate_bulk_runs_review_digest_ck" CHECK ("review_digest" ~ '^[0-9a-f]{64}$')
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "certificate_bulk_runs_review_digest_uq" ON "certificate_bulk_runs" ("review_digest");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "certificate_bulk_runs_dept_created_idx" ON "certificate_bulk_runs" ("department_id", "created_at");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "certificate_bulk_runs_template_idx" ON "certificate_bulk_runs" ("template_id");
--> statement-breakpoint
CREATE OR REPLACE FUNCTION "certificate_bulk_runs_guard"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'certificate bulk run records are immutable' USING ERRCODE = 'check_violation';
END $$;
--> statement-breakpoint
DROP TRIGGER IF EXISTS "certificate_bulk_runs_guard_trg" ON "certificate_bulk_runs";
--> statement-breakpoint
CREATE TRIGGER "certificate_bulk_runs_guard_trg" BEFORE UPDATE OR DELETE ON "certificate_bulk_runs" FOR EACH ROW EXECUTE FUNCTION "certificate_bulk_runs_guard"();
--> statement-breakpoint
ALTER TABLE "issued_certificates" ADD COLUMN IF NOT EXISTS "bulk_run_id" integer REFERENCES "certificate_bulk_runs"("id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "issued_certificates_bulk_run_idx" ON "issued_certificates" ("bulk_run_id");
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
    OR NEW."replaces_certificate_id" IS DISTINCT FROM OLD."replaces_certificate_id"
    OR NEW."bulk_run_id" IS DISTINCT FROM OLD."bulk_run_id" THEN
    RAISE EXCEPTION 'issued certificate content cannot be edited; void and reissue instead' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
