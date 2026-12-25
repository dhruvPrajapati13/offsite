import { describe, expect, it } from 'vitest';
import { addWorkingDays, countTasks, earliestStart, endAfter, forecastEnd, hasLoop, latestRepeat, nextRepeat, replan, resourceUse, rollUpTasks, sixMonthsAfter, workingDuration, type PlanTask, type TaskLink, type TaskStatus, type TreeTask } from '@offsite/shared';

const everyday = { holidays: new Set<string>(), weekOffDays: [] };
/** Sundays off, and Monday 28 Dec 2026. */
const cal = { holidays: new Set(['2026-12-28']), weekOffDays: [0] };
const t = (id: string, startDate: string, endDate: string, more: Partial<PlanTask> = {}): PlanTask => ({ id, parentId: null, startDate, endDate, status: 'not_started', actualStart: null, actualEnd: null, ...more });
const link = (taskId: string, dependsOnId: string, more: Partial<TaskLink> = {}): TaskLink => ({ taskId, dependsOnId, type: 'fs', offsetDays: 0, ...more });
const deps = { pushActuals: false, byDependencies: true };

describe('working days', () => {
  it('skips weekly offs and holidays', () => {
    expect(addWorkingDays('2026-12-26', 1, cal)).toBe('2026-12-29');
    expect(addWorkingDays('2026-12-27', 0, cal)).toBe('2026-12-29');
    expect(workingDuration('2026-12-25', '2026-12-29', cal)).toBe(3);
    expect(endAfter('2026-12-25', 3, cal)).toBe('2026-12-29');
    // A company with every day off still gets a schedule.
    expect(addWorkingDays('2026-12-26', 2, { holidays: new Set(), weekOffDays: [0, 1, 2, 3, 4, 5, 6] })).toBe('2026-12-28');
  });
  it('matches the Onsite examples: next day after a finish, and the 28 Dec forecast', () => {
    expect(earliestStart({ type: 'fs', offsetDays: 0 }, { startDate: '2026-12-25', endDate: '2026-12-26' }, everyday)).toBe('2026-12-27');
    expect(forecastEnd({ status: 'ongoing', actualStart: '2026-12-25', progress: 25 }, '2026-12-25', everyday)).toBe('2026-12-28');
    expect(resourceUse(10, 25, 1)).toEqual({ planned: 10, expected: 2.5, actual: 1, variance: 1.5 });
  });
});

describe('replan', () => {
  it('moves a chain on, keeping working days', () => {
    const tasks = [t('a', '2026-12-24', '2026-12-26'), t('b', '2026-12-25', '2026-12-26'), t('c', '2026-12-25', '2026-12-25')];
    const out = replan(tasks, [link('b', 'a'), link('c', 'b', { offsetDays: 1 })], cal, '2026-12-20', deps);
    expect(out.map((c) => [c.id, c.to.startDate, c.to.endDate])).toEqual([['b', '2026-12-29', '2026-12-30'], ['c', '2027-01-01', '2027-01-01']]);
  });
  it('leaves started, cancelled and unlinked work alone, and ignores cancelled predecessors', () => {
    const tasks = [
      t('a', '2026-12-24', '2026-12-30'),
      t('started', '2026-12-25', '2026-12-26', { status: 'ongoing', actualStart: '2026-12-25' }),
      t('off', '2026-12-25', '2026-12-26', { status: 'cancelled' }),
      t('free', '2026-12-25', '2026-12-26'),
      t('after', '2026-12-25', '2026-12-26'),
    ];
    expect(replan(tasks, [link('started', 'a'), link('off', 'a'), link('after', 'off')], cal, '2026-12-20', deps)).toEqual([]);
  });
  it('pulls a task up when the one before finishes early, but not into the past', () => {
    const tasks = [t('a', '2026-12-01', '2026-12-02', { status: 'completed', actualStart: '2026-12-01', actualEnd: '2026-12-02' }), t('b', '2027-01-20', '2027-01-20')];
    expect(replan(tasks, [link('b', 'a')], everyday, '2026-12-25', deps)[0].to.startDate).toBe('2026-12-25');
    tasks[1] = t('b', '2026-12-10', '2026-12-10');
    expect(replan(tasks, [link('b', 'a')], everyday, '2026-12-25', deps)).toEqual([]);
  });
  it('pushes actual dates into the plan', () => {
    const tasks = [
      t('done', '2026-12-01', '2026-12-05', { status: 'completed', actualStart: '2026-12-02', actualEnd: '2026-12-09' }),
      t('late', '2026-12-01', '2026-12-02', { status: 'ongoing', actualStart: '2026-12-10' }),
      t('next', '2026-12-06', '2026-12-06'),
    ];
    const out = replan(tasks, [link('next', 'done')], everyday, '2026-12-05', { pushActuals: true, byDependencies: true });
    expect(out.map((c) => [c.id, c.to.startDate, c.to.endDate])).toEqual([['done', '2026-12-02', '2026-12-09'], ['late', '2026-12-10', '2026-12-11'], ['next', '2026-12-10', '2026-12-10']]);
  });
  it('follows links between groups, and finds loops through them', () => {
    const tasks = [t('g1', '2026-12-01', '2026-12-01'), t('a', '2026-12-01', '2026-12-10', { parentId: 'g1' }), t('g2', '2026-12-05', '2026-12-05'), t('b', '2026-12-05', '2026-12-06', { parentId: 'g2' }), t('late', '2027-01-05', '2027-01-06', { parentId: 'g2' })];
    expect(replan(tasks, [link('g2', 'g1')], everyday, '2026-12-01', deps).map((c) => [c.id, c.to.startDate])).toEqual([['b', '2026-12-11']]);
    expect(hasLoop(tasks, [link('g2', 'g1')])).toBe(false);
    expect(hasLoop(tasks, [link('g2', 'g1'), link('a', 'b')])).toBe(true);
    expect(hasLoop(tasks, [link('a', 'g1')])).toBe(true);
  });
});

describe('groups', () => {
  const tree = (id: string, parentId: string | null, days: number, doneQty: number, status: TaskStatus): TreeTask => ({ id, parentId, startDate: new Date('2026-12-01'), endDate: new Date(Date.UTC(2026, 11, days)), plannedQty: 100, doneQty, status, actualStart: null, actualEnd: null });
  it('weighs tasks by duration and leaves cancelled ones out, at every level', () => {
    const rows = [tree('g', null, 1, 0, 'not_started'), tree('s', 'g', 1, 0, 'not_started'), tree('a', 's', 1, 100, 'ongoing'), tree('b', 's', 3, 0, 'not_started'), tree('x', 'g', 30, 0, 'cancelled')];
    const r = rollUpTasks(rows, '2026-12-02');
    // Onsite's example: one day of four done.
    expect(r.get('g')).toMatchObject({ progress: 25, status: 'ongoing', endDate: '2026-12-03', level: 1, delayDays: 0 });
    expect(r.get('a')).toMatchObject({ level: 3, delayDays: 0 });
    expect(countTasks(r.values())).toMatchObject({ total: 2, cancelled: 1, ongoing: 1, notStarted: 1, delayed: 0 });
    const all = rollUpTasks([tree('g', null, 1, 0, 'not_started'), tree('x', 'g', 3, 50, 'cancelled')], '2027-01-01');
    expect(all.get('g')).toMatchObject({ status: 'cancelled', progress: 0, delayDays: 0 });
  });
});

describe('to-do repeats', () => {
  it('finds the days', () => {
    const month = { kind: 'month_days' as const, days: [5, 31], until: '2027-03-31' };
    expect(nextRepeat(month, '2027-02-06')).toBe('2027-02-28');
    expect(latestRepeat(month, '2027-01-01', '2027-02-10')).toBe('2027-02-05');
    expect(nextRepeat({ kind: 'weekdays', days: [1], until: '2026-12-27' }, '2026-12-25')).toBeNull();
    expect(sixMonthsAfter('2026-12-25')).toBe('2027-06-25');
    expect(sixMonthsAfter('2026-08-31')).toBe('2027-02-28');
  });
});
