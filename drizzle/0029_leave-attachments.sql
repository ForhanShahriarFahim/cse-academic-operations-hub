-- LEAVE-01B: private attachments of leave applications, stored in the database so every backup includes them (D-1).
-- Additive; writes no rows and changes no existing value. A removed file keeps its row (name, size, checksum) and loses its content (D-2).
-- Checks avoid BETWEEN so restored definitions deparse identically (dump/restore fingerprint parity).
CREATE TABLE IF NOT EXISTS "leave_attachments" (
  "id" serial PRIMARY KEY NOT NULL,
  "request_id" integer NOT NULL REFERENCES "leave_requests"("id"),
  "file_name" text NOT NULL,
  "content_type" text NOT NULL,
  "byte_size" integer NOT NULL,
  "sha256" text NOT NULL,
  "content" bytea NOT NULL,
  "uploaded_by_user_id" integer NOT NULL REFERENCES "portal_users"("id"),
  "uploaded_at" timestamp with time zone DEFAULT now() NOT NULL,
  "removed_by_user_id" integer REFERENCES "portal_users"("id"),
  "removed_at" timestamp with time zone,
  CONSTRAINT "leave_attachments_type_ck" CHECK ("content_type" IN ('application/pdf', 'image/jpeg', 'image/png')),
  CONSTRAINT "leave_attachments_size_ck" CHECK ("byte_size" >= 1 AND "byte_size" <= 2097152),
  CONSTRAINT "leave_attachments_name_ck" CHECK (char_length("file_name") >= 1 AND char_length("file_name") <= 120),
  CONSTRAINT "leave_attachments_sha256_ck" CHECK ("sha256" ~ '^[0-9a-f]{64}$'),
  CONSTRAINT "leave_attachments_removed_ck" CHECK (("removed_at" IS NULL) = ("removed_by_user_id" IS NULL)),
  CONSTRAINT "leave_attachments_content_ck" CHECK (
    ("removed_at" IS NULL AND octet_length("content") = "byte_size")
    OR ("removed_at" IS NOT NULL AND octet_length("content") = 0)
  )
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "leave_attachments_request_idx" ON "leave_attachments" ("request_id", "uploaded_at");
