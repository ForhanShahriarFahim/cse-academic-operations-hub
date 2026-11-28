-- RUT-05A: dated class changes (cancel, make-up, substitute) for one date. Additive; writes no rows and changes no existing value.
-- meeting_id is deliberately not a foreign key: a recorded change must never block editing the weekly routine (D-3, Needs review).
-- Checks avoid BETWEEN so restored definitions deparse identically (dump/restore fingerprint parity).
CREATE TABLE IF NOT EXISTS "class_changes" (
  "id" serial PRIMARY KEY NOT NULL,
  "term_id" integer NOT NULL REFERENCES "academic_terms"("id"),
  "kind" text NOT NULL,
  "status" text DEFAULT 'active' NOT NULL,
  "class_date" date NOT NULL,
  "teaching_group_id" integer NOT NULL REFERENCES "teaching_groups"("id"),
  "meeting_id" integer,
  "start_minutes" integer NOT NULL,
  "end_minutes" integer NOT NULL,
  "routine_copy" jsonb,
  "substitute_teacher_id" integer REFERENCES "teachers"("id"),
  "replaces_change_id" integer REFERENCES "class_changes"("id"),
  "reason_category" text,
  "note" text,
  "recorded_by_user_id" integer NOT NULL REFERENCES "portal_users"("id"),
  "recorded_at" timestamp with time zone DEFAULT now() NOT NULL,
  "withdrawn_by_user_id" integer REFERENCES "portal_users"("id"),
  "withdrawn_at" timestamp with time zone,
  "withdraw_reason" text,
  CONSTRAINT "class_changes_kind_ck" CHECK ("kind" IN ('cancel', 'makeup', 'substitute')),
  CONSTRAINT "class_changes_status_ck" CHECK ("status" IN ('active', 'withdrawn')),
  CONSTRAINT "class_changes_time_ck" CHECK ("start_minutes" >= 0 AND "start_minutes" < "end_minutes" AND "end_minutes" <= 1440),
  CONSTRAINT "class_changes_note_ck" CHECK ("note" IS NULL OR (char_length("note") >= 3 AND char_length("note") <= 300 AND "note" = btrim("note"))),
  CONSTRAINT "class_changes_withdraw_reason_ck" CHECK ("withdraw_reason" IS NULL OR (char_length("withdraw_reason") >= 3 AND char_length("withdraw_reason") <= 300 AND "withdraw_reason" = btrim("withdraw_reason"))),
  CONSTRAINT "class_changes_status_fields_ck" CHECK (
    ("status" = 'active' AND "withdrawn_at" IS NULL AND "withdrawn_by_user_id" IS NULL AND "withdraw_reason" IS NULL)
    OR ("status" = 'withdrawn' AND "withdrawn_at" IS NOT NULL AND "withdrawn_by_user_id" IS NOT NULL AND "withdraw_reason" IS NOT NULL)),
  CONSTRAINT "class_changes_kind_fields_ck" CHECK (
    ("kind" = 'cancel' AND "meeting_id" IS NOT NULL AND "routine_copy" IS NOT NULL AND "substitute_teacher_id" IS NULL AND "replaces_change_id" IS NULL
      AND "reason_category" IS NOT NULL AND "reason_category" IN ('teacher_unavailable', 'department_event', 'room_unavailable', 'other') AND "note" IS NOT NULL)
    OR ("kind" = 'substitute' AND "meeting_id" IS NOT NULL AND "routine_copy" IS NOT NULL AND "substitute_teacher_id" IS NOT NULL AND "replaces_change_id" IS NULL
      AND "reason_category" IS NULL AND "note" IS NOT NULL)
    OR ("kind" = 'makeup' AND "meeting_id" IS NULL AND "routine_copy" IS NULL AND "substitute_teacher_id" IS NULL AND "reason_category" IS NULL
      AND ("replaces_change_id" IS NOT NULL OR "note" IS NOT NULL)))
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "class_changes_term_date_idx" ON "class_changes" ("term_id", "class_date");
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "class_changes_active_cancel_uq" ON "class_changes" ("meeting_id", "class_date") WHERE "status" = 'active' AND "kind" = 'cancel';
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "class_changes_active_substitute_uq" ON "class_changes" ("meeting_id", "class_date") WHERE "status" = 'active' AND "kind" = 'substitute';
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "class_changes_active_replacement_uq" ON "class_changes" ("replaces_change_id") WHERE "status" = 'active' AND "kind" = 'makeup';
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "class_change_rooms" (
  "id" serial PRIMARY KEY NOT NULL,
  "change_id" integer NOT NULL REFERENCES "class_changes"("id"),
  "room_id" integer NOT NULL REFERENCES "rooms"("id")
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "class_change_rooms_uq" ON "class_change_rooms" ("change_id", "room_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "class_change_rooms_room_idx" ON "class_change_rooms" ("room_id");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "class_change_teachers" (
  "id" serial PRIMARY KEY NOT NULL,
  "change_id" integer NOT NULL REFERENCES "class_changes"("id"),
  "teacher_id" integer NOT NULL REFERENCES "teachers"("id")
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "class_change_teachers_uq" ON "class_change_teachers" ("change_id", "teacher_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "class_change_teachers_teacher_idx" ON "class_change_teachers" ("teacher_id");
--> statement-breakpoint
CREATE OR REPLACE FUNCTION "class_changes_guard"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN RAISE EXCEPTION 'class_changes rows are never deleted; withdraw instead' USING ERRCODE = 'check_violation'; END IF;
  IF NOT (OLD."status" = 'active' AND NEW."status" = 'withdrawn') THEN
    RAISE EXCEPTION 'a class change can only be withdrawn' USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."term_id" <> OLD."term_id" OR NEW."kind" <> OLD."kind" OR NEW."class_date" <> OLD."class_date" OR NEW."teaching_group_id" <> OLD."teaching_group_id"
    OR NEW."meeting_id" IS DISTINCT FROM OLD."meeting_id" OR NEW."start_minutes" <> OLD."start_minutes" OR NEW."end_minutes" <> OLD."end_minutes"
    OR NEW."routine_copy" IS DISTINCT FROM OLD."routine_copy" OR NEW."substitute_teacher_id" IS DISTINCT FROM OLD."substitute_teacher_id"
    OR NEW."replaces_change_id" IS DISTINCT FROM OLD."replaces_change_id" OR NEW."reason_category" IS DISTINCT FROM OLD."reason_category"
    OR NEW."note" IS DISTINCT FROM OLD."note" OR NEW."recorded_by_user_id" <> OLD."recorded_by_user_id" OR NEW."recorded_at" <> OLD."recorded_at" THEN
    RAISE EXCEPTION 'a recorded class change cannot be edited; withdraw it and record a new one' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint
DROP TRIGGER IF EXISTS "class_changes_guard_trg" ON "class_changes";
--> statement-breakpoint
CREATE TRIGGER "class_changes_guard_trg" BEFORE UPDATE OR DELETE ON "class_changes" FOR EACH ROW EXECUTE FUNCTION "class_changes_guard"();
--> statement-breakpoint
ALTER TABLE "attendance_sessions" ADD COLUMN IF NOT EXISTS "class_change_id" integer REFERENCES "class_changes"("id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "attendance_sessions_class_change_idx" ON "attendance_sessions" ("class_change_id");
--> statement-breakpoint
ALTER TABLE "attendance_sessions" DROP CONSTRAINT IF EXISTS "attendance_sessions_basis_ck";
--> statement-breakpoint
ALTER TABLE "attendance_sessions" ADD CONSTRAINT "attendance_sessions_basis_ck" CHECK (("schedule_basis" = 'routine' AND "meeting_id" IS NOT NULL AND "unscheduled_kind" IS NULL AND "unscheduled_reason" IS NULL) OR ("schedule_basis" = 'unscheduled' AND "meeting_id" IS NULL AND "unscheduled_kind" IN ('makeup', 'extra', 'moved', 'other') AND "unscheduled_reason" IS NOT NULL AND "class_change_id" IS NULL) OR ("schedule_basis" = 'unrecorded' AND "unscheduled_kind" IS NULL AND "unscheduled_reason" IS NULL AND "class_change_id" IS NULL) OR ("schedule_basis" = 'class_change' AND "meeting_id" IS NULL AND "unscheduled_kind" IS NULL AND "unscheduled_reason" IS NULL AND "class_change_id" IS NOT NULL));
