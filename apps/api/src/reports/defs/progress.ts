/** Progress, task and to-do reports (project "view"). */
import { daysBetween, PRIORITY_LABELS, round2 } from '@offsite/shared';
import { iso, type ReportContext, type ReportDef } from '../registry.js';

const PROJECT = [{ module: 'project' as const, action: 'view' as const }];

/** Today as a date-only value (UTC midnight of the local date), like the task module. */
function today() {
  const d = new Date();
  return new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()));
}

async function userNames(ctx: ReportContext, ids: (string | null)[]) {
  const unique = [...new Set(ids.filter(Boolean))] as string[];
  const users = await ctx.prisma.user.findMany({ where: { id: { in: unique } }, select: { id: true, name: true } });
  return new Map(users.map((u) => [u.id, u.name]));
}

async function memberNames(ctx: ReportContext, ids: (string | null)[]) {
  const unique = [...new Set(ids.filter(Boolean))] as string[];
  const rows = await ctx.prisma.companyMember.findMany({ where: { id: { in: unique } }, select: { id: true, user: { select: { name: true } } } });
  return new Map(rows.map((m) => [m.id, m.user.name]));
}

async function photoCounts(ctx: ReportContext, ownerIds: string[]) {
  if (!ownerIds.length) return new Map<string, number>();
  const rows = await ctx.prisma.fileObject.groupBy({ by: ['ownerId'], where: { ownerType: 'task_progress', ownerId: { in: ownerIds }, deletedAt: null }, _count: { _all: true } });
  return new Map(rows.map((r) => [r.ownerId!, r._count._all]));
}

const dailyProgress: ReportDef = {
  key: 'daily-progress',
  group: 'progress',
  title: 'Daily progress report (DPR)',
  description: 'Work recorded on site each day: task, quantity, notes, who recorded it and photos.',
  filters: ['dateRange', 'project'],
  defaultRange: 'last7',
  needs: PROJECT,
  async run(ctx) {
    const entries = await ctx.prisma.taskProgress.findMany({
      where: { date: ctx.dateWhere, task: { projectId: { in: ctx.projectIds }, deletedAt: null } },
      include: { task: { select: { name: true, unit: true, project: { select: { name: true } } } } },
      orderBy: [{ date: 'asc' }, { createdAt: 'asc' }],
      take: 10000,
    });
    const [names, photos] = await Promise.all([userNames(ctx, entries.map((e) => e.createdById)), photoCounts(ctx, entries.map((e) => e.id))]);
    return {
      columns: [
        { key: 'date', label: 'Date', type: 'date' },
        { key: 'project', label: 'Project', type: 'text' },
        { key: 'task', label: 'Task', type: 'text' },
        { key: 'quantity', label: 'Quantity', type: 'number' },
        { key: 'unit', label: 'Unit', type: 'text' },
        { key: 'note', label: 'Note', type: 'text' },
        { key: 'by', label: 'Recorded by', type: 'text' },
        { key: 'photos', label: 'Photos', type: 'number', total: true },
      ],
      rows: entries.map((e) => ({
        date: iso(e.date),
        project: e.task.project.name,
        task: e.task.name,
        quantity: Number(e.quantity),
        unit: e.task.unit,
        note: e.note,
        by: names.get(e.createdById) ?? null,
        photos: photos.get(e.id) ?? 0,
      })),
    };
  },
};

type TaskRow = { id: string; parentId: string | null; name: string; startDate: Date; endDate: Date; unit: string; plannedQty: unknown; doneQty: unknown; assigneeId: string | null; project: { name: string } };
const duration = (t: { startDate: Date; endDate: Date }) => Math.max(1, daysBetween(t.startDate, t.endDate) + 1);
const fraction = (t: TaskRow) => Math.min(1, Number(t.doneQty) / Math.max(Number(t.plannedQty), 1e-9));

/** Tasks with progress and status, computed the same way as the Tasks tab (groups roll up their sub-tasks). */
async function taskViews(ctx: ReportContext) {
  const rows = (await ctx.prisma.task.findMany({
    where: { projectId: { in: ctx.projectIds }, deletedAt: null },
    include: { project: { select: { name: true } } },
    orderBy: [{ project: { name: 'asc' } }, { sort: 'asc' }, { startDate: 'asc' }],
  })) as TaskRow[];
  const children = new Map<string, TaskRow[]>();
  for (const r of rows) if (r.parentId) children.set(r.parentId, [...(children.get(r.parentId) ?? []), r]);
  const names = await memberNames(ctx, rows.map((r) => r.assigneeId));
  const now = today();
  const view = (t: TaskRow) => {
    const kids = children.get(t.id) ?? [];
    const isGroup = kids.length > 0;
    const start = isGroup ? new Date(Math.min(...kids.map((k) => k.startDate.getTime()))) : t.startDate;
    const end = isGroup ? new Date(Math.max(...kids.map((k) => k.endDate.getTime()))) : t.endDate;
    const progress = round2(
      (isGroup ? kids.reduce((s, k) => s + duration(k) * fraction(k), 0) / kids.reduce((s, k) => s + duration(k), 0) : fraction(t)) * 100,
    );
    const delayDays = progress < 100 && now > end ? daysBetween(end, now) : 0;
    return {
      id: t.id,
      isGroup,
      project: t.project.name,
      task: t.parentId ? `  ${t.name}` : t.name,
      group: t.parentId ? rows.find((r) => r.id === t.parentId)?.name ?? null : null,
      assignee: t.assigneeId ? names.get(t.assigneeId) ?? null : null,
      start: iso(start),
      end: iso(end),
      planned: isGroup ? null : Number(t.plannedQty),
      done: isGroup ? null : Number(t.doneQty),
      unit: isGroup ? null : t.unit,
      progress,
      status: progress >= 100 ? 'Completed' : delayDays > 0 ? 'Delayed' : progress > 0 ? 'In progress' : 'Not started',
      delayDays,
    };
  };
  const ordered: ReturnType<typeof view>[] = [];
  for (const r of rows.filter((r) => !r.parentId)) {
    ordered.push(view(r));
    for (const c of children.get(r.id) ?? []) ordered.push(view(c));
  }
  return ordered;
}

const taskReport: ReportDef = {
  key: 'task-report',
  group: 'progress',
  title: 'Task report',
  description: 'Every task with dates, assignee, planned and done quantity, progress and status.',
  filters: ['project'],
  needs: PROJECT,
  async run(ctx) {
    const tasks = await taskViews(ctx);
    return {
      columns: [
        { key: 'project', label: 'Project', type: 'text' },
        { key: 'task', label: 'Task', type: 'text' },
        { key: 'assignee', label: 'Assigned to', type: 'text' },
        { key: 'start', label: 'Start', type: 'date' },
        { key: 'end', label: 'End', type: 'date' },
        { key: 'planned', label: 'Planned', type: 'number' },
        { key: 'done', label: 'Done', type: 'number' },
        { key: 'unit', label: 'Unit', type: 'text' },
        { key: 'progress', label: 'Progress', type: 'percent' },
        { key: 'status', label: 'Status', type: 'text' },
      ],
      rows: tasks.map(({ id: _id, isGroup: _g, group: _p, delayDays: _d, ...r }) => r),
      notes: ['Groups show the duration-weighted progress of their sub-tasks (indented below them).'],
    };
  },
};

const measurementBook: ReportDef = {
  key: 'measurement-book',
  group: 'progress',
  title: 'Task measurement book',
  description: 'Quantities recorded against each task, entry by entry, with the running total.',
  filters: ['dateRange', 'project'],
  defaultRange: 'fy',
  needs: PROJECT,
  async run(ctx) {
    const entries = await ctx.prisma.taskProgress.findMany({
      where: { task: { projectId: { in: ctx.projectIds }, deletedAt: null }, date: { lte: ctx.dateWhere.lte } },
      include: { task: { select: { id: true, name: true, unit: true, plannedQty: true, project: { select: { name: true } } } } },
      orderBy: [{ task: { project: { name: 'asc' } } }, { task: { sort: 'asc' } }, { date: 'asc' }, { createdAt: 'asc' }],
      take: 20000,
    });
    const names = await userNames(ctx, entries.map((e) => e.createdById));
    const running = new Map<string, number>();
    const rows = [];
    for (const e of entries) {
      const total = round2((running.get(e.task.id) ?? 0) + Number(e.quantity));
      running.set(e.task.id, total);
      if (e.date < ctx.dateWhere.gte) continue; // earlier entries only feed the running total
      const planned = Number(e.task.plannedQty);
      rows.push({
        project: e.task.project.name,
        task: e.task.name,
        date: iso(e.date),
        quantity: Number(e.quantity),
        cumulative: total,
        planned,
        unit: e.task.unit,
        complete: planned ? round2(Math.min(100, (total / planned) * 100)) : null,
        note: e.note,
        by: names.get(e.createdById) ?? null,
      });
    }
    return {
      columns: [
        { key: 'project', label: 'Project', type: 'text' },
        { key: 'task', label: 'Task', type: 'text' },
        { key: 'date', label: 'Date', type: 'date' },
        { key: 'quantity', label: 'Quantity', type: 'number' },
        { key: 'cumulative', label: 'To date', type: 'number' },
        { key: 'planned', label: 'Planned', type: 'number' },
        { key: 'unit', label: 'Unit', type: 'text' },
        { key: 'complete', label: 'Complete', type: 'percent' },
        { key: 'note', label: 'Note', type: 'text' },
        { key: 'by', label: 'Recorded by', type: 'text' },
      ],
      rows,
      notes: ['“To date” includes entries before the start of the period.'],
    };
  },
};

const taskDelay: ReportDef = {
  key: 'task-delay',
  group: 'progress',
  title: 'Task delay report',
  description: 'Tasks past their end date and not finished, longest delay first.',
  filters: ['project'],
  needs: PROJECT,
  async run(ctx) {
    const tasks = (await taskViews(ctx)).filter((t) => !t.isGroup && t.delayDays > 0).sort((a, b) => b.delayDays - a.delayDays);
    return {
      columns: [
        { key: 'project', label: 'Project', type: 'text' },
        { key: 'task', label: 'Task', type: 'text' },
        { key: 'group', label: 'Group', type: 'text' },
        { key: 'assignee', label: 'Assigned to', type: 'text' },
        { key: 'end', label: 'Was due', type: 'date' },
        { key: 'progress', label: 'Progress', type: 'percent' },
        { key: 'delayDays', label: 'Days late', type: 'number' },
      ],
      rows: tasks.map((t) => ({ project: t.project, task: t.task.trim(), group: t.group, assignee: t.assignee, end: t.end, progress: t.progress, delayDays: t.delayDays })),
    };
  },
};

const todoReport: ReportDef = {
  key: 'todo-report',
  group: 'progress',
  title: 'To-do report',
  description: 'To-dos raised in the period with assignee, priority, due date and status.',
  filters: ['dateRange', 'project'],
  defaultRange: 'month',
  needs: PROJECT,
  async run(ctx) {
    const todos = await ctx.prisma.todo.findMany({
      where: { projectId: { in: ctx.projectIds }, deletedAt: null, createdAt: { gte: ctx.dateWhere.gte, lt: new Date(ctx.dateWhere.lte.getTime() + 86_400_000) } },
      include: { project: { select: { name: true } } },
      orderBy: { createdAt: 'asc' },
      take: 10000,
    });
    const [assignees, users] = await Promise.all([memberNames(ctx, todos.map((t) => t.assigneeId)), userNames(ctx, todos.map((t) => t.createdById))]);
    const todayIso = iso(today())!;
    return {
      columns: [
        { key: 'created', label: 'Raised', type: 'date' },
        { key: 'project', label: 'Project', type: 'text' },
        { key: 'title', label: 'To-do', type: 'text' },
        { key: 'priority', label: 'Priority', type: 'text' },
        { key: 'assignee', label: 'Assigned to', type: 'text' },
        { key: 'raisedBy', label: 'Raised by', type: 'text' },
        { key: 'due', label: 'Due', type: 'date' },
        { key: 'status', label: 'Status', type: 'text' },
        { key: 'completed', label: 'Done on', type: 'date' },
      ],
      rows: todos.map((t) => {
        const due = iso(t.dueDate);
        return {
          created: iso(t.createdAt),
          project: t.project.name,
          title: t.title,
          priority: PRIORITY_LABELS[t.priority],
          assignee: t.assigneeId ? assignees.get(t.assigneeId) ?? null : null,
          raisedBy: t.createdById ? users.get(t.createdById) ?? null : null,
          due,
          status: t.status === 'done' ? 'Done' : due && due < todayIso ? 'Overdue' : 'Open',
          completed: iso(t.completedAt),
        };
      }),
    };
  },
};

export const PROGRESS_REPORTS: ReportDef[] = [dailyProgress, taskReport, measurementBook, taskDelay, todoReport];
