-- Phase 5: staff, shifts, attendance, housekeeping tasks, payroll summary.

-- Staff: PIN for the time clock (argon2 hash). Staff without an app login can still clock in.
ALTER TABLE "staff" ADD COLUMN "clock_pin_hash" TEXT;

-- Attendance: how the record was made, and when a manager last corrected it.
ALTER TABLE "attendance" ADD COLUMN "source" TEXT NOT NULL DEFAULT 'clock';
ALTER TABLE "attendance" ADD COLUMN "edited_at" TIMESTAMPTZ;
ALTER TABLE "attendance" ADD CONSTRAINT "attendance_source_check" CHECK ("source" IN ('clock','manual'));
ALTER TABLE "attendance" ADD CONSTRAINT "attendance_times_check" CHECK ("clock_out" IS NULL OR "clock_out" > "clock_in");
ALTER TABLE "attendance" ADD CONSTRAINT "attendance_edited_by_fkey" FOREIGN KEY ("edited_by") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
-- At most one open record per person, and no two records for the same person overlap
-- (an open record runs to "infinity" until it is clocked out).
CREATE UNIQUE INDEX "attendance_one_open_per_staff" ON "attendance"("staff_id") WHERE "clock_out" IS NULL;
ALTER TABLE "attendance" ADD CONSTRAINT "attendance_no_overlap"
  EXCLUDE USING gist ("staff_id" WITH =, tstzrange("clock_in", COALESCE("clock_out", 'infinity'::timestamptz)) WITH &&);

-- Shifts: sane lengths, and one person is never rostered twice at the same time.
ALTER TABLE "shifts" ADD CONSTRAINT "shifts_times_check"
  CHECK ("ends_at" > "starts_at" AND "ends_at" - "starts_at" <= interval '24 hours');
ALTER TABLE "shifts" ADD CONSTRAINT "shifts_no_overlap"
  EXCLUDE USING gist ("staff_id" WITH =, tstzrange("starts_at", "ends_at") WITH &&);

-- Housekeeping tasks: known task kinds, who created them, one stay-over task per room per day.
ALTER TABLE "housekeeping_tasks" ADD CONSTRAINT "housekeeping_tasks_task_check"
  CHECK ("task" IN ('checkout_clean','stayover_service','deep_clean','repair'));
ALTER TABLE "housekeeping_tasks" ADD COLUMN "created_by" UUID;
ALTER TABLE "housekeeping_tasks" ADD CONSTRAINT "housekeeping_tasks_created_by_fkey" FOREIGN KEY ("created_by") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
CREATE UNIQUE INDEX "housekeeping_one_stayover_per_room_day" ON "housekeeping_tasks"("room_id", "due_date") WHERE "task" = 'stayover_service';
CREATE INDEX "housekeeping_tasks_assigned_to_idx" ON "housekeeping_tasks"("assigned_to");
