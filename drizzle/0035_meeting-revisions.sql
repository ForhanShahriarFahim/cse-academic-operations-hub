-- RB-02B (D-1): optimistic concurrency revision counter on meetings.
-- Strictly additive and idempotent for populated databases and reapply checks.
ALTER TABLE "meetings" ADD COLUMN IF NOT EXISTS "revision" integer NOT NULL DEFAULT 1;
--> statement-breakpoint
ALTER TABLE "meetings" DROP CONSTRAINT IF EXISTS "meetings_revision_ck";
--> statement-breakpoint
ALTER TABLE "meetings" ADD CONSTRAINT "meetings_revision_ck" CHECK ("revision" > 0);
