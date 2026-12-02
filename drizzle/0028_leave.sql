-- LEAVE-01A: leave types, yearly allowances and leave applications, and an optional link from a class change to the leave it was made for.
-- Additive; writes no rows and changes no existing value. No leave types or allowances are seeded (D-1).
-- Checks avoid BETWEEN so restored definitions deparse identically (dump/restore fingerprint parity).
CREATE TABLE IF NOT EXISTS "leave_types" (
  "id" serial PRIMARY KEY NOT NULL,
  "department_id" integer NOT NULL REFERENCES "departments"("id"),
  "name" text NOT NULL,
  "half_days" boolean DEFAULT false NOT NULL,
  "status" text DEFAULT 'active' NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "leave_types_status_ck" CHECK ("status" IN ('active', 'retired')),
  CONSTRAINT "leave_types_name_ck" CHECK (char_length("name") >= 2 AND char_length("name") <= 60 AND "name" = btrim("name"))
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "leave_types_department_name_uq" ON "leave_types" ("department_id", lower("name"));
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "leave_allowances" (
  "id" serial PRIMARY KEY NOT NULL,
  "leave_type_id" integer NOT NULL REFERENCES "leave_types"("id"),
  "year" integer NOT NULL,
  "days" numeric(4, 1),
  "set_by_user_id" integer NOT NULL REFERENCES "portal_users"("id"),
  "set_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "leave_allowances_year_ck" CHECK ("year" >= 2000 AND "year" <= 2200),
  CONSTRAINT "leave_allowances_days_ck" CHECK ("days" IS NULL OR ("days" >= 0.5 AND "days" <= 365 AND "days" * 2 = trunc("days" * 2)))
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "leave_allowances_type_year_uq" ON "leave_allowances" ("leave_type_id", "year");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "leave_requests" (
  "id" serial PRIMARY KEY NOT NULL,
  "teacher_id" integer NOT NULL REFERENCES "teachers"("id"),
  "department_id" integer REFERENCES "departments"("id"),
  "leave_type_id" integer NOT NULL REFERENCES "leave_types"("id"),
  "first_date" date NOT NULL,
  "last_date" date NOT NULL,
  "half" text,
  "days" numeric(4, 1) NOT NULL,
  "reason" text NOT NULL,
  "arrangements" text,
  "status" text DEFAULT 'pending' NOT NULL,
  "applicant_user_id" integer REFERENCES "portal_users"("id"),
  "recorded_by_user_id" integer NOT NULL REFERENCES "portal_users"("id"),
  "decided_by_user_id" integer REFERENCES "portal_users"("id"),
  "decision_comment" text,
  "decided_at" timestamp with time zone,
  "cancel_reason" text,
  "cancelled_by_user_id" integer REFERENCES "portal_users"("id"),
  "cancelled_at" timestamp with time zone,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "leave_requests_status_ck" CHECK ("status" IN ('pending', 'approved', 'rejected', 'withdrawn', 'cancelled')),
  CONSTRAINT "leave_requests_dates_ck" CHECK ("first_date" <= "last_date" AND date_part('year', "first_date") = date_part('year', "last_date")),
  CONSTRAINT "leave_requests_half_ck" CHECK ("half" IS NULL OR ("half" IN ('first', 'second') AND "first_date" = "last_date")),
  CONSTRAINT "leave_requests_days_ck" CHECK ("days" >= 0 AND "days" <= 366 AND "days" * 2 = trunc("days" * 2)),
  CONSTRAINT "leave_requests_reason_ck" CHECK (char_length("reason") >= 3 AND char_length("reason") <= 500),
  CONSTRAINT "leave_requests_arrangements_ck" CHECK ("arrangements" IS NULL OR (char_length("arrangements") >= 1 AND char_length("arrangements") <= 300)),
  CONSTRAINT "leave_requests_comment_ck" CHECK ("decision_comment" IS NULL OR (char_length("decision_comment") >= 3 AND char_length("decision_comment") <= 500)),
  CONSTRAINT "leave_requests_cancel_reason_ck" CHECK ("cancel_reason" IS NULL OR (char_length("cancel_reason") >= 3 AND char_length("cancel_reason") <= 500)),
  CONSTRAINT "leave_requests_decided_ck" CHECK (
    ("status" IN ('pending', 'withdrawn') AND "decided_at" IS NULL AND "decided_by_user_id" IS NULL)
    OR ("status" IN ('approved', 'rejected', 'cancelled') AND "decided_at" IS NOT NULL AND "decided_by_user_id" IS NOT NULL)
  ),
  CONSTRAINT "leave_requests_rejected_ck" CHECK ("status" <> 'rejected' OR "decision_comment" IS NOT NULL),
  CONSTRAINT "leave_requests_closed_ck" CHECK (("status" IN ('withdrawn', 'cancelled')) = ("cancelled_at" IS NOT NULL AND "cancelled_by_user_id" IS NOT NULL)),
  CONSTRAINT "leave_requests_cancel_reason_status_ck" CHECK ("cancel_reason" IS NULL OR "status" IN ('withdrawn', 'cancelled'))
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "leave_requests_teacher_dates_idx" ON "leave_requests" ("teacher_id", "first_date");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "leave_requests_status_idx" ON "leave_requests" ("status", "first_date");
--> statement-breakpoint
ALTER TABLE "class_changes" ADD COLUMN IF NOT EXISTS "leave_request_id" integer REFERENCES "leave_requests"("id");
