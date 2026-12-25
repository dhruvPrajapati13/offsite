"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import type { DayStatusCalendar } from "@offsite/shared";
import { formatDate } from "@/lib/format";
import { cn } from "@/lib/utils";
import { segItem, segTrack } from "@/components/ui/misc";
import { linkText, todayIso, type Task } from "./api";

const ROW_H = 40;
const HEAD_H = 48;
const DAY_MS = 86_400_000;
const SCALES = { day: 30, week: 14, month: 4 } as const;
type Scale = keyof typeof SCALES;

const toDay = (iso: string) => Math.round(Date.UTC(+iso.slice(0, 4), +iso.slice(5, 7) - 1, +iso.slice(8, 10)) / DAY_MS);
const isoOf = (day: number) => new Date(day * DAY_MS).toISOString().slice(0, 10);
const monthFmt = new Intl.DateTimeFormat("en-IN", { month: "short", year: "numeric", timeZone: "UTC" });

type Row = { key: string; head: string; count: number } | { key: string; task: Task };

/**
 * Gantt chart: a row per task, bars by date and filled by progress. Arrows run from a task to those waiting for it, and
 * a thin bar under each shows the baseline.
 */
export function TaskTimeline({ tasks, all, calendar, onOpen }: { tasks: Task[]; all: Task[]; calendar: DayStatusCalendar; onOpen: (t: Task) => void }) {
  const [scale, setScale] = useState<Scale>("week");
  const [byPerson, setByPerson] = useState(false);
  const px = SCALES[scale];

  const rows = useMemo<Row[]>(() => {
    if (!byPerson) return tasks.map((task) => ({ key: task.id, task }));
    const people = new Map<string, { name: string; tasks: Task[] }>();
    // In the team view closed groups don't matter: everyone's own work is listed.
    for (const t of all) {
      if (t.isGroup) continue;
      const key = t.assignee?.id ?? "";
      const p = people.get(key) ?? { name: t.assignee?.name ?? "Unassigned", tasks: [] };
      p.tasks.push(t);
      people.set(key, p);
    }
    return [...people]
      .sort(([a, x], [b, y]) => (a ? (b ? x.name.localeCompare(y.name) : -1) : 1))
      .flatMap(([key, p]) => [
        { key: `person-${key}`, head: p.name, count: p.tasks.length },
        ...p.tasks.sort((x, y) => x.startDate.localeCompare(y.startDate)).map((task) => ({ key: task.id, task })),
      ]);
  }, [tasks, all, byPerson]);

  const range = useMemo(() => {
    const today = toDay(todayIso());
    const shown = rows.flatMap((r) => ("task" in r ? [r.task] : []));
    const days = shown.flatMap((t) => [t.startDate, t.endDate, ...(t.baseline ? [t.baseline.startDate, t.baseline.endDate] : [])]).map(toDay);
    const first = Math.min(...days, today) - 3;
    // Long enough to fill a wide screen when the work is short.
    const last = Math.max(Math.max(...days, today) + 6, first + Math.ceil(1400 / px));
    const months: { left: number; label: string }[] = [];
    const ticks: { left: number; label: string }[] = [];
    const off: number[] = [];
    for (let d = first; d <= last; d++) {
      const date = new Date(d * DAY_MS);
      const left = (d - first) * px;
      const newMonth = date.getUTCDate() === 1;
      // A label at the very start would run into the next month's when that begins within days.
      if (newMonth || (d === first && new Date((d + Math.ceil(80 / px)) * DAY_MS).getUTCMonth() === date.getUTCMonth())) months.push({ left, label: monthFmt.format(date) });
      if (scale === "day" || (scale === "week" && date.getUTCDay() === 1)) ticks.push({ left, label: String(date.getUTCDate()) });
      if (scale !== "month" && (calendar.weekOffDays.includes(date.getUTCDay()) || calendar.holidays.has(isoOf(d)))) off.push(left);
    }
    return { first, width: (last - first + 1) * px, today: (today - first) * px + px / 2, months, ticks, off };
  }, [rows, px, scale, calendar]);

  const scroller = useRef<HTMLDivElement>(null);
  // Open with today about a third of the way in, so current work is in view.
  useEffect(() => {
    const el = scroller.current;
    if (el) el.scrollLeft = Math.max(0, range.today - el.clientWidth / 3);
  }, [range.today]);

  const x = (iso: string, end = false) => (toDay(iso) - range.first + (end ? 1 : 0)) * px;
  const at = new Map(rows.map((r, i) => [r.key, i]));
  const lines = rows.flatMap((r, i) => {
    if (!("task" in r)) return [];
    return r.task.dependencies.flatMap((d) => {
      const j = at.get(d.taskId);
      if (j === undefined) return [];
      const from = (rows[j] as { task: Task }).task;
      const x1 = d.type === "fs" ? x(from.endDate, true) : x(from.startDate);
      const x2 = x(r.task.startDate);
      const [y1, y2] = [j * ROW_H + ROW_H / 2, i * ROW_H + ROW_H / 2];
      const turn = y1 + (y2 > y1 ? ROW_H / 2 : -ROW_H / 2);
      const path =
        d.type === "ss"
          ? `M${x1} ${y1}H${Math.min(x1, x2) - 8}V${y2}H${x2 - 1}`
          : x2 - 8 >= x1 + 6
            ? `M${x1} ${y1}H${x1 + 6}V${y2}H${x2 - 1}`
            : `M${x1} ${y1}H${x1 + 6}V${turn}H${x2 - 8}V${y2}H${x2 - 1}`;
      return [{ key: `${d.taskId}-${r.key}`, path, bad: r.task.dependencyConflict, title: `${r.task.name}: ${linkText(d)}` }];
    });
  });
  const hasBaseline = rows.some((r) => "task" in r && r.task.baseline);

  return (
    <div>
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line px-4 py-3">
        <div className="flex flex-wrap gap-2">
          <Switch label="Rows" value={byPerson ? "team" : "task"} onChange={(v) => setByPerson(v === "team")} options={[["task", "By task"], ["team", "By person"]]} />
          <Switch label="Scale" value={scale} onChange={(v) => setScale(v as Scale)} options={[["day", "Day"], ["week", "Week"], ["month", "Month"]]} />
        </div>
        <ul className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted">
          <Key className="bg-progress">Done</Key>
          <Key className="bg-red-500">Late</Key>
          <Key className="bg-emerald-500">Completed</Key>
          {hasBaseline && <Key className="h-1 bg-ink-400">Baseline</Key>}
        </ul>
      </div>
      {!rows.length ? (
        <p className="px-4 py-8 text-center text-sm text-muted">No tasks to show.</p>
      ) : (
        <div className="flex overflow-hidden">
          {/* Fixed task names */}
          <div className="w-32 shrink-0 border-r border-line sm:w-56">
            <div className="border-b border-line px-3 pt-3 text-xs font-medium text-muted sm:px-4" style={{ height: HEAD_H }}>
              Task
            </div>
            {rows.map((r) =>
              "task" in r ? (
                <button
                  key={r.key}
                  onClick={() => onOpen(r.task)}
                  className={cn("flex w-full items-center border-b border-line px-3 text-left text-sm hover:bg-surface/70 sm:px-4", r.task.isGroup && "font-semibold", r.task.status === "cancelled" && "text-muted line-through")}
                  style={{ height: ROW_H }}
                  title={r.task.name}
                >
                  <span className="truncate" style={{ paddingLeft: byPerson ? 12 : (r.task.level - 1) * 12 }}>
                    {r.task.name}
                  </span>
                </button>
              ) : (
                <div key={r.key} className="flex items-center gap-1.5 border-b border-line bg-surface/60 px-3 text-sm font-semibold sm:px-4" style={{ height: ROW_H }}>
                  <span className="truncate">{r.head}</span>
                  <span className="num text-xs font-normal text-muted">{r.count}</span>
                </div>
              ),
            )}
          </div>

          {/* Scrolling chart */}
          <div ref={scroller} className="min-w-0 flex-1 overflow-x-auto" tabIndex={0} role="region" aria-label="Schedule chart">
            <div className="relative" style={{ width: range.width }}>
              <div className="relative border-b border-line" style={{ height: HEAD_H }}>
                {range.months.map((m) => (
                  <span key={m.left} className="absolute top-1.5 whitespace-nowrap border-l border-line pl-1.5 text-xs font-medium text-text" style={{ left: m.left }}>
                    {m.label}
                  </span>
                ))}
                {range.ticks.map((t) => (
                  <span key={t.left} className={cn("num absolute bottom-1 text-[10px] text-muted", scale === "day" ? "text-center" : "pl-1")} style={{ left: t.left, width: scale === "day" ? px : undefined }}>
                    {t.label}
                  </span>
                ))}
              </div>

              <div className="relative">
                {range.off.map((left) => (
                  <span key={left} className="absolute inset-y-0 bg-ink-100/60" style={{ left, width: px }} aria-hidden />
                ))}
                {scale !== "day" &&
                  (scale === "week" ? range.ticks : range.months).map((t) => <span key={t.left} className="absolute inset-y-0 border-l border-dashed border-line" style={{ left: t.left }} aria-hidden />)}
                <span className="absolute inset-y-0 z-10 w-px bg-amber-accent" style={{ left: range.today }} title="Today" aria-hidden />

                {rows.map((r) =>
                  "task" in r ? <Bar key={r.key} task={r.task} left={x(r.task.startDate)} width={x(r.task.endDate, true) - x(r.task.startDate)} base={r.task.baseline && { left: x(r.task.baseline.startDate), width: x(r.task.baseline.endDate, true) - x(r.task.baseline.startDate) }} onOpen={onOpen} /> : <div key={r.key} className="border-b border-line bg-surface/60" style={{ height: ROW_H }} />,
                )}

                <svg className="pointer-events-none absolute inset-0" width={range.width} height={rows.length * ROW_H} role="img" aria-label="Links between tasks">
                  <defs>
                    {(["ok", "bad"] as const).map((k) => (
                      <marker key={k} id={`arrow-${k}`} viewBox="0 0 6 6" refX="5" refY="3" markerWidth="6" markerHeight="6" orient="auto">
                        <path d="M0 0L6 3L0 6Z" className={k === "bad" ? "fill-amber-600" : "fill-ink-400"} />
                      </marker>
                    ))}
                  </defs>
                  {lines.map((l) => (
                    <path key={l.key} d={l.path} fill="none" strokeWidth={1.25} className={l.bad ? "stroke-amber-600" : "stroke-ink-400"} markerEnd={`url(#arrow-${l.bad ? "bad" : "ok"})`}>
                      <title>{l.title}</title>
                    </path>
                  ))}
                </svg>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

function Bar({ task: t, left, width, base, onOpen }: { task: Task; left: number; width: number; base: { left: number; width: number } | null; onOpen: (t: Task) => void }) {
  const late = t.delayDays > 0;
  const done = t.status === "completed";
  const off = t.status === "cancelled";
  return (
    <div className="relative border-b border-line" style={{ height: ROW_H }}>
      <button
        onClick={() => onOpen(t)}
        className={cn(
          "absolute -translate-y-1/2 overflow-hidden rounded",
          t.isGroup ? "h-2.5 bg-ink-700/25" : "h-5",
          !t.isGroup && (off ? "bg-ink-100 ring-1 ring-line" : late ? "bg-red-100 ring-1 ring-red-300" : done ? "bg-emerald-100" : "bg-brand-100"),
        )}
        style={{ left, width, top: ROW_H / 2 }}
        title={`${t.name}: ${formatDate(t.startDate)} – ${formatDate(t.endDate)} · ${t.progress}%${late ? ` · ${t.delayDays} days late` : ""}`}
        aria-label={`${t.name}, ${t.progress}% done`}
      >
        <span
          className={cn("absolute inset-y-0 left-0", t.isGroup ? "bg-ink-700" : off ? "bg-ink-300" : late ? "bg-red-500" : done ? "bg-emerald-500" : "bg-progress")}
          style={{ width: `${Math.min(100, t.progress)}%` }}
        />
        {!t.isGroup && width > 48 && <span className="relative block px-1.5 text-left text-[11px] font-medium leading-5 text-ink-950 mix-blend-multiply">{Math.round(t.progress)}%</span>}
      </button>
      {base && <span className="absolute h-1 rounded-full bg-ink-400" style={{ left: base.left, width: base.width, bottom: 4 }} title="Baseline" aria-hidden />}
    </div>
  );
}

function Switch({ label, value, onChange, options }: { label: string; value: string; onChange: (v: string) => void; options: [string, string][] }) {
  return (
    <div className={segTrack} role="radiogroup" aria-label={label}>
      {options.map(([key, text]) => (
        <button key={key} role="radio" aria-checked={value === key} onClick={() => onChange(key)} className={segItem(value === key)}>
          {text}
        </button>
      ))}
    </div>
  );
}

function Key({ className, children }: { className: string; children: string }) {
  return (
    <li className="flex items-center gap-1.5">
      <span className={cn("h-2.5 w-4 rounded-sm", className)} aria-hidden /> {children}
    </li>
  );
}
