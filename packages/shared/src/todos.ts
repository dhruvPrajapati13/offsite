/** To-dos: action items on a project, private ones, and repeats. */
import { z } from 'zod';
import { optionalDate, optionalText, trimmed } from './schemas.js';
import { attachmentIds, optionalId } from './site.js';
import { addDaysIso, dayDate, monthRange } from './team.js';

export const PRIORITIES = ['low', 'medium', 'high'] as const;
export type Priority = (typeof PRIORITIES)[number];
export const PRIORITY_LABELS: Record<Priority, string> = { low: 'Low', medium: 'Medium', high: 'High' };

export const REPEAT_KINDS = ['daily', 'weekdays', 'month_days'] as const;
export type RepeatKind = (typeof REPEAT_KINDS)[number];
export const REPEAT_LABELS: Record<RepeatKind, string> = { daily: 'Every day', weekdays: 'Days of the week', month_days: 'Days of the month' };
export const WEEKDAY_SHORT = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'] as const;

export interface RepeatRule {
  kind: RepeatKind;
  /** Weekdays (0 = Sunday) or days of the month; empty for every day. */
  days: number[];
  /** Last day it may fall on. */
  until: string;
}

export const repeatSchema = z
  .object({ kind: z.enum(REPEAT_KINDS), days: z.array(z.number().int().min(0).max(31)).max(31).default([]), until: z.iso.date('Pick an end date') })
  .superRefine((r, ctx) => {
    if (r.kind === 'daily') return;
    if (!r.days.length) ctx.addIssue({ code: 'custom', path: ['days'], message: 'Pick at least one day' });
    if (r.days.some((d) => (r.kind === 'weekdays' ? d > 6 : d < 1))) ctx.addIssue({ code: 'custom', path: ['days'], message: 'Pick valid days' });
  })
  .transform((r) => ({ ...r, days: r.kind === 'daily' ? [] : [...new Set(r.days)].sort((a, b) => a - b) }));

export const todoSchema = z
  .object({
    title: trimmed(200).min(2, 'Enter what needs doing'),
    description: optionalText(2000),
    assigneeId: optionalId,
    taskId: optionalId,
    typeId: optionalId,
    dueDate: optionalDate,
    dueTime: z.union([z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Use HH:MM (24-hour)'), z.literal(''), z.null()]).optional().transform((v) => v || null),
    priority: z.enum(PRIORITIES).default('medium'),
    /** Only the creator and the assignee can see it. */
    isPrivate: z.boolean().default(false),
    repeat: repeatSchema.nullable().default(null),
    attachmentIds,
  })
  .refine((t) => !t.dueTime || t.dueDate, { message: 'Pick a due date first', path: ['dueDate'] })
  .refine((t) => !t.repeat || t.dueDate, { message: 'Pick the first due date', path: ['dueDate'] })
  .refine((t) => !t.repeat || !t.dueDate || t.repeat.until >= t.dueDate.toISOString().slice(0, 10), { message: 'Must be on or after the due date', path: ['repeat', 'until'] });
export type TodoInput = z.input<typeof todoSchema>;

export const todoStatusSchema = z.object({ status: z.enum(['open', 'done']) });
export const todoCommentSchema = z
  .object({ body: z.string().trim().max(2000).default(''), attachmentIds })
  .refine((c) => c.body.length > 0 || c.attachmentIds.length > 0, { message: 'Write a comment or attach a photo', path: ['body'] });
export const todoTypeSchema = z.object({ name: trimmed(40).min(1, 'Enter a name') });
export const todoListQuerySchema = z.object({
  status: z.enum(['open', 'done']).optional(),
  mine: z.enum(['1', '0']).optional(),
  taskId: z.uuid().optional(),
});

/** Whether the rule falls on a day. The 31st falls on the last day of a shorter month. */
export function repeatsOn(rule: RepeatRule, iso: string) {
  if (iso > rule.until) return false;
  if (rule.kind === 'daily') return true;
  if (rule.kind === 'weekdays') return rule.days.includes(dayDate(iso).getUTCDay());
  const day = Number(iso.slice(8));
  const last = monthRange(iso.slice(0, 7)).days;
  return rule.days.some((d) => Math.min(d, last) === day);
}
/** First day on or after `from` the rule falls on; null once it has ended. */
export function nextRepeat(rule: RepeatRule, from: string): string | null {
  for (let d = from; d <= rule.until; d = addDaysIso(d, 1)) if (repeatsOn(rule, d)) return d;
  return null;
}
/** Latest day in the range the rule falls on. */
export function latestRepeat(rule: RepeatRule, from: string, to: string): string | null {
  for (let d = to < rule.until ? to : rule.until; d >= from; d = addDaysIso(d, -1)) if (repeatsOn(rule, d)) return d;
  return null;
}
/** The same day six months on (or that month's last day). */
export function sixMonthsAfter(iso: string) {
  const [y, m, d] = iso.split('-').map(Number);
  const month = new Date(Date.UTC(y, m - 1 + 6, 1)).toISOString().slice(0, 7);
  return `${month}-${String(Math.min(d, monthRange(month).days)).padStart(2, '0')}`;
}
export function repeatText(r: RepeatRule) {
  const nth = (n: number) => `${n}${n % 10 === 1 && n !== 11 ? 'st' : n % 10 === 2 && n !== 12 ? 'nd' : n % 10 === 3 && n !== 13 ? 'rd' : 'th'}`;
  if (r.kind === 'daily') return 'Every day';
  return r.kind === 'weekdays' ? `Every ${r.days.map((d) => WEEKDAY_SHORT[d]).join(', ')}` : `${r.days.map(nth).join(', ')} of each month`;
}
