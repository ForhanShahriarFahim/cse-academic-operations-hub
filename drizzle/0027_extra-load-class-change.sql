-- RUT-05B (D-6): link an extra-load record to the make-up or covered class it came from. Additive; writes no rows and changes no existing value.
-- One record per change and teacher; records entered by hand keep a null link and behave as before.
ALTER TABLE "extra_load_classes" ADD COLUMN IF NOT EXISTS "class_change_id" integer REFERENCES "class_changes"("id");
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "extra_load_classes_change_teacher_uq" ON "extra_load_classes" ("class_change_id", "teacher_id") WHERE "class_change_id" IS NOT NULL;
