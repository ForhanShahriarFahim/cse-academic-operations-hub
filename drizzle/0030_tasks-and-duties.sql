-- TASK-01B: personal tasks with checklists (private to their account, D-2) and department duties assigned to teachers (D-6, D-7).
-- Additive; writes no rows and changes no existing value.
-- Checks avoid BETWEEN so restored definitions deparse identically (dump/restore fingerprint parity).
CREATE TABLE IF NOT EXISTS "personal_tasks" (
  "id" serial PRIMARY KEY NOT NULL,
  "user_id" integer NOT NULL REFERENCES "portal_users"("id"),
  "title" text NOT NULL,
  "notes" text,
  "due_date" date,
  "due_minutes" integer,
  "priority" text DEFAULT 'normal' NOT NULL,
  "link_kind" text,
  "teaching_group_id" integer REFERENCES "teaching_groups"("id"),
  "batch_id" integer REFERENCES "batches"("id"),
  "class_date" date,
  "slot_key" text,
  "repeat_kind" text,
  "repeat_weekdays" integer,
  "repeat_day" integer,
  "repeat_until" date,
  "series_id" integer,
  "done_at" timestamp with time zone,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "personal_tasks_title_ck" CHECK (char_length("title") >= 2 AND char_length("title") <= 120 AND "title" = btrim("title")),
  CONSTRAINT "personal_tasks_notes_ck" CHECK ("notes" IS NULL OR (char_length("notes") >= 1 AND char_length("notes") <= 2000)),
  CONSTRAINT "personal_tasks_due_ck" CHECK ("due_minutes" IS NULL OR ("due_date" IS NOT NULL AND "due_minutes" >= 0 AND "due_minutes" <= 1439)),
  CONSTRAINT "personal_tasks_priority_ck" CHECK ("priority" IN ('high', 'normal', 'low')),
  CONSTRAINT "personal_tasks_link_ck" CHECK (
    ("link_kind" IS NULL AND "teaching_group_id" IS NULL AND "batch_id" IS NULL AND "class_date" IS NULL AND "slot_key" IS NULL)
    OR ("link_kind" IS NOT NULL AND "link_kind" = 'course' AND "teaching_group_id" IS NOT NULL AND "batch_id" IS NULL AND "class_date" IS NULL AND "slot_key" IS NULL)
    OR ("link_kind" IS NOT NULL AND "link_kind" = 'batch' AND "teaching_group_id" IS NULL AND "batch_id" IS NOT NULL AND "class_date" IS NULL AND "slot_key" IS NULL)
    OR ("link_kind" IS NOT NULL AND "link_kind" = 'class' AND "teaching_group_id" IS NOT NULL AND "batch_id" IS NULL AND "class_date" IS NOT NULL AND "slot_key" IS NOT NULL)
  ),
  CONSTRAINT "personal_tasks_slot_ck" CHECK ("slot_key" IS NULL OR "slot_key" ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}\.[rm][0-9]{1,10}\.[0-9]{1,4}\.[0-9]{1,4}$'),
  CONSTRAINT "personal_tasks_repeat_ck" CHECK (
    ("repeat_kind" IS NULL AND "repeat_weekdays" IS NULL AND "repeat_day" IS NULL AND "repeat_until" IS NULL)
    OR ("repeat_kind" IS NOT NULL AND "repeat_kind" = 'daily' AND "due_date" IS NOT NULL AND "repeat_weekdays" IS NULL AND "repeat_day" IS NULL)
    OR ("repeat_kind" IS NOT NULL AND "repeat_kind" = 'monthly' AND "due_date" IS NOT NULL AND "repeat_weekdays" IS NULL AND "repeat_day" IS NOT NULL AND "repeat_day" >= 1 AND "repeat_day" <= 31)
    OR ("repeat_kind" IS NOT NULL AND "repeat_kind" = 'weekly' AND "due_date" IS NOT NULL AND "repeat_weekdays" IS NOT NULL AND "repeat_weekdays" >= 1 AND "repeat_weekdays" <= 127 AND "repeat_day" IS NULL)
    OR ("repeat_kind" IS NOT NULL AND "repeat_kind" = 'before_class' AND "due_date" IS NOT NULL AND "repeat_weekdays" IS NULL AND "repeat_day" IS NULL AND "link_kind" IS NOT NULL AND "link_kind" = 'course')
  ),
  CONSTRAINT "personal_tasks_until_ck" CHECK ("repeat_until" IS NULL OR ("due_date" IS NOT NULL AND "repeat_until" >= "due_date"))
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "personal_tasks_user_due_idx" ON "personal_tasks" ("user_id", "due_date");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "personal_tasks_user_done_idx" ON "personal_tasks" ("user_id", "done_at");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "personal_task_items" (
  "id" serial PRIMARY KEY NOT NULL,
  "task_id" integer NOT NULL REFERENCES "personal_tasks"("id") ON DELETE CASCADE,
  "position" integer NOT NULL,
  "text" text NOT NULL,
  "done" boolean DEFAULT false NOT NULL,
  CONSTRAINT "personal_task_items_text_ck" CHECK (char_length("text") >= 1 AND char_length("text") <= 120 AND "text" = btrim("text")),
  CONSTRAINT "personal_task_items_position_ck" CHECK ("position" >= 0 AND "position" < 20)
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "personal_task_items_task_position_uq" ON "personal_task_items" ("task_id", "position");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "duties" (
  "id" serial PRIMARY KEY NOT NULL,
  "department_id" integer NOT NULL REFERENCES "departments"("id"),
  "term_id" integer REFERENCES "academic_terms"("id"),
  "title" text NOT NULL,
  "description" text,
  "due_date" date NOT NULL,
  "due_minutes" integer,
  "link_kind" text,
  "teaching_group_id" integer REFERENCES "teaching_groups"("id"),
  "batch_id" integer REFERENCES "batches"("id"),
  "status" text DEFAULT 'open' NOT NULL,
  "cancel_reason" text,
  "created_by_user_id" integer NOT NULL REFERENCES "portal_users"("id"),
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  "changed_at" timestamp with time zone,
  "ended_at" timestamp with time zone,
  CONSTRAINT "duties_title_ck" CHECK (char_length("title") >= 3 AND char_length("title") <= 120 AND "title" = btrim("title")),
  CONSTRAINT "duties_description_ck" CHECK ("description" IS NULL OR (char_length("description") >= 1 AND char_length("description") <= 2000)),
  CONSTRAINT "duties_due_ck" CHECK ("due_minutes" IS NULL OR ("due_minutes" >= 0 AND "due_minutes" <= 1439)),
  CONSTRAINT "duties_link_ck" CHECK (
    ("link_kind" IS NULL AND "teaching_group_id" IS NULL AND "batch_id" IS NULL)
    OR ("link_kind" IS NOT NULL AND "link_kind" = 'course' AND "teaching_group_id" IS NOT NULL AND "batch_id" IS NULL)
    OR ("link_kind" IS NOT NULL AND "link_kind" = 'batch' AND "teaching_group_id" IS NULL AND "batch_id" IS NOT NULL)
  ),
  CONSTRAINT "duties_status_ck" CHECK ("status" IN ('open', 'closed', 'cancelled')),
  CONSTRAINT "duties_ended_ck" CHECK (("status" = 'open') = ("ended_at" IS NULL)),
  CONSTRAINT "duties_cancel_ck" CHECK (
    ("status" = 'cancelled' AND "cancel_reason" IS NOT NULL AND char_length("cancel_reason") >= 3 AND char_length("cancel_reason") <= 300)
    OR ("status" <> 'cancelled' AND "cancel_reason" IS NULL)
  )
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "duties_department_due_idx" ON "duties" ("department_id", "status", "due_date");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "duty_assignees" (
  "id" serial PRIMARY KEY NOT NULL,
  "duty_id" integer NOT NULL REFERENCES "duties"("id"),
  "teacher_id" integer NOT NULL REFERENCES "teachers"("id"),
  "done_at" timestamp with time zone,
  "done_by_user_id" integer REFERENCES "portal_users"("id"),
  "note" text,
  "added_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "duty_assignees_done_ck" CHECK (("done_at" IS NULL) = ("done_by_user_id" IS NULL)),
  CONSTRAINT "duty_assignees_note_ck" CHECK ("note" IS NULL OR ("done_at" IS NOT NULL AND char_length("note") >= 1 AND char_length("note") <= 300))
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "duty_assignees_duty_teacher_uq" ON "duty_assignees" ("duty_id", "teacher_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "duty_assignees_teacher_idx" ON "duty_assignees" ("teacher_id", "done_at");
