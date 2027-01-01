import { z } from 'zod';

const money = z.number().nonnegative().max(9_999_999_999.99);
const isoDay = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD');
const hhmm = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Use HH:mm');
const instant = z.string().datetime({ offset: true });
/** Clock-in PIN: 4–6 digits. */
export const clockPin = z.string().regex(/^\d{4,6}$/, 'PIN must be 4 to 6 digits');

// ───────────────────────── Staff ─────────────────────────

export const createStaffSchema = z.object({
  id: z.string().uuid().optional(),
  fullName: z.string().trim().min(1).max(200),
  phone: z.string().trim().max(32).nullable().optional(),
  nic: z.string().trim().max(32).nullable().optional(),
  position: z.string().trim().max(100).nullable().optional(),
  hourlyRate: money.nullable().optional(),
  monthlySalary: money.nullable().optional(),
  joinedOn: isoDay.nullable().optional(),
  /** Set (digits) or clear (null) the PIN used on the time clock. */
  clockPin: clockPin.nullable().optional(),
});
export type CreateStaffInput = z.infer<typeof createStaffSchema>;

export const updateStaffSchema = createStaffSchema.omit({ id: true }).partial().extend({
  archived: z.boolean().optional(),
});
export type UpdateStaffInput = z.infer<typeof updateStaffSchema>;

export interface StaffDto {
  id: string;
  fullName: string;
  phone: string | null;
  nic: string | null;
  position: string | null;
  hourlyRate: string | null;
  monthlySalary: string | null;
  joinedOn: string | null;
  archivedAt: string | null;
  hasClockPin: boolean;
  /** App accounts linked to this person (Admin → Users). */
  usernames: string[];
}

// ───────────────────────── Shifts (rota) ─────────────────────────

/** A shift on a local date; an end at or before the start means it finishes the next day. */
export const createShiftSchema = z.object({
  id: z.string().uuid().optional(),
  staffId: z.string().uuid(),
  date: isoDay,
  start: hhmm,
  end: hhmm,
  roleNote: z.string().trim().max(100).nullable().optional(),
});
export type CreateShiftInput = z.infer<typeof createShiftSchema>;

export const updateShiftSchema = createShiftSchema.omit({ id: true, staffId: true }).partial();
export type UpdateShiftInput = z.infer<typeof updateShiftSchema>;

export const shiftListSchema = z.object({ from: isoDay, to: isoDay, staffId: z.string().uuid().optional() });
export type ShiftListQuery = z.infer<typeof shiftListSchema>;

/** Copy every shift of the week starting `fromWeek` (a Monday) to the week starting `toWeek`. */
export const copyWeekSchema = z.object({ fromWeek: isoDay, toWeek: isoDay });
export type CopyWeekInput = z.infer<typeof copyWeekSchema>;

export interface ShiftDto {
  id: string;
  staffId: string;
  staffName: string;
  /** Local date the shift starts on. */
  date: string;
  start: string;
  end: string;
  startsAt: string;
  endsAt: string;
  hours: number;
  roleNote: string | null;
}

// ───────────────────────── Attendance ─────────────────────────

/** Time clock: staff pick their name and enter their PIN. The server decides in or out. */
export const clockSchema = z.object({ staffId: z.string().uuid(), pin: clockPin });
export type ClockInput = z.infer<typeof clockSchema>;

export interface ClockResultDto {
  action: 'in' | 'out';
  staffId: string;
  staffName: string;
  at: string;
  /** On clock-out: length of the stint just finished. */
  hours: number | null;
}

export interface TimeClockStaffDto {
  id: string;
  fullName: string;
  position: string | null;
  hasClockPin: boolean;
  /** Clock-in time of the open record, if on duty. */
  onDutySince: string | null;
  todayShift: { start: string; end: string } | null;
}

/** Manager adds a record someone forgot to clock. */
export const createAttendanceSchema = z
  .object({
    id: z.string().uuid().optional(),
    staffId: z.string().uuid(),
    clockIn: instant,
    clockOut: instant.nullable().optional(),
    note: z.string().trim().min(3, 'Say why this is added by hand').max(500),
  })
  .refine((v) => !v.clockOut || Date.parse(v.clockOut) > Date.parse(v.clockIn), { message: 'Clock-out must be after clock-in', path: ['clockOut'] });
export type CreateAttendanceInput = z.infer<typeof createAttendanceSchema>;

/** Manager corrects a record. The reason is kept with it and in the audit log. */
export const updateAttendanceSchema = z.object({
  clockIn: instant.optional(),
  clockOut: instant.nullable().optional(),
  note: z.string().trim().min(3, 'Say why this is changed').max(500),
});
export type UpdateAttendanceInput = z.infer<typeof updateAttendanceSchema>;

export const deleteAttendanceSchema = z.object({ reason: z.string().trim().min(3).max(500) });
export type DeleteAttendanceInput = z.infer<typeof deleteAttendanceSchema>;

export const attendanceListSchema = z.object({ from: isoDay, to: isoDay, staffId: z.string().uuid().optional() });
export type AttendanceListQuery = z.infer<typeof attendanceListSchema>;

/** An open record older than this is shown as a forgotten clock-out. */
export const MISSING_CLOCK_OUT_HOURS = 16;

export interface AttendanceDto {
  id: string;
  staffId: string;
  staffName: string;
  /** Local date of the clock-in. */
  date: string;
  clockIn: string;
  clockOut: string | null;
  /** Hours so far for an open record. */
  hours: number;
  source: 'clock' | 'manual';
  edited: boolean;
  /** Who added (manual) or last corrected the record. */
  editedByName: string | null;
  note: string | null;
  deviceName: string | null;
  shift: { start: string; end: string } | null;
  /** Minutes after the shift start (null without a shift, 0 when on time). */
  lateMinutes: number | null;
  missingClockOut: boolean;
}

// ───────────────────────── Payroll summary (inputs only) ─────────────────────────

export const payrollQuerySchema = z.object({ month: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, 'Use YYYY-MM') });
export type PayrollQuery = z.infer<typeof payrollQuerySchema>;

export interface PayrollRowDto {
  staffId: string;
  fullName: string;
  position: string | null;
  payBasis: 'monthly' | 'hourly' | 'none';
  monthlySalary: string | null;
  hourlyRate: string | null;
  daysWorked: number;
  hoursWorked: number;
  regularHours: number;
  overtimeHours: number;
  scheduledHours: number;
  lateCount: number;
  /** Records still open (missing clock-out) — fix these before paying. */
  openRecords: number;
  /** Share of the month's service charge, by days worked. */
  serviceChargeShare: string;
}

export interface PayrollSummaryDto {
  month: string;
  from: string;
  to: string;
  overtimeDailyHours: number;
  serviceChargePool: string;
  serviceChargeRooms: string;
  serviceChargeRestaurant: string;
  totalDaysWorked: number;
  rows: PayrollRowDto[];
}

// ───────────────────────── Housekeeping tasks ─────────────────────────

export const HK_TASKS = ['checkout_clean', 'stayover_service', 'deep_clean', 'repair'] as const;
export type HkTask = (typeof HK_TASKS)[number];
export const HK_TASK_LABELS: Record<HkTask, string> = {
  checkout_clean: 'Check-out clean',
  stayover_service: 'Stay-over service',
  deep_clean: 'Deep clean',
  repair: 'Repair',
};
export const HK_STATUSES = ['pending', 'in_progress', 'done', 'inspected'] as const;
export type HkStatus = (typeof HK_STATUSES)[number];
export const HK_STATUS_LABELS: Record<HkStatus, string> = {
  pending: 'To do',
  in_progress: 'In progress',
  done: 'Done',
  inspected: 'Inspected',
};

export const createHkTaskSchema = z.object({
  id: z.string().uuid().optional(),
  roomId: z.string().uuid(),
  task: z.enum(HK_TASKS),
  dueDate: isoDay,
  assignedTo: z.string().uuid().nullable().optional(),
  notes: z.string().trim().max(1000).nullable().optional(),
});
export type CreateHkTaskInput = z.infer<typeof createHkTaskSchema>;

export const updateHkTaskSchema = z.object({
  status: z.enum(HK_STATUSES).optional(),
  assignedTo: z.string().uuid().nullable().optional(),
  notes: z.string().trim().max(1000).nullable().optional(),
  dueDate: isoDay.optional(),
});
export type UpdateHkTaskInput = z.infer<typeof updateHkTaskSchema>;

export const hkTaskListSchema = z.object({
  /** Tasks due on or before this date… */
  date: isoDay.optional(),
  status: z.enum(HK_STATUSES).optional(),
  /** …that are still to do or in progress. */
  openOnly: z.enum(['true', 'false']).optional(),
  assignedTo: z.string().uuid().optional(),
});
export type HkTaskListQuery = z.infer<typeof hkTaskListSchema>;

/** Create a stay-over service task for every occupied room (once per room per day). */
export const stayoverSchema = z.object({ date: isoDay });
export type StayoverInput = z.infer<typeof stayoverSchema>;

export interface HousekeepingTaskDto {
  id: string;
  roomId: string;
  roomNumber: string;
  task: HkTask;
  status: HkStatus;
  dueDate: string;
  assignedTo: string | null;
  assigneeName: string | null;
  completedAt: string | null;
  notes: string | null;
}
