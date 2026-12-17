-- AUTH-01A (D-4): per-contact public-routine opt-outs and request-level D-02 inclusion flag.
-- Strictly additive and idempotent for populated databases and reapply checks.
ALTER TABLE "teachers" ADD COLUMN IF NOT EXISTS "publish_phone" boolean NOT NULL DEFAULT true;
--> statement-breakpoint
ALTER TABLE "teachers" ADD COLUMN IF NOT EXISTS "publish_email" boolean NOT NULL DEFAULT true;
--> statement-breakpoint
ALTER TABLE "class_representatives" ADD COLUMN IF NOT EXISTS "publish_phone" boolean NOT NULL DEFAULT true;
--> statement-breakpoint
ALTER TABLE "department_contacts" ADD COLUMN IF NOT EXISTS "publish_phone" boolean NOT NULL DEFAULT true;
--> statement-breakpoint
ALTER TABLE "routine_publication_requests" ADD COLUMN IF NOT EXISTS "include_public_contacts" boolean NOT NULL DEFAULT true;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION "routine_publication_requests_guard"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN RAISE EXCEPTION 'routine_publication_requests rows are append-only' USING ERRCODE = 'check_violation'; END IF;
  IF NOT ((OLD."status" = 'submitted' AND NEW."status" IN ('approved', 'rejected', 'withdrawn', 'closed'))
    OR (OLD."status" = 'approved' AND NEW."status" IN ('published', 'withdrawn', 'closed'))) THEN
    RAISE EXCEPTION 'routine publication request cannot move from % to %', OLD."status", NEW."status" USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."term_id" <> OLD."term_id" OR NEW."content_fingerprint" <> OLD."content_fingerprint" OR NEW."change_summary" <> OLD."change_summary"
    OR NEW."digest" <> OLD."digest" OR NEW."include_public_contacts" <> OLD."include_public_contacts"
    OR NEW."submitted_by_user_id" <> OLD."submitted_by_user_id" OR NEW."submitted_at" <> OLD."submitted_at"
    OR (OLD."status" = 'approved' AND (NEW."decided_by_user_id" IS DISTINCT FROM OLD."decided_by_user_id" OR NEW."decided_at" IS DISTINCT FROM OLD."decided_at" OR NEW."decision_note" IS DISTINCT FROM OLD."decision_note")) THEN
    RAISE EXCEPTION 'a submitted routine publication request can only change state' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
