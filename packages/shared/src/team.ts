/** Milestone 3: Team Schedule (staff profiles, shifts, roster, staff attendance, leave, holidays). */
import { z } from 'zod';
import { optionalText, trimmed } from './schemas.js';

// ---------- Dates ----------

/** "YYYY-MM-DD" of a date-only value (stored as UTC midnight). */
export const isoDay = (d: Date) => d.toISOString().slice(0, 10);
/** Date-only value (UTC midnight) for "YYYY-MM-DD". */
export const dayDate = (iso: string) => new Date(`${iso.slice(0, 10)}T00:00:00.000Z`);
export const addDaysIso = (iso: string, n: number) => isoDay(new Date(dayDate(iso).getTime() + n * 86_400_000));
/** Every "YYYY-MM-DD" from `from` to `to`, inclusive. */
export function daysInRange(from: string, to: string): string[] {
  const out: string[] = [];
  for (let d = from; d <= to; d = addDaysIso(d, 1)) out.push(d);
  return out;
}
/** First and last day of a "YYYY-MM" month. */
export function monthRange(month: string): { from: string; to: string; days: number } {
  const [y, m] = month.split('-').map(Number);
  const days = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return { from: `${month}-01`, to: `${month}-${String(days).padStart(2, '0')}`, days };
}
/** 0 = Sunday … 6 = Saturday. */
export const weekday = (iso: string) => dayDate(iso).getUTCDay();

// ---------- Statuses ----------

export const STAFF_STATUSES = ['present', 'absent', 'half_day', 'paid_leave', 'unpaid_leave', 'week_off', 'holiday'] as const;
export type StaffStatus = (typeof STAFF_STATUSES)[number];
export const STAFF_STATUS_LABELS: Record<StaffStatus, string> = {
  present: 'Present',
  absent: 'Absent',
  half_day: 'Half day',
  paid_leave: 'Paid leave',
  unpaid_leave: 'Unpaid leave',
  week_off: 'Week off',
  holiday: 'Holiday',
};
/** Short codes for registers. */
export const STAFF_STATUS_CODES: Record<StaffStatus, string> = {
  present: 'P',
  absent: 'A',
  half_day: 'H',
  paid_leave: 'PL',
  unpaid_leave: 'UL',
  week_off: 'WO',
  holiday: 'HO',
};

export interface DayStatusCalendar {
  /** "YYYY-MM-DD" dates that are company holidays. */
  holidays: ReadonlySet<string> | ReadonlyMap<string, string>;
  /** Weekdays off (0 = Sunday … 6 = Saturday). */
  weekOffDays: readonly number[];
}

/**
 * A member's status on a day. The rule (shared with Payroll):
 * an explicit attendance entry wins; otherwise a company holiday → "holiday";
 * otherwise a weekly off day → "week_off"; otherwise unmarked (null).
 */
export function dayStatus(entry: { status: StaffStatus } | null | undefined, date: string, cal: DayStatusCalendar): StaffStatus | null {
  if (entry) return entry.status;
  if (cal.holidays.has(date)) return 'holiday';
  if (cal.weekOffDays.includes(weekday(date))) return 'week_off';
  return null;
}

/** Working days in a range: not a holiday and not a weekly off day. */
export function workingDays(from: string, to: string, cal: DayStatusCalendar): string[] {
  return daysInRange(from, to).filter((d) => dayStatus(null, d, cal) === null);
}

// ---------- Schemas ----------

const isoDate = z.iso.date('Pick a date');
const optionalId = z
  .union([z.uuid(), z.literal(''), z.null()])
  .optional()
  .transform((v) => v || null);
const time = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Use HH:MM (24-hour)');

export const STAFF_TYPES = ['office', 'site'] as const;
export const STAFF_TYPE_LABELS: Record<(typeof STAFF_TYPES)[number], string> = { office: 'Office staff', site: 'Site staff' };

export const staffProfileSchema = z.object({
  designation: optionalText(80),
  staffType: z.enum(STAFF_TYPES).default('office'),
  branchId: optionalId,
  departmentId: optionalId,
  joiningDate: z
    .union([isoDate, z.literal(''), z.null()])
    .optional()
    .transform((v) => (v ? dayDate(v) : null)),
});
export type StaffProfileInput = z.input<typeof staffProfileSchema>;

export const shiftSchema = z
  .object({
    name: trimmed(60).min(1, 'Name the shift'),
    startTime: time,
    endTime: time,
    breakMinutes: z.coerce.number().int().min(0).max(240).default(60),
    graceMinutes: z.coerce.number().int().min(0).max(120).default(10),
  })
  .refine((s) => s.startTime !== s.endTime, { message: 'End must differ from start', path: ['endTime'] });
export type ShiftInput = z.input<typeof shiftSchema>;

export const rosterRangeQuerySchema = z
  .object({ from: isoDate, to: isoDate })
  .refine((r) => r.to >= r.from, { message: '“To” must be on or after “From”', path: ['to'] })
  .refine((r) => daysInRange(r.from, r.to).length <= 31, { message: 'Pick up to 31 days', path: ['to'] });

export const rosterSaveSchema = z.object({
  entries: z
    .array(
      z.object({
        memberId: z.uuid(),
        date: isoDate,
        /** true clears the day; otherwise projectId null means office. */
        clear: z.boolean().default(false),
        projectId: optionalId,
        shiftId: optionalId,
        note: optionalText(200),
      }),
    )
    .min(1)
    .max(1000),
});
export type RosterSaveInput = z.input<typeof rosterSaveSchema>;

export const rosterCopySchema = z.object({
  /** Monday of the week to fill; the week before it is copied. */
  weekStart: isoDate,
});

export const dailySheetQuerySchema = z.object({
  date: isoDate,
  projectId: z.uuid().optional(),
  branchId: z.uuid().optional(),
  staffType: z.enum(STAFF_TYPES).optional(),
});

export const staffAttendanceSaveSchema = z.object({
  date: isoDate,
  entries: z
    .array(
      z.object({
        memberId: z.uuid(),
        /** null clears a manual entry for the day. */
        status: z.enum(STAFF_STATUSES).nullable(),
        projectId: optionalId,
        overtimeHours: z.coerce.number().min(0, 'Overtime can’t be negative').max(16, 'At most 16 hours').default(0),
        note: optionalText(200),
      }),
    )
    .min(1)
    .max(1000),
});
export type StaffAttendanceSaveInput = z.input<typeof staffAttendanceSaveSchema>;

export const crewPunchSchema = z.object({
  memberIds: z.array(z.uuid()).min(1, 'Pick at least one person').max(500),
  action: z.enum(['in', 'out']),
  projectId: optionalId,
});

export const punchInSchema = z.object({ projectId: optionalId });

export const teamMonthQuerySchema = z.object({ month: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, 'Pick a month') });

export const leaveTypeSchema = z.object({
  name: trimmed(60).min(2, 'Name the leave type'),
  code: trimmed(6).min(1, 'Give a short code').transform((v) => v.toUpperCase()),
  yearlyQuota: z.coerce.number().min(0).max(366).default(0),
  paid: z.boolean().default(true),
  carryForward: z.boolean().default(false),
});
export type LeaveTypeInput = z.input<typeof leaveTypeSchema>;

export const leaveApplySchema = z
  .object({
    leaveTypeId: z.uuid('Pick a leave type'),
    fromDate: isoDate,
    toDate: isoDate,
    halfDay: z.boolean().default(false),
    reason: optionalText(500),
    attachmentIds: z.array(z.uuid()).max(5).default([]),
  })
  .refine((l) => l.toDate >= l.fromDate, { message: '“To” must be on or after “From”', path: ['toDate'] })
  .refine((l) => !l.halfDay || l.fromDate === l.toDate, { message: 'A half day is for a single date', path: ['halfDay'] })
  .refine((l) => daysInRange(l.fromDate, l.toDate).length <= 60, { message: 'Up to 60 days at a time', path: ['toDate'] });
export type LeaveApplyInput = z.input<typeof leaveApplySchema>;

export const leaveListQuerySchema = z.object({
  status: z.enum(['pending', 'approved', 'rejected']).optional(),
  memberId: z.uuid().optional(),
});

export const holidaySchema = z.object({ date: isoDate, name: trimmed(80).min(2, 'Name the holiday') });
export type HolidayInput = z.input<typeof holidaySchema>;

export const weekOffSchema = z.object({ weekOffDays: z.array(z.number().int().min(0).max(6)).max(6) });

export const WEEKDAY_LABELS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'] as const;
