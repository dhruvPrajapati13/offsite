/** Tasks: statuses, dependencies, progress of groups, forecasts, baselines and replanning. */
import { z } from 'zod';
import { taskFractions } from './boq.js';
import { optionalText, trimmed } from './schemas.js';
import { amount, attachmentIds, daysBetween, optionalId, requiredDate, round2 } from './site.js';
import { addDaysIso, dayDate, isoDay, workingDays, type DayStatusCalendar } from './team.js';

export const TASK_STATUSES = ['not_started', 'ongoing', 'on_hold', 'needs_revision', 'cancelled', 'completed'] as const;
export type TaskStatus = (typeof TASK_STATUSES)[number];
export const TASK_STATUS_LABELS: Record<TaskStatus, string> = {
  not_started: 'Not started',
  ongoing: 'Ongoing',
  on_hold: 'On hold',
  needs_revision: 'Needs revision',
  cancelled: 'Cancelled',
  completed: 'Completed',
};
/** Progress can be recorded in these; the others are paused or closed. */
export const OPEN_TASK_STATUSES: readonly TaskStatus[] = ['not_started', 'ongoing', 'needs_revision'];
export const isClosed = (s: TaskStatus) => s === 'cancelled' || s === 'completed';

export const DEPENDENCY_TYPES = ['fs', 'ss'] as const;
export type DependencyType = (typeof DEPENDENCY_TYPES)[number];
export const DEPENDENCY_LABELS: Record<DependencyType, string> = { fs: 'Finish to start', ss: 'Start to start' };

/** Levels of tasks inside tasks, the top one included. */
export const MAX_TASK_LEVELS = 5;

// ---------- Schemas ----------
const offsetDays = z.coerce.number('Enter days').int('Use whole days').min(0, 'Can’t be negative').max(365, 'At most 365 days').default(0);
export const taskDependencySchema = z.object({ taskId: z.uuid('Pick a task'), type: z.enum(DEPENDENCY_TYPES).default('fs'), offsetDays });

export const taskSchema = z
  .object({
    name: trimmed(200).min(2, 'Enter a task name'),
    parentId: optionalId,
    startDate: requiredDate,
    endDate: requiredDate,
    unit: trimmed(20).min(1).default('%'),
    plannedQty: amount(0.001, 1e9, 'the planned quantity'),
    assigneeId: optionalId,
    /** What has to finish (or start) first. */
    dependencies: z.array(taskDependencySchema).max(20, 'At most 20 links').default([]),
  })
  .refine((t) => t.endDate >= t.startDate, { message: 'End date must be on or after the start date', path: ['endDate'] })
  .refine((t) => new Set(t.dependencies.map((d) => d.taskId)).size === t.dependencies.length, { message: 'Each task can be linked once', path: ['dependencies'] });
export type TaskInput = z.input<typeof taskSchema>;

export const taskStatusSchema = z.object({
  status: z.enum(TASK_STATUSES),
  /** Actual start when work starts, actual end when it's completed. */
  date: z.union([requiredDate, z.literal('').transform(() => null), z.null()]).optional().transform((v) => v ?? null),
  comment: optionalText(1000),
});
export type TaskStatusInput = z.input<typeof taskStatusSchema>;

export const baselineSchema = z.object({ name: optionalText(100) });

export const replanSchema = z
  .object({
    saveBaseline: z.boolean().default(false),
    pushActuals: z.boolean().default(false),
    byDependencies: z.boolean().default(false),
    /** The dates shown in the preview. Applying is refused when they'd come out differently now. */
    expected: z.array(z.object({ id: z.uuid(), startDate: z.iso.date(), endDate: z.iso.date() })).max(5000).optional(),
  })
  .refine((r) => r.saveBaseline || r.pushActuals || r.byDependencies, { message: 'Pick at least one step', path: ['byDependencies'] });
export type ReplanInput = z.input<typeof replanSchema>;

export const TASK_RESOURCE_KINDS = ['material', 'labour'] as const;
export type TaskResourceKind = (typeof TASK_RESOURCE_KINDS)[number];
export const taskResourcesSchema = z.object({
  resources: z
    .array(
      z
        .object({
          kind: z.enum(TASK_RESOURCE_KINDS),
          materialId: optionalId,
          /** Labour: a trade such as Mason; empty means any worker. */
          trade: optionalText(60),
          /** For the whole task: material in its unit, labour in man-days. */
          quantity: amount(0.001, 1e9, 'a quantity'),
        })
        .refine((r) => r.kind !== 'material' || r.materialId, { message: 'Pick a material', path: ['materialId'] }),
    )
    .max(50, 'At most 50 resources'),
});
export type TaskResourcesInput = z.input<typeof taskResourcesSchema>;

export const DELAY_KINDS = ['delay', 'at_risk'] as const;
export const DELAY_KIND_LABELS: Record<(typeof DELAY_KINDS)[number], string> = { delay: 'Delay', at_risk: 'At risk' };
export const DELAY_CATEGORIES = ['weather', 'material', 'labour', 'subcontractor', 'equipment', 'design', 'client', 'other'] as const;
export type DelayCategory = (typeof DELAY_CATEGORIES)[number];
export const DELAY_CATEGORY_LABELS: Record<DelayCategory, string> = {
  weather: 'Weather',
  material: 'Material shortage',
  labour: 'Labour shortage',
  subcontractor: 'Subcontractor delay',
  equipment: 'Equipment breakdown',
  design: 'Design change',
  client: 'Client approval',
  other: 'Other',
};
export const delayLogSchema = z.object({
  kind: z.enum(DELAY_KINDS).default('delay'),
  category: z.enum(DELAY_CATEGORIES, 'Pick a reason'),
  date: requiredDate,
  days: z.coerce.number('Enter days').int('Use whole days').min(0, 'Can’t be negative').max(1000, 'At most 1000 days'),
  reason: trimmed(1000).min(2, 'Say what happened'),
  attachmentIds,
});
export type DelayLogInput = z.input<typeof delayLogSchema>;

// ---------- Working days ----------
const everyDay = (cal: DayStatusCalendar) => (new Set(cal.weekOffDays).size >= 7 ? { ...cal, weekOffDays: [] } : cal);
const isWorking = (iso: string, cal: DayStatusCalendar) => !cal.holidays.has(iso) && !cal.weekOffDays.includes(dayDate(iso).getUTCDay());

/** The working day `n` working days after `from`; with 0, `from` itself or the next working day. */
export function addWorkingDays(from: string, n: number, calendar: DayStatusCalendar): string {
  const cal = everyDay(calendar);
  let d = from;
  while (!isWorking(d, cal)) d = addDaysIso(d, 1);
  for (let left = n; left > 0; left--) {
    d = addDaysIso(d, 1);
    while (!isWorking(d, cal)) d = addDaysIso(d, 1);
  }
  return d;
}
/** Working days a task takes; at least 1, also when all its days are off. */
export const workingDuration = (start: string, end: string, cal: DayStatusCalendar) => Math.max(1, workingDays(start, end, everyDay(cal)).length);
export const endAfter = (start: string, days: number, cal: DayStatusCalendar) => addWorkingDays(start, Math.max(1, days) - 1, cal);

/** When a task will finish at the pace so far: working days since it started ÷ the part done. */
export function forecastEnd(t: { status: TaskStatus; actualStart: string | null; progress: number }, today: string, cal: DayStatusCalendar): string | null {
  if (t.status !== 'ongoing' || !t.actualStart || t.progress <= 0 || t.progress >= 100) return null;
  const total = Math.ceil(round2(workingDuration(t.actualStart, today, cal) / (t.progress / 100)));
  const end = endAfter(t.actualStart, total, cal);
  return end < today ? today : end;
}

// ---------- Groups ----------
export interface TreeTask {
  id: string;
  parentId: string | null;
  startDate: Date;
  endDate: Date;
  plannedQty: number;
  doneQty: number;
  status: TaskStatus;
  actualStart: Date | null;
  actualEnd: Date | null;
}
export interface TaskRollup {
  isGroup: boolean;
  /** 1 for a top-level task. */
  level: number;
  startDate: string;
  endDate: string;
  actualStart: string | null;
  actualEnd: string | null;
  progress: number;
  status: TaskStatus;
  /** Days past the planned end, while there is work left. */
  delayDays: number;
}

const least = (days: (string | null)[]) => days.reduce<string | null>((a, b) => (a && b ? (a < b ? a : b) : a ?? b), null);
const most = (days: (string | null)[]) => days.reduce<string | null>((a, b) => (a && b ? (a > b ? a : b) : a ?? b), null);

/** Dates, progress and status of every task. A group's come from the tasks under it, leaving out cancelled ones. */
export function rollUpTasks(tasks: TreeTask[], today: string): Map<string, TaskRollup> {
  const children = childrenOf(tasks);
  const fractions = taskFractions(tasks);
  const out = new Map<string, TaskRollup>();
  const visit = (t: TreeTask, level: number): TaskRollup => {
    const all = (children.get(t.id) ?? []).map((c) => visit(c, level + 1));
    const progress = round2((fractions.get(t.id) ?? 0) * 100);
    let r: Omit<TaskRollup, 'delayDays'>;
    if (all.length) {
      const live = all.filter((k) => k.status !== 'cancelled');
      const kids = live.length ? live : all;
      const has = (s: TaskStatus) => kids.some((k) => k.status === s);
      const status: TaskStatus = !live.length
        ? 'cancelled'
        : kids.every((k) => k.status === 'completed')
          ? 'completed'
          : has('needs_revision') ? 'needs_revision'
            : has('ongoing') || has('completed') ? 'ongoing'
              : has('on_hold') ? 'on_hold' : 'not_started';
      r = {
        isGroup: true,
        level,
        startDate: least(kids.map((k) => k.startDate))!,
        endDate: most(kids.map((k) => k.endDate))!,
        actualStart: least(kids.map((k) => k.actualStart)),
        actualEnd: status === 'completed' ? most(kids.map((k) => k.actualEnd)) : null,
        progress,
        status,
      };
    } else {
      r = {
        isGroup: false,
        level,
        startDate: isoDay(t.startDate),
        endDate: isoDay(t.endDate),
        actualStart: t.actualStart ? isoDay(t.actualStart) : null,
        actualEnd: t.actualEnd ? isoDay(t.actualEnd) : null,
        progress,
        status: t.status,
      };
    }
    const late = !isClosed(r.status) && progress < 100 && today > r.endDate;
    const full = { ...r, delayDays: late ? daysBetween(dayDate(r.endDate), dayDate(today)) : 0 };
    out.set(t.id, full);
    return full;
  };
  const ids = new Set(tasks.map((t) => t.id));
  for (const t of tasks) if (!t.parentId || !ids.has(t.parentId)) visit(t, 1);
  return out;
}

const childrenOf = <T extends { id: string; parentId: string | null }>(tasks: T[]) => {
  const map = new Map<string, T[]>();
  for (const t of tasks) if (t.parentId) map.set(t.parentId, [...(map.get(t.parentId) ?? []), t]);
  return map;
};

/** Tasks with each followed by the ones inside it. */
export function inTreeOrder<T extends { id: string; parentId: string | null }>(tasks: T[]): T[] {
  const children = childrenOf(tasks);
  const ids = new Set(tasks.map((t) => t.id));
  const out: T[] = [];
  const add = (t: T) => {
    out.push(t);
    children.get(t.id)?.forEach(add);
  };
  for (const t of tasks) if (!t.parentId || !ids.has(t.parentId)) add(t);
  return out;
}

/** Counts of the tasks that hold work (groups left out), and how many of them are late. */
export function countTasks(rows: Iterable<TaskRollup>) {
  const c = { total: 0, completed: 0, ongoing: 0, notStarted: 0, onHold: 0, needsRevision: 0, cancelled: 0, delayed: 0 };
  const key = { completed: 'completed', ongoing: 'ongoing', not_started: 'notStarted', on_hold: 'onHold', needs_revision: 'needsRevision', cancelled: 'cancelled' } as const;
  for (const r of rows) {
    if (r.isGroup) continue;
    c[key[r.status]]++;
    if (r.status !== 'cancelled') c.total++;
    if (r.delayDays > 0) c.delayed++;
  }
  return c;
}
export type TaskCounts = ReturnType<typeof countTasks>;

// ---------- Dependencies and replanning ----------
export interface TaskLink {
  /** The task that waits. */
  taskId: string;
  dependsOnId: string;
  type: DependencyType;
  offsetDays: number;
}
export interface PlanTask {
  id: string;
  parentId: string | null;
  startDate: string;
  endDate: string;
  status: TaskStatus;
  actualStart: string | null;
  actualEnd: string | null;
}

/** First day the link allows the waiting task to start. */
export const earliestStart = (link: Pick<TaskLink, 'type' | 'offsetDays'>, before: { startDate: string; endDate: string }, cal: DayStatusCalendar) =>
  link.type === 'ss' ? addWorkingDays(before.startDate, link.offsetDays, cal) : addWorkingDays(addDaysIso(before.endDate, 1), link.offsetDays, cal);

/** Each task that holds work with what it waits for: its own links, and those of the groups it is in. */
function expandLinks(tasks: Pick<PlanTask, 'id' | 'parentId'>[], links: TaskLink[]) {
  const byId = new Map(tasks.map((t) => [t.id, t]));
  const children = childrenOf(tasks);
  const own = new Map<string, TaskLink[]>();
  for (const l of links) if (byId.has(l.taskId) && byId.has(l.dependsOnId)) own.set(l.taskId, [...(own.get(l.taskId) ?? []), l]);
  const leavesUnder = (id: string): string[] => {
    const kids = children.get(id);
    return kids ? kids.flatMap((k) => leavesUnder(k.id)) : [id];
  };
  const out = new Map<string, { link: TaskLink; inherited: boolean; leaves: string[] }[]>();
  for (const t of tasks) {
    if (children.has(t.id)) continue;
    const waits: { link: TaskLink; inherited: boolean; leaves: string[] }[] = [];
    for (let at: Pick<PlanTask, 'id' | 'parentId'> | undefined = t; at; at = at.parentId ? byId.get(at.parentId) : undefined) {
      for (const link of own.get(at.id) ?? []) waits.push({ link, inherited: at.id !== t.id, leaves: leavesUnder(link.dependsOnId) });
    }
    out.set(t.id, waits);
  }
  return out;
}

/** Work order for the tasks, each after those it waits for; null when the links go round in a loop. */
function order(waits: ReturnType<typeof expandLinks>): string[] | null {
  const done = new Set<string>();
  const open = new Set<string>();
  const out: string[] = [];
  const visit = (id: string): boolean => {
    if (done.has(id)) return true;
    if (open.has(id)) return false;
    open.add(id);
    for (const w of waits.get(id) ?? []) for (const leaf of w.leaves) if (!visit(leaf)) return false;
    open.delete(id);
    done.add(id);
    out.push(id);
    return true;
  };
  for (const id of waits.keys()) if (!visit(id)) return null;
  return out;
}

/** True when some task would end up waiting for itself (also through the groups they are in). */
export const hasLoop = (tasks: Pick<PlanTask, 'id' | 'parentId'>[], links: TaskLink[]) => order(expandLinks(tasks, links)) === null;

/**
 * New dates for the tasks that would move.
 * - pushActuals: the planned dates become the actual ones (start for work under way, both for completed work).
 * - byDependencies: tasks not started yet move to the first day their links allow, keeping their working days. They
 *   aren't moved into the past. A link on a group only pushes the tasks in it later.
 */
export function replan(tasks: PlanTask[], links: TaskLink[], cal: DayStatusCalendar, today: string, steps: { pushActuals: boolean; byDependencies: boolean }) {
  const waits = expandLinks(tasks, links);
  const byId = new Map(tasks.map((t) => [t.id, t]));
  const dates = new Map(tasks.map((t) => [t.id, { startDate: t.startDate, endDate: t.endDate }]));
  if (steps.pushActuals) {
    for (const id of waits.keys()) {
      const t = byId.get(id)!;
      if (!t.actualStart || t.status === 'cancelled') continue;
      const keep = workingDuration(t.startDate, t.endDate, cal);
      const endDate = t.status === 'completed' && t.actualEnd ? t.actualEnd : t.endDate >= t.actualStart ? t.endDate : endAfter(t.actualStart, keep, cal);
      dates.set(id, { startDate: t.actualStart, endDate });
    }
  }
  if (steps.byDependencies) {
    for (const id of order(waits) ?? []) {
      const t = byId.get(id)!;
      if (t.actualStart || isClosed(t.status)) continue;
      const now = dates.get(id)!;
      let own: string | null = null;
      let pushed: string | null = null;
      for (const w of waits.get(id)!) {
        const live = w.leaves.map((l) => byId.get(l)!).filter((l) => l.status !== 'cancelled').map((l) => dates.get(l.id)!);
        if (!live.length) continue;
        const from = earliestStart(w.link, { startDate: least(live.map((d) => d.startDate))!, endDate: most(live.map((d) => d.endDate))! }, cal);
        if (w.inherited) pushed = most([pushed, from]);
        else own = most([own, from]);
      }
      if (!own && !pushed) continue;
      // Without a link of its own a task only moves later; with one, it moves up too, but not into the past.
      const floor = own ? (now.startDate < today ? now.startDate : today) : now.startDate;
      const wanted = most([own, pushed, floor])!;
      const startDate = wanted === now.startDate ? wanted : addWorkingDays(wanted, 0, cal);
      if (startDate === now.startDate) continue;
      dates.set(id, { startDate, endDate: endAfter(startDate, workingDuration(now.startDate, now.endDate, cal), cal) });
    }
  }
  return [...waits.keys()]
    .map((id) => ({ id, from: { startDate: byId.get(id)!.startDate, endDate: byId.get(id)!.endDate }, to: dates.get(id)! }))
    .filter((c) => c.from.startDate !== c.to.startDate || c.from.endDate !== c.to.endDate);
}

/** Planned resource against what was used. `expected` grows with the work done. */
export function resourceUse(planned: number, progress: number, actual: number) {
  const expected = Math.round(planned * Math.min(100, progress) * 10) / 1000;
  return { planned, expected, actual, variance: Math.round((expected - actual) * 1000) / 1000 };
}
