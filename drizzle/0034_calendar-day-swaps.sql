-- CAL-01B (D-1): whole-day routine swaps on term_calendar_entries.
-- Strictly additive and idempotent for populated databases and reapply checks.
ALTER TABLE "term_calendar_entries" ADD COLUMN IF NOT EXISTS "follows_weekday" smallint;
--> statement-breakpoint
ALTER TABLE "term_calendar_entries" DROP CONSTRAINT IF EXISTS "term_calendar_entries_kind_ck";
--> statement-breakpoint
ALTER TABLE "term_calendar_entries" ADD CONSTRAINT "term_calendar_entries_kind_ck" CHECK ("kind" IN ('public_holiday', 'university_holiday', 'class_suspension', 'midterm', 'final', 'day_swap'));
--> statement-breakpoint
ALTER TABLE "term_calendar_entries" DROP CONSTRAINT IF EXISTS "term_calendar_entries_day_swap_ck";
--> statement-breakpoint
ALTER TABLE "term_calendar_entries" ADD CONSTRAINT "term_calendar_entries_day_swap_ck" CHECK (("kind" = 'day_swap' AND "start_date" = "end_date" AND "follows_weekday" IS NOT NULL AND "follows_weekday" >= 0 AND "follows_weekday" <= 6) OR ("kind" <> 'day_swap' AND "follows_weekday" IS NULL));
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "term_calendar_entries_day_swap_uq" ON "term_calendar_entries" ("term_id", "start_date") WHERE "kind" = 'day_swap';
