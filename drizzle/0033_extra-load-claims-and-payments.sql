-- GOV-01B: extra-load claim review lifecycle and payment batches (D-1–D-6).
-- Purely additive: creates extra_load_payment_batches, extra_load_claims and extra_load_claim_items
-- plus immutability, separation-of-duties and active-claim protection triggers.
-- Adds no columns to extra_load_classes or extra_load_manual_summaries and alters no existing row.
-- CHECK constraints avoid BETWEEN so restored definitions deparse identically (dump/restore parity).

CREATE TABLE IF NOT EXISTS "extra_load_payment_batches" (
  "id" serial PRIMARY KEY NOT NULL,
  "term_id" integer NOT NULL REFERENCES "academic_terms"("id"),
  "batch_number" integer NOT NULL,
  "title" text NOT NULL,
  "status" text DEFAULT 'prepared' NOT NULL,
  "claim_count" integer DEFAULT 0 NOT NULL,
  "total_classes" integer DEFAULT 0 NOT NULL,
  "total_amount" numeric(12, 2) DEFAULT '0.00' NOT NULL,
  "created_by_user_id" integer NOT NULL REFERENCES "portal_users"("id"),
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "paid_date" date,
  "payment_method" text,
  "payment_reference" text,
  "payment_note" text,
  "paid_by_user_id" integer REFERENCES "portal_users"("id"),
  "paid_at" timestamp with time zone,
  "cancelled_by_user_id" integer REFERENCES "portal_users"("id"),
  "cancelled_at" timestamp with time zone,
  "cancel_reason" text,
  "revision" integer DEFAULT 1 NOT NULL,
  CONSTRAINT "extra_load_payment_batches_number_ck" CHECK ("batch_number" >= 1),
  CONSTRAINT "extra_load_payment_batches_title_ck" CHECK (char_length("title") >= 2 AND char_length("title") <= 160 AND "title" = btrim("title")),
  CONSTRAINT "extra_load_payment_batches_status_ck" CHECK ("status" IN ('prepared', 'paid', 'cancelled')),
  CONSTRAINT "extra_load_payment_batches_totals_ck" CHECK ("claim_count" >= 0 AND "total_classes" >= 0 AND "total_amount" >= 0),
  CONSTRAINT "extra_load_payment_batches_method_ck" CHECK ("payment_method" IS NULL OR "payment_method" IN ('bank_transfer', 'cheque', 'cash', 'other')),
  CONSTRAINT "extra_load_payment_batches_ref_ck" CHECK ("payment_reference" IS NULL OR (char_length("payment_reference") >= 1 AND char_length("payment_reference") <= 120 AND "payment_reference" = btrim("payment_reference"))),
  CONSTRAINT "extra_load_payment_batches_note_ck" CHECK ("payment_note" IS NULL OR (char_length("payment_note") >= 1 AND char_length("payment_note") <= 500 AND "payment_note" = btrim("payment_note"))),
  CONSTRAINT "extra_load_payment_batches_cancel_ck" CHECK ("cancel_reason" IS NULL OR (char_length("cancel_reason") >= 1 AND char_length("cancel_reason") <= 500 AND "cancel_reason" = btrim("cancel_reason"))),
  CONSTRAINT "extra_load_payment_batches_revision_ck" CHECK ("revision" >= 1),
  CONSTRAINT "extra_load_payment_batches_state_ck" CHECK (
    ("status" = 'prepared'
      AND "paid_date" IS NULL AND "payment_method" IS NULL AND "payment_reference" IS NULL AND "payment_note" IS NULL
      AND "paid_by_user_id" IS NULL AND "paid_at" IS NULL
      AND "cancelled_by_user_id" IS NULL AND "cancelled_at" IS NULL AND "cancel_reason" IS NULL)
    OR ("status" = 'paid'
      AND "claim_count" >= 1 AND "paid_date" IS NOT NULL AND "payment_method" IS NOT NULL AND "payment_reference" IS NOT NULL
      AND "paid_by_user_id" IS NOT NULL AND "paid_at" IS NOT NULL
      AND "cancelled_by_user_id" IS NULL AND "cancelled_at" IS NULL AND "cancel_reason" IS NULL)
    OR ("status" = 'cancelled'
      AND "claim_count" = 0 AND "total_classes" = 0 AND "total_amount" = 0
      AND "paid_date" IS NULL AND "payment_method" IS NULL AND "payment_reference" IS NULL AND "payment_note" IS NULL
      AND "paid_by_user_id" IS NULL AND "paid_at" IS NULL
      AND "cancelled_by_user_id" IS NOT NULL AND "cancelled_at" IS NOT NULL AND "cancel_reason" IS NOT NULL)
  )
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "extra_load_payment_batches_term_number_uq" ON "extra_load_payment_batches" ("term_id", "batch_number");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "extra_load_payment_batches_term_status_idx" ON "extra_load_payment_batches" ("term_id", "status");
--> statement-breakpoint
CREATE OR REPLACE FUNCTION "extra_load_payment_batches_guard"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'extra-load payment batches are never deleted' USING ERRCODE = 'check_violation';
  END IF;
  IF OLD."status" IN ('paid', 'cancelled') THEN
    RAISE EXCEPTION 'paid or cancelled payment batches are immutable' USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."term_id" <> OLD."term_id" OR NEW."batch_number" <> OLD."batch_number"
    OR NEW."created_by_user_id" <> OLD."created_by_user_id" OR NEW."created_at" <> OLD."created_at" THEN
    RAISE EXCEPTION 'payment batch identity fields cannot be modified' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint
DROP TRIGGER IF EXISTS "extra_load_payment_batches_guard_trg" ON "extra_load_payment_batches";
--> statement-breakpoint
CREATE TRIGGER "extra_load_payment_batches_guard_trg" BEFORE UPDATE OR DELETE ON "extra_load_payment_batches" FOR EACH ROW EXECUTE FUNCTION "extra_load_payment_batches_guard"();
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "extra_load_claims" (
  "id" serial PRIMARY KEY NOT NULL,
  "term_id" integer NOT NULL REFERENCES "academic_terms"("id"),
  "claim_number" integer NOT NULL,
  "source_kind" text NOT NULL,
  "teacher_id" integer REFERENCES "teachers"("id"),
  "manual_summary_id" integer REFERENCES "extra_load_manual_summaries"("id") ON DELETE SET NULL,
  "is_active" boolean DEFAULT true NOT NULL,
  "teacher_name_snapshot" text NOT NULL,
  "teacher_code_snapshot" text,
  "teacher_designation_snapshot" text,
  "period_from" date,
  "period_to" date,
  "class_count" integer NOT NULL,
  "total_amount" numeric(12, 2) NOT NULL,
  "policy_version_summary" text NOT NULL,
  "workload_units_snapshot" numeric(6, 2),
  "has_unverified_external" boolean DEFAULT false NOT NULL,
  "content_fingerprint" text NOT NULL,
  "status" text DEFAULT 'submitted' NOT NULL,
  "submitted_by_user_id" integer NOT NULL REFERENCES "portal_users"("id"),
  "submitted_at" timestamp with time zone DEFAULT now() NOT NULL,
  "submission_note" text,
  "reviewed_by_user_id" integer REFERENCES "portal_users"("id"),
  "reviewed_at" timestamp with time zone,
  "review_note" text,
  "approved_at" timestamp with time zone,
  "approved_fingerprint" text,
  "closed_by_user_id" integer REFERENCES "portal_users"("id"),
  "closed_at" timestamp with time zone,
  "close_note" text,
  "payment_batch_id" integer REFERENCES "extra_load_payment_batches"("id"),
  "paid_at" timestamp with time zone,
  "revision" integer DEFAULT 1 NOT NULL,
  CONSTRAINT "extra_load_claims_number_ck" CHECK ("claim_number" >= 1),
  CONSTRAINT "extra_load_claims_source_kind_ck" CHECK ("source_kind" IN ('recorded', 'manual')),
  CONSTRAINT "extra_load_claims_source_refs_ck" CHECK (
    ("source_kind" = 'recorded' AND "teacher_id" IS NOT NULL AND "manual_summary_id" IS NULL
      AND "period_from" IS NOT NULL AND "period_to" IS NOT NULL AND "period_from" <= "period_to"
      AND "workload_units_snapshot" IS NOT NULL)
    OR ("source_kind" = 'manual' AND "teacher_id" IS NULL
      AND ("manual_summary_id" IS NOT NULL OR "is_active" = false)
      AND "workload_units_snapshot" IS NULL)
  ),
  CONSTRAINT "extra_load_claims_name_ck" CHECK (char_length("teacher_name_snapshot") >= 1 AND char_length("teacher_name_snapshot") <= 200 AND "teacher_name_snapshot" = btrim("teacher_name_snapshot")),
  CONSTRAINT "extra_load_claims_counts_ck" CHECK ("class_count" >= 1 AND "total_amount" >= 0),
  CONSTRAINT "extra_load_claims_policy_summary_ck" CHECK (char_length("policy_version_summary") >= 1 AND char_length("policy_version_summary") <= 400 AND "policy_version_summary" = btrim("policy_version_summary")),
  CONSTRAINT "extra_load_claims_fp_ck" CHECK ("content_fingerprint" ~ '^[0-9a-f]{64}$'),
  CONSTRAINT "extra_load_claims_approved_fp_ck" CHECK ("approved_fingerprint" IS NULL OR "approved_fingerprint" ~ '^[0-9a-f]{64}$'),
  CONSTRAINT "extra_load_claims_status_ck" CHECK ("status" IN ('submitted', 'approved', 'rejected', 'withdrawn', 'revoked', 'closed', 'in_payment', 'paid')),
  CONSTRAINT "extra_load_claims_active_ck" CHECK (
    ("is_active" = true AND "status" IN ('submitted', 'approved', 'in_payment', 'paid'))
    OR ("is_active" = false AND "status" IN ('rejected', 'withdrawn', 'revoked', 'closed'))
  ),
  CONSTRAINT "extra_load_claims_sep_duties_ck" CHECK ("reviewed_by_user_id" IS NULL OR "reviewed_by_user_id" <> "submitted_by_user_id"),
  CONSTRAINT "extra_load_claims_sub_note_ck" CHECK ("submission_note" IS NULL OR (char_length("submission_note") >= 1 AND char_length("submission_note") <= 500 AND "submission_note" = btrim("submission_note"))),
  CONSTRAINT "extra_load_claims_rev_note_ck" CHECK ("review_note" IS NULL OR (char_length("review_note") >= 1 AND char_length("review_note") <= 500 AND "review_note" = btrim("review_note"))),
  CONSTRAINT "extra_load_claims_close_note_ck" CHECK ("close_note" IS NULL OR (char_length("close_note") >= 1 AND char_length("close_note") <= 500 AND "close_note" = btrim("close_note"))),
  CONSTRAINT "extra_load_claims_revision_ck" CHECK ("revision" >= 1),
  CONSTRAINT "extra_load_claims_state_ck" CHECK (
    ("status" = 'submitted'
      AND "reviewed_by_user_id" IS NULL AND "reviewed_at" IS NULL AND "review_note" IS NULL
      AND "approved_at" IS NULL AND "approved_fingerprint" IS NULL
      AND "closed_by_user_id" IS NULL AND "closed_at" IS NULL AND "close_note" IS NULL
      AND "payment_batch_id" IS NULL AND "paid_at" IS NULL)
    OR ("status" = 'approved'
      AND "reviewed_by_user_id" IS NOT NULL AND "reviewed_at" IS NOT NULL
      AND "approved_at" IS NOT NULL AND "approved_fingerprint" IS NOT NULL
      AND "closed_by_user_id" IS NULL AND "closed_at" IS NULL AND "close_note" IS NULL
      AND "payment_batch_id" IS NULL AND "paid_at" IS NULL)
    OR ("status" = 'in_payment'
      AND "reviewed_by_user_id" IS NOT NULL AND "reviewed_at" IS NOT NULL
      AND "approved_at" IS NOT NULL AND "approved_fingerprint" IS NOT NULL
      AND "closed_by_user_id" IS NULL AND "closed_at" IS NULL AND "close_note" IS NULL
      AND "payment_batch_id" IS NOT NULL AND "paid_at" IS NULL)
    OR ("status" = 'paid'
      AND "reviewed_by_user_id" IS NOT NULL AND "reviewed_at" IS NOT NULL
      AND "approved_at" IS NOT NULL AND "approved_fingerprint" IS NOT NULL
      AND "closed_by_user_id" IS NULL AND "closed_at" IS NULL AND "close_note" IS NULL
      AND "payment_batch_id" IS NOT NULL AND "paid_at" IS NOT NULL)
    OR ("status" = 'rejected'
      AND "reviewed_by_user_id" IS NOT NULL AND "reviewed_at" IS NOT NULL AND "review_note" IS NOT NULL
      AND "approved_at" IS NULL AND "approved_fingerprint" IS NULL
      AND "closed_by_user_id" IS NULL AND "closed_at" IS NULL AND "close_note" IS NULL
      AND "payment_batch_id" IS NULL AND "paid_at" IS NULL)
    OR ("status" = 'withdrawn'
      AND "reviewed_by_user_id" IS NULL AND "reviewed_at" IS NULL AND "review_note" IS NULL
      AND "approved_at" IS NULL AND "approved_fingerprint" IS NULL
      AND "closed_by_user_id" IS NOT NULL AND "closed_at" IS NOT NULL
      AND "payment_batch_id" IS NULL AND "paid_at" IS NULL)
    OR ("status" = 'revoked'
      AND "reviewed_by_user_id" IS NOT NULL AND "reviewed_at" IS NOT NULL
      AND "approved_at" IS NOT NULL AND "approved_fingerprint" IS NOT NULL
      AND "closed_by_user_id" IS NOT NULL AND "closed_at" IS NOT NULL AND "close_note" IS NOT NULL
      AND "payment_batch_id" IS NULL AND "paid_at" IS NULL)
    OR ("status" = 'closed'
      AND "reviewed_by_user_id" IS NULL AND "reviewed_at" IS NULL AND "review_note" IS NULL
      AND "approved_at" IS NULL AND "approved_fingerprint" IS NULL
      AND "closed_at" IS NOT NULL AND "close_note" IS NOT NULL
      AND "payment_batch_id" IS NULL AND "paid_at" IS NULL)
  )
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "extra_load_claims_term_number_uq" ON "extra_load_claims" ("term_id", "claim_number");
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "extra_load_claims_active_manual_uq" ON "extra_load_claims" ("manual_summary_id") WHERE "is_active" = true AND "manual_summary_id" IS NOT NULL;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "extra_load_claims_term_status_idx" ON "extra_load_claims" ("term_id", "status");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "extra_load_claims_teacher_idx" ON "extra_load_claims" ("teacher_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "extra_load_claims_batch_idx" ON "extra_load_claims" ("payment_batch_id");
--> statement-breakpoint
CREATE OR REPLACE FUNCTION "extra_load_claims_guard"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'extra-load claims are never deleted' USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."reviewed_by_user_id" IS NOT NULL AND NEW."teacher_id" IS NOT NULL THEN
    IF EXISTS (SELECT 1 FROM "portal_users" WHERE "id" = NEW."reviewed_by_user_id" AND "teacher_id" = NEW."teacher_id") THEN
      RAISE EXCEPTION 'a teacher cannot review or approve their own extra-load claim' USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  IF NEW."status" = 'revoked' AND NEW."closed_by_user_id" IS NOT NULL AND NEW."teacher_id" IS NOT NULL THEN
    IF EXISTS (SELECT 1 FROM "portal_users" WHERE "id" = NEW."closed_by_user_id" AND "teacher_id" = NEW."teacher_id") THEN
      RAISE EXCEPTION 'a teacher cannot revoke their own extra-load claim' USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  IF TG_OP = 'INSERT' THEN
    RETURN NEW;
  END IF;
  -- Allow ON DELETE SET NULL on manual_summary_id strictly when the claim is already inactive and nothing else changes.
  IF OLD."is_active" = false AND OLD."manual_summary_id" IS NOT NULL AND NEW."manual_summary_id" IS NULL
    AND NEW."status" = OLD."status" AND NEW."is_active" = OLD."is_active" AND NEW."revision" = OLD."revision"
    AND NEW."term_id" = OLD."term_id" AND NEW."claim_number" = OLD."claim_number" AND NEW."source_kind" = OLD."source_kind"
    AND NEW."teacher_id" IS NOT DISTINCT FROM OLD."teacher_id" AND NEW."teacher_name_snapshot" = OLD."teacher_name_snapshot"
    AND NEW."class_count" = OLD."class_count" AND NEW."total_amount" = OLD."total_amount"
    AND NEW."content_fingerprint" = OLD."content_fingerprint"
    AND NEW."reviewed_by_user_id" IS NOT DISTINCT FROM OLD."reviewed_by_user_id"
    AND NEW."closed_by_user_id" IS NOT DISTINCT FROM OLD."closed_by_user_id"
    AND NEW."payment_batch_id" IS NOT DISTINCT FROM OLD."payment_batch_id"
    AND NEW."paid_at" IS NOT DISTINCT FROM OLD."paid_at" THEN
    RETURN NEW;
  END IF;
  IF OLD."status" IN ('paid', 'rejected', 'withdrawn', 'revoked', 'closed') THEN
    RAISE EXCEPTION 'final extra-load claim states are immutable' USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."term_id" <> OLD."term_id" OR NEW."claim_number" <> OLD."claim_number" OR NEW."source_kind" <> OLD."source_kind"
    OR NEW."teacher_id" IS DISTINCT FROM OLD."teacher_id" OR NEW."manual_summary_id" IS DISTINCT FROM OLD."manual_summary_id"
    OR NEW."teacher_name_snapshot" <> OLD."teacher_name_snapshot" OR NEW."teacher_code_snapshot" IS DISTINCT FROM OLD."teacher_code_snapshot"
    OR NEW."teacher_designation_snapshot" IS DISTINCT FROM OLD."teacher_designation_snapshot"
    OR NEW."period_from" IS DISTINCT FROM OLD."period_from" OR NEW."period_to" IS DISTINCT FROM OLD."period_to"
    OR NEW."class_count" <> OLD."class_count" OR NEW."total_amount" <> OLD."total_amount"
    OR NEW."policy_version_summary" <> OLD."policy_version_summary"
    OR NEW."workload_units_snapshot" IS DISTINCT FROM OLD."workload_units_snapshot"
    OR NEW."has_unverified_external" <> OLD."has_unverified_external"
    OR NEW."content_fingerprint" <> OLD."content_fingerprint"
    OR NEW."submitted_by_user_id" <> OLD."submitted_by_user_id" OR NEW."submitted_at" <> OLD."submitted_at"
    OR NEW."submission_note" IS DISTINCT FROM OLD."submission_note" THEN
    RAISE EXCEPTION 'extra-load claim snapshot fields are immutable' USING ERRCODE = 'check_violation';
  END IF;
  IF OLD."status" IN ('approved', 'in_payment') THEN
    IF NEW."reviewed_by_user_id" IS DISTINCT FROM OLD."reviewed_by_user_id"
      OR NEW."reviewed_at" IS DISTINCT FROM OLD."reviewed_at"
      OR NEW."review_note" IS DISTINCT FROM OLD."review_note"
      OR NEW."approved_at" IS DISTINCT FROM OLD."approved_at"
      OR NEW."approved_fingerprint" IS DISTINCT FROM OLD."approved_fingerprint" THEN
      RAISE EXCEPTION 'extra-load claim approval metadata is immutable' USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  IF NOT (
    (OLD."status" = 'submitted' AND NEW."status" IN ('approved', 'rejected', 'withdrawn', 'closed'))
    OR (OLD."status" = 'approved' AND NEW."status" IN ('in_payment', 'revoked'))
    OR (OLD."status" = 'in_payment' AND NEW."status" IN ('approved', 'paid'))
  ) THEN
    RAISE EXCEPTION 'invalid extra-load claim status transition from % to %', OLD."status", NEW."status" USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint
DROP TRIGGER IF EXISTS "extra_load_claims_guard_trg" ON "extra_load_claims";
--> statement-breakpoint
CREATE TRIGGER "extra_load_claims_guard_trg" BEFORE INSERT OR UPDATE OR DELETE ON "extra_load_claims" FOR EACH ROW EXECUTE FUNCTION "extra_load_claims_guard"();
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "extra_load_claim_items" (
  "id" serial PRIMARY KEY NOT NULL,
  "claim_id" integer NOT NULL REFERENCES "extra_load_claims"("id"),
  "extra_load_class_id" integer REFERENCES "extra_load_classes"("id") ON DELETE SET NULL,
  "is_active" boolean DEFAULT true NOT NULL,
  "class_date" date NOT NULL,
  "start_minutes" integer NOT NULL,
  "end_minutes" integer NOT NULL,
  "course_code_snapshot" text NOT NULL,
  "course_title_snapshot" text NOT NULL,
  "batch_label_snapshot" text NOT NULL,
  "class_change_id" integer,
  "change_kind" text,
  "notes" text,
  "rate" numeric(10, 2) NOT NULL,
  "policy_version" integer NOT NULL,
  CONSTRAINT "extra_load_claim_items_time_ck" CHECK ("start_minutes" >= 0 AND "start_minutes" < 1440 AND "end_minutes" > "start_minutes" AND "end_minutes" <= 1440),
  CONSTRAINT "extra_load_claim_items_change_kind_ck" CHECK ("change_kind" IS NULL OR "change_kind" IN ('Make-up', 'Substitute')),
  CONSTRAINT "extra_load_claim_items_rate_ck" CHECK ("rate" >= 0 AND "policy_version" >= 1)
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "extra_load_claim_items_claim_class_uq" ON "extra_load_claim_items" ("claim_id", "extra_load_class_id") WHERE "extra_load_class_id" IS NOT NULL;
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "extra_load_claim_items_active_class_uq" ON "extra_load_claim_items" ("extra_load_class_id") WHERE "is_active" = true AND "extra_load_class_id" IS NOT NULL;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "extra_load_claim_items_claim_idx" ON "extra_load_claim_items" ("claim_id");
--> statement-breakpoint
CREATE OR REPLACE FUNCTION "extra_load_claim_items_guard"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'extra-load claim items are never deleted' USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."claim_id" <> OLD."claim_id" OR NEW."class_date" <> OLD."class_date"
    OR NEW."start_minutes" <> OLD."start_minutes" OR NEW."end_minutes" <> OLD."end_minutes"
    OR NEW."course_code_snapshot" <> OLD."course_code_snapshot" OR NEW."course_title_snapshot" <> OLD."course_title_snapshot"
    OR NEW."batch_label_snapshot" <> OLD."batch_label_snapshot"
    OR NEW."class_change_id" IS DISTINCT FROM OLD."class_change_id"
    OR NEW."change_kind" IS DISTINCT FROM OLD."change_kind"
    OR NEW."notes" IS DISTINCT FROM OLD."notes"
    OR NEW."rate" <> OLD."rate" OR NEW."policy_version" <> OLD."policy_version" THEN
    RAISE EXCEPTION 'extra-load claim item snapshots are immutable' USING ERRCODE = 'check_violation';
  END IF;
  IF OLD."is_active" = true AND NEW."is_active" = false AND NEW."extra_load_class_id" IS NOT DISTINCT FROM OLD."extra_load_class_id" THEN
    RETURN NEW;
  END IF;
  IF OLD."is_active" = false AND NEW."is_active" = false AND OLD."extra_load_class_id" IS NOT NULL AND NEW."extra_load_class_id" IS NULL THEN
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'extra-load claim items cannot be reactivated or altered' USING ERRCODE = 'check_violation';
END $$;
--> statement-breakpoint
DROP TRIGGER IF EXISTS "extra_load_claim_items_guard_trg" ON "extra_load_claim_items";
--> statement-breakpoint
CREATE TRIGGER "extra_load_claim_items_guard_trg" BEFORE UPDATE OR DELETE ON "extra_load_claim_items" FOR EACH ROW EXECUTE FUNCTION "extra_load_claim_items_guard"();
--> statement-breakpoint
CREATE OR REPLACE FUNCTION "extra_load_classes_claim_guard"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM "extra_load_claim_items" WHERE "extra_load_class_id" = OLD."id" AND "is_active" = true) THEN
    RAISE EXCEPTION 'cannot modify or delete an extra-load class that belongs to an active claim' USING ERRCODE = 'check_violation';
  END IF;
  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint
DROP TRIGGER IF EXISTS "extra_load_classes_claim_guard_trg" ON "extra_load_classes";
--> statement-breakpoint
CREATE TRIGGER "extra_load_classes_claim_guard_trg" BEFORE UPDATE OR DELETE ON "extra_load_classes" FOR EACH ROW EXECUTE FUNCTION "extra_load_classes_claim_guard"();
--> statement-breakpoint
CREATE OR REPLACE FUNCTION "extra_load_manual_summaries_claim_guard"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM "extra_load_claims" WHERE "manual_summary_id" = OLD."id" AND "is_active" = true) THEN
    RAISE EXCEPTION 'cannot modify or delete a manual top-sheet entry that belongs to an active claim' USING ERRCODE = 'check_violation';
  END IF;
  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint
DROP TRIGGER IF EXISTS "extra_load_manual_summaries_claim_guard_trg" ON "extra_load_manual_summaries";
--> statement-breakpoint
CREATE TRIGGER "extra_load_manual_summaries_claim_guard_trg" BEFORE UPDATE OR DELETE ON "extra_load_manual_summaries" FOR EACH ROW EXECUTE FUNCTION "extra_load_manual_summaries_claim_guard"();
