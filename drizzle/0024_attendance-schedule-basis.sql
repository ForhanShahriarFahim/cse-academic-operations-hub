-- ATT-03B: schedule basis for attendance sessions. Additive; existing sessions become 'unrecorded' with every other value unchanged.
ALTER TABLE "attendance_sessions" ADD COLUMN IF NOT EXISTS "schedule_basis" text DEFAULT 'unrecorded' NOT NULL;
--> statement-breakpoint
ALTER TABLE "attendance_sessions" ADD COLUMN IF NOT EXISTS "unscheduled_kind" text;
--> statement-breakpoint
ALTER TABLE "attendance_sessions" ADD COLUMN IF NOT EXISTS "unscheduled_reason" text;
--> statement-breakpoint
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'attendance_sessions_basis_ck' AND conrelid = 'attendance_sessions'::regclass) THEN ALTER TABLE "attendance_sessions" ADD CONSTRAINT "attendance_sessions_basis_ck" CHECK (("schedule_basis" = 'routine' AND "meeting_id" IS NOT NULL AND "unscheduled_kind" IS NULL AND "unscheduled_reason" IS NULL) OR ("schedule_basis" = 'unscheduled' AND "meeting_id" IS NULL AND "unscheduled_kind" IN ('makeup', 'extra', 'moved', 'other') AND "unscheduled_reason" IS NOT NULL) OR ("schedule_basis" = 'unrecorded' AND "unscheduled_kind" IS NULL AND "unscheduled_reason" IS NULL)); END IF; END $$;
--> statement-breakpoint
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'attendance_sessions_unscheduled_reason_ck' AND conrelid = 'attendance_sessions'::regclass) THEN ALTER TABLE "attendance_sessions" ADD CONSTRAINT "attendance_sessions_unscheduled_reason_ck" CHECK ("unscheduled_reason" IS NULL OR (char_length("unscheduled_reason") >= 3 AND char_length("unscheduled_reason") <= 300 AND "unscheduled_reason" = btrim("unscheduled_reason"))); END IF; END $$;
