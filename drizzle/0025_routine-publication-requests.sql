-- GOV-01A: reviewed routine publication requests. Additive; writes no rows and changes no existing table.
-- A request is submitted by one person and decided by another; only an approved request can be published.
-- Checks avoid BETWEEN so restored definitions deparse identically (dump/restore fingerprint parity).
CREATE TABLE IF NOT EXISTS "routine_publication_requests" (
  "id" serial PRIMARY KEY NOT NULL,
  "term_id" integer NOT NULL REFERENCES "academic_terms"("id"),
  "status" text DEFAULT 'submitted' NOT NULL,
  "content_fingerprint" text NOT NULL,
  "change_summary" text NOT NULL,
  "digest" jsonb NOT NULL,
  "submitted_by_user_id" integer NOT NULL REFERENCES "portal_users"("id"),
  "submitted_at" timestamp with time zone DEFAULT now() NOT NULL,
  "decided_by_user_id" integer REFERENCES "portal_users"("id"),
  "decided_at" timestamp with time zone,
  "decision_note" text,
  "published_version_id" integer REFERENCES "schedule_versions"("id"),
  "published_by_user_id" integer REFERENCES "portal_users"("id"),
  "published_at" timestamp with time zone,
  "closed_by_user_id" integer REFERENCES "portal_users"("id"),
  "closed_at" timestamp with time zone,
  "close_note" text,
  CONSTRAINT "routine_publication_requests_status_ck" CHECK ("status" IN ('submitted', 'approved', 'published', 'rejected', 'withdrawn', 'closed')),
  CONSTRAINT "routine_publication_requests_fingerprint_ck" CHECK ("content_fingerprint" ~ '^[0-9a-f]{64}$'),
  CONSTRAINT "routine_publication_requests_summary_ck" CHECK (char_length("change_summary") >= 3 AND char_length("change_summary") <= 500 AND "change_summary" = btrim("change_summary")),
  CONSTRAINT "routine_publication_requests_note_ck" CHECK ("decision_note" IS NULL OR (char_length("decision_note") >= 1 AND char_length("decision_note") <= 500 AND "decision_note" = btrim("decision_note"))),
  CONSTRAINT "routine_publication_requests_close_note_ck" CHECK ("close_note" IS NULL OR (char_length("close_note") >= 1 AND char_length("close_note") <= 500 AND "close_note" = btrim("close_note"))),
  CONSTRAINT "routine_publication_requests_separation_ck" CHECK ("decided_by_user_id" IS NULL OR "decided_by_user_id" <> "submitted_by_user_id"),
  CONSTRAINT "routine_publication_requests_state_ck" CHECK (
    ("status" = 'submitted' AND "decided_at" IS NULL AND "decided_by_user_id" IS NULL AND "decision_note" IS NULL AND "published_version_id" IS NULL AND "published_by_user_id" IS NULL AND "published_at" IS NULL AND "closed_at" IS NULL AND "closed_by_user_id" IS NULL AND "close_note" IS NULL)
    OR ("status" = 'approved' AND "decided_at" IS NOT NULL AND "decided_by_user_id" IS NOT NULL AND "published_version_id" IS NULL AND "published_by_user_id" IS NULL AND "published_at" IS NULL AND "closed_at" IS NULL AND "closed_by_user_id" IS NULL AND "close_note" IS NULL)
    OR ("status" = 'rejected' AND "decided_at" IS NOT NULL AND "decided_by_user_id" IS NOT NULL AND "decision_note" IS NOT NULL AND "published_version_id" IS NULL AND "published_by_user_id" IS NULL AND "published_at" IS NULL AND "closed_at" IS NULL AND "closed_by_user_id" IS NULL AND "close_note" IS NULL)
    OR ("status" = 'published' AND "decided_at" IS NOT NULL AND "decided_by_user_id" IS NOT NULL AND "published_version_id" IS NOT NULL AND "published_by_user_id" IS NOT NULL AND "published_at" IS NOT NULL AND "closed_at" IS NULL AND "closed_by_user_id" IS NULL AND "close_note" IS NULL)
    OR ("status" = 'withdrawn' AND "closed_at" IS NOT NULL AND "closed_by_user_id" = "submitted_by_user_id" AND "published_version_id" IS NULL AND "published_by_user_id" IS NULL AND "published_at" IS NULL)
    OR ("status" = 'closed' AND "closed_at" IS NOT NULL AND "close_note" IS NOT NULL AND "published_version_id" IS NULL AND "published_by_user_id" IS NULL AND "published_at" IS NULL))
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "routine_publication_requests_term_idx" ON "routine_publication_requests" ("term_id", "submitted_at");
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "routine_publication_requests_open_uq" ON "routine_publication_requests" ("term_id") WHERE "status" IN ('submitted', 'approved');
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "routine_publication_requests_version_uq" ON "routine_publication_requests" ("published_version_id");
--> statement-breakpoint
CREATE OR REPLACE FUNCTION "routine_publication_requests_guard"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN RAISE EXCEPTION 'routine_publication_requests rows are append-only' USING ERRCODE = 'check_violation'; END IF;
  IF NOT ((OLD."status" = 'submitted' AND NEW."status" IN ('approved', 'rejected', 'withdrawn', 'closed'))
    OR (OLD."status" = 'approved' AND NEW."status" IN ('published', 'withdrawn', 'closed'))) THEN
    RAISE EXCEPTION 'routine publication request cannot move from % to %', OLD."status", NEW."status" USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."term_id" <> OLD."term_id" OR NEW."content_fingerprint" <> OLD."content_fingerprint" OR NEW."change_summary" <> OLD."change_summary"
    OR NEW."digest" <> OLD."digest" OR NEW."submitted_by_user_id" <> OLD."submitted_by_user_id" OR NEW."submitted_at" <> OLD."submitted_at"
    OR (OLD."status" = 'approved' AND (NEW."decided_by_user_id" IS DISTINCT FROM OLD."decided_by_user_id" OR NEW."decided_at" IS DISTINCT FROM OLD."decided_at" OR NEW."decision_note" IS DISTINCT FROM OLD."decision_note")) THEN
    RAISE EXCEPTION 'a submitted routine publication request can only change state' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint
DROP TRIGGER IF EXISTS "routine_publication_requests_guard_trg" ON "routine_publication_requests";
--> statement-breakpoint
CREATE TRIGGER "routine_publication_requests_guard_trg" BEFORE UPDATE OR DELETE ON "routine_publication_requests" FOR EACH ROW EXECUTE FUNCTION "routine_publication_requests_guard"();
