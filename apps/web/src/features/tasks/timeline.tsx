"use client";

import { useEffect, useMemo, useRef } from "react";
import { formatDate } from "@/lib/format";
import { cn } from "@/lib/utils";
import { todayIso, type Task } from "./api";

const DAY_PX = 22;
const ROW_H = 40;
const LABEL_W = 220;
const DAY_MS = 86_400_000;

const toDay = (iso: string) => Math.round(Date.UTC(+iso.slice(0, 4), +iso.slice(5, 7) - 1, +iso.slice(8, 10)) / DAY_MS);
const monthFmt = new Intl.DateTimeFormat("en-IN", { month: "short", year: "numeric", timeZone: "UTC" });

/** Simple Gantt chart: one row per task, bars by date, fill by progress, a line for today. */
export function TaskTimeline({ tasks, onOpen }: { tasks: Task[]; onOpen: (t: Task) => void }) {
  const range = useMemo(() => {
    const today = toDay(todayIso());
    const starts = tasks.map((t) => toDay(t.startDate));
    const ends = tasks.map((t) => toDay(t.endDate));
    const first = Math.min(...starts, today) - 3;
    const last = Math.max(...ends, today) + 4;
    const days = last - first + 1;
    const months: { left: number; label: string }[] = [];
    const weeks: number[] = [];
    for (let d = first; d <= last; d++) {
      const date = new Date(d * DAY_MS);
      if (date.getUTCDate() === 1 || d === first) months.push({ left: (d - first) * DAY_PX, label: monthFmt.format(date) });
      if (date.getUTCDay() === 1) weeks.push((d - first) * DAY_PX);
    }
    return { first, days, today, months, weeks };
  }, [tasks]);

  const width = range.days * DAY_PX;
  const todayLeft = (range.today - range.first) * DAY_PX + DAY_PX / 2;
  const scroller = useRef<HTMLDivElement>(null);
  // Open with today about a third of the way in, so current work is in view.
  useEffect(() => {
    const el = scroller.current;
    if (el) el.scrollLeft = Math.max(0, todayLeft - el.clientWidth / 3);
  }, [todayLeft]);

  return (
    <div className="flex overflow-hidden">
      {/* Fixed task names */}
      <div className="shrink-0 border-r border-line" style={{ width: LABEL_W }}>
        <div className="h-12 border-b border-line px-4 pt-3 text-xs font-medium text-muted">Task</div>
        {tasks.map((t) => (
          <button
            key={t.id}
            onClick={() => onOpen(t)}
            className={cn(
              "flex w-full items-center truncate border-b border-line px-4 text-left text-sm hover:bg-surface/70",
              t.isGroup && "font-semibold",
              t.parentId && "pl-8 text-text/90",
            )}
            style={{ height: ROW_H }}
            title={t.name}
          >
            <span className="truncate">{t.name}</span>
          </button>
        ))}
      </div>

      {/* Scrolling chart */}
      <div ref={scroller} className="min-w-0 flex-1 overflow-x-auto">
        <div className="relative" style={{ width }}>
          <div className="relative h-12 border-b border-line">
            {range.months.map((m) => (
              <span key={m.left} className="absolute top-1.5 whitespace-nowrap border-l border-line pl-1.5 text-xs font-medium text-text" style={{ left: m.left }}>
                {m.label}
              </span>
            ))}
            {range.weeks.map((w) => (
              <span key={w} className="absolute bottom-1 pl-1 text-[10px] text-muted" style={{ left: w }}>
                {new Date((range.first + w / DAY_PX) * DAY_MS).getUTCDate()}
              </span>
            ))}
          </div>

          <div className="relative">
            {range.weeks.map((w) => (
              <span key={w} className="absolute inset-y-0 border-l border-dashed border-line" style={{ left: w }} aria-hidden />
            ))}
            <span className="absolute inset-y-0 z-10 w-px bg-amber-accent" style={{ left: todayLeft }} title="Today" aria-hidden />

            {tasks.map((t) => {
              const left = (toDay(t.startDate) - range.first) * DAY_PX;
              const barW = Math.max(DAY_PX, (toDay(t.endDate) - toDay(t.startDate) + 1) * DAY_PX);
              const delayed = t.status === "delayed";
              return (
                <div key={t.id} className="relative border-b border-line" style={{ height: ROW_H }}>
                  <button
                    onClick={() => onOpen(t)}
                    className={cn(
                      "absolute top-1/2 -translate-y-1/2 overflow-hidden rounded",
                      t.isGroup ? "h-3 bg-ink-700/25" : "h-6",
                      !t.isGroup && (delayed ? "bg-red-100 ring-1 ring-red-300" : t.status === "completed" ? "bg-emerald-100" : "bg-brand-100"),
                    )}
                    style={{ left, width: barW }}
                    title={`${t.name}: ${formatDate(t.startDate)} – ${formatDate(t.endDate)} · ${t.progress}%${delayed ? ` · ${t.delayDays} days late` : ""}`}
                    aria-label={`${t.name}, ${t.progress}% done`}
                  >
                    <span
                      className={cn(
                        "absolute inset-y-0 left-0",
                        t.isGroup ? "bg-ink-700" : delayed ? "bg-red-500" : t.status === "completed" ? "bg-emerald-500" : "bg-brand-500",
                      )}
                      style={{ width: `${Math.min(100, t.progress)}%` }}
                    />
                    {!t.isGroup && barW > 48 && (
                      <span className="relative px-1.5 text-[11px] font-medium leading-6 text-ink-950 mix-blend-multiply">{Math.round(t.progress)}%</span>
                    )}
                  </button>
                </div>
              );
            })}
          </div>
        </div>
      </div>
    </div>
  );
}
