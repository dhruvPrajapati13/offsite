/** Progress, task and to-do reports (project "view"). */
import { DELAY_CATEGORY_LABELS, DELAY_KIND_LABELS, inTreeOrder, rollUpTasks, round2, TASK_STATUS_LABELS, type DelayCategory } from '@offsite/shared';
import { todayIso } from '../../common/today.js';
import { treeTask } from '../../tasks/tasks.service.js';
import { iso, type ReportContext, type ReportDef } from '../registry.js';

const PROJECT = [{ module: 'project' as const, action: 'view' as const }];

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

/** Tasks with progress and status, worked out the same way as in the Tasks tab (groups roll up the tasks in them). */
async function taskViews(ctx: ReportContext) {
  const rows = await ctx.prisma.task.findMany({
    where: { projectId: { in: ctx.projectIds }, deletedAt: null },
    select: {
      id: true, projectId: true, parentId: true, name: true, unit: true, assigneeId: true, status: true,
      startDate: true, endDate: true, actualStart: true, actualEnd: true, plannedQty: true, doneQty: true,
    },
    orderBy: [{ project: { name: 'asc' } }, { projectId: 'asc' }, { sort: 'asc' }, { startDate: 'asc' }],
  });
  const [names, projects] = await Promise.all([
    memberNames(ctx, rows.map((r) => r.assigneeId)),
    ctx.prisma.project.findMany({ where: { id: { in: ctx.projectIds } }, select: { id: true, name: true } }),
  ]);
  const projectName = new Map(projects.map((p) => [p.id, p.name]));
  const byId = new Map(rows.map((r) => [r.id, r]));
  const rolled = rollUpTasks(rows.map(treeTask), todayIso());
  return inTreeOrder(rows).map((t) => {
    const r = rolled.get(t.id)!;
    return {
      id: t.id,
      isGroup: r.isGroup,
      project: projectName.get(t.projectId)!,
      task: `${'  '.repeat(r.level - 1)}${t.name}`,
      group: t.parentId ? byId.get(t.parentId)?.name ?? null : null,
      assignee: t.assigneeId ? names.get(t.assigneeId) ?? null : null,
      start: r.startDate,
      end: r.endDate,
      actualStart: r.actualStart,
      actualEnd: r.actualEnd,
      planned: r.isGroup ? null : Number(t.plannedQty),
      done: r.isGroup ? null : Number(t.doneQty),
      unit: r.isGroup ? null : t.unit,
      progress: r.progress,
      status: TASK_STATUS_LABELS[r.status],
      delayDays: r.delayDays,
    };
  });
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
        { key: 'actualStart', label: 'Started', type: 'date' },
        { key: 'actualEnd', label: 'Finished', type: 'date' },
        { key: 'planned', label: 'Planned', type: 'number' },
        { key: 'done', label: 'Done', type: 'number' },
        { key: 'unit', label: 'Unit', type: 'text' },
        { key: 'progress', label: 'Progress', type: 'percent' },
        { key: 'status', label: 'Status', type: 'text' },
        { key: 'delayDays', label: 'Days late', type: 'number' },
      ],
      rows: tasks.map(({ id: _id, isGroup: _g, group: _p, ...r }) => r),
      notes: ['Groups show the duration-weighted progress of their sub-tasks (indented below them), leaving out cancelled ones.'],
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

const delayLog: ReportDef = {
  key: 'delay-log',
  group: 'progress',
  title: 'Delay log',
  description: 'Delays and risks recorded on tasks, with the reason and the days lost.',
  filters: ['dateRange', 'project'],
  defaultRange: 'fy',
  needs: PROJECT,
  async run(ctx) {
    const rows = await ctx.prisma.taskDelay.findMany({
      where: { date: ctx.dateWhere, task: { projectId: { in: ctx.projectIds }, deletedAt: null } },
      include: { task: { select: { name: true, project: { select: { name: true } } } } },
      orderBy: [{ date: 'asc' }, { createdAt: 'asc' }],
      take: 10000,
    });
    const names = await userNames(ctx, rows.map((r) => r.createdById));
    return {
      columns: [
        { key: 'date', label: 'Date', type: 'date' },
        { key: 'project', label: 'Project', type: 'text' },
        { key: 'task', label: 'Task', type: 'text' },
        { key: 'kind', label: 'Type', type: 'text' },
        { key: 'category', label: 'Cause', type: 'text' },
        { key: 'days', label: 'Days', type: 'number' },
        { key: 'reason', label: 'What happened', type: 'text' },
        { key: 'by', label: 'Recorded by', type: 'text' },
      ],
      rows: rows.map((r) => ({
        date: iso(r.date),
        project: r.task.project.name,
        task: r.task.name,
        kind: DELAY_KIND_LABELS[r.kind],
        category: DELAY_CATEGORY_LABELS[r.category as DelayCategory] ?? r.category,
        days: r.days,
        reason: r.reason,
        by: names.get(r.createdById) ?? null,
      })),
      notes: ['Days are what was expected when each entry was made. They don’t change the schedule by themselves.'],
    };
  },
};

export const PROGRESS_REPORTS: ReportDef[] = [dailyProgress, taskReport, measurementBook, taskDelay, delayLog];
