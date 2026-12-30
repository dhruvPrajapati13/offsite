"use client";

/**
 * Small chart kit (no chart library). Rules it follows:
 * - categorical colours in fixed order (SERIES), colour follows the entity;
 * - thin marks: bars ≤ 24px with a 4px rounded data end and square baseline, 2px lines, 8px end dots with a 2px ring;
 * - hairline solid grid, one value axis, values in text colours (never the series colour);
 * - a legend for two or more series, a hover/focus tooltip listing every series, and a table view in ChartCard
 *   (the light slots sit under 3:1 contrast, so the table view and legend are required, not optional).
 */
import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { cn } from "@/lib/utils";
import { Card } from "@/components/ui/misc";

/**
 * Cobalt, orange and green. Keep the same order for the legend and the accessible data table.
 */
export const SERIES = ["#2859cf", "#ce7017", "#158978"] as const;
const GRID = "#edf0f4";
const AXIS = "#d3d9e3";
const INK_2 = "#5f6b80";

export interface Series {
  name: string;
  color: string;
  values: number[];
}

function useWidth<T extends HTMLElement>() {
  const ref = useRef<T>(null);
  const [width, setWidth] = useState(0);
  useEffect(() => {
    if (!ref.current) return;
    const ro = new ResizeObserver(([e]) => setWidth(Math.floor(e.contentRect.width)));
    ro.observe(ref.current);
    return () => ro.disconnect();
  }, []);
  return [ref, width] as const;
}

/** Round axis ticks: 0 and up to `count` clean steps covering max (and min when negative). */
export function niceTicks(min: number, max: number, count = 4) {
  const lo = Math.min(0, min);
  const hi = Math.max(0, max);
  if (hi === lo) return [0, 1];
  const raw = (hi - lo) / count;
  const mag = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((s) => s >= raw) ?? raw;
  const ticks: number[] = [];
  for (let v = Math.floor(lo / step) * step; v <= hi + step * 0.001; v += step) ticks.push(Math.round(v * 1e6) / 1e6);
  if (ticks[ticks.length - 1] < hi) ticks.push(ticks[ticks.length - 1] + step);
  return ticks;
}

export function Legend({ items, shape = "rect" }: { items: { name: string; color: string }[]; shape?: "rect" | "line" }) {
  if (items.length < 2) return null;
  return (
    <ul className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted">
      {items.map((i) => (
        <li key={i.name} className="flex items-center gap-1.5">
          {shape === "line" ? (
            <span className="h-0.5 w-3 rounded-full" style={{ background: i.color }} aria-hidden />
          ) : (
            <span className="h-2.5 w-2.5 rounded-[3px]" style={{ background: i.color }} aria-hidden />
          )}
          {i.name}
        </li>
      ))}
    </ul>
  );
}

function Tooltip({ x, y, width, title, rows }: { x: number; y: number; width: number; title: string; rows: { name: string; color: string; value: string }[] }) {
  // Keep the box inside the chart.
  const left = Math.min(Math.max(x + 12, 0), Math.max(width - 220, 0));
  return (
    <div className="pointer-events-none absolute z-10 min-w-36 rounded-lg border border-line bg-white px-3 py-2 text-xs shadow-lg" style={{ left, top: Math.max(y - 8, 0) }} role="status">
      <p className="mb-1 text-muted">{title}</p>
      {rows.map((r) => (
        <p key={r.name} className="flex items-center gap-2 whitespace-nowrap">
          <span className="h-0.5 w-3 shrink-0 rounded-full" style={{ background: r.color }} aria-hidden />
          <span className="num font-semibold text-text">{r.value}</span>
          <span className="whitespace-nowrap text-muted">{r.name}</span>
        </p>
      ))}
    </div>
  );
}

/** Bar path: 4px rounded at the data end, square at the baseline (works for negative values too). */
function barPath(x: number, w: number, yBase: number, yVal: number) {
  const h = Math.abs(yBase - yVal);
  if (h < 0.5) return "";
  const r = Math.min(4, w / 2, h);
  if (yVal <= yBase) {
    return `M${x},${yBase} V${yVal + r} Q${x},${yVal} ${x + r},${yVal} H${x + w - r} Q${x + w},${yVal} ${x + w},${yVal + r} V${yBase} Z`;
  }
  return `M${x},${yBase} V${yVal - r} Q${x},${yVal} ${x + r},${yVal} H${x + w - r} Q${x + w},${yVal} ${x + w},${yVal - r} V${yBase} Z`;
}

const PAD = { top: 12, right: 8, bottom: 26, left: 56 };

/** Every `every`-th axis label plus the last one; a regular label too close to the last is dropped so they never collide. */
function showTick(i: number, n: number, every: number) {
  if (i === n - 1) return true;
  return i % every === 0 && n - 1 - i >= Math.max(1, Math.ceil(every * 0.75));
}

/** Grouped columns: one group per category, one bar per series. The whole category band is the hover target. */
export function ColumnChart({
  categories,
  series,
  format,
  axisFormat = format,
  height = 220,
}: {
  categories: string[];
  series: Series[];
  format: (n: number) => string;
  axisFormat?: (n: number) => string;
  height?: number;
}) {
  const [ref, width] = useWidth<HTMLDivElement>();
  const [hover, setHover] = useState<number | null>(null);
  const all = series.flatMap((s) => s.values);
  const ticks = niceTicks(Math.min(0, ...all), Math.max(0, ...all));
  const lo = ticks[0];
  const hi = ticks[ticks.length - 1];
  const plotW = Math.max(width - PAD.left - PAD.right, 0);
  const plotH = height - PAD.top - PAD.bottom;
  const y = (v: number) => PAD.top + plotH - ((v - lo) / (hi - lo || 1)) * plotH;
  const band = categories.length ? plotW / categories.length : 0;
  const gap = 2;
  const barW = Math.max(Math.min(24, (band * 0.7 - gap * (series.length - 1)) / series.length), 2);
  const groupW = barW * series.length + gap * (series.length - 1);
  const labelEvery = Math.ceil(categories.length / Math.max(Math.floor(plotW / 56), 1));

  return (
    <div ref={ref} className="relative" style={{ height }} onMouseLeave={() => setHover(null)}>
      {width > 0 && (
        <svg className="max-w-full" width={width} height={height} role="img" aria-label={`Column chart of ${series.map((s) => s.name).join(", ")}`}>
          {ticks.map((t) => (
            <g key={t}>
              <line x1={PAD.left} x2={width - PAD.right} y1={y(t)} y2={y(t)} stroke={t === 0 ? AXIS : GRID} strokeWidth={1} shapeRendering="crispEdges" />
              <text x={PAD.left - 8} y={y(t)} dy="0.32em" textAnchor="end" fontSize={11} fill={INK_2} className="num">
                {axisFormat(t)}
              </text>
            </g>
          ))}
          {categories.map((c, i) => {
            const x0 = PAD.left + i * band + (band - groupW) / 2;
            return (
              <g key={c} opacity={hover === null || hover === i ? 1 : 0.55}>
                {series.map((s, j) => (
                  <path key={s.name} d={barPath(x0 + j * (barW + gap), barW, y(0), y(s.values[i] ?? 0))} fill={s.color} />
                ))}
                {showTick(i, categories.length, labelEvery) && (
                  <text x={PAD.left + i * band + band / 2} y={height - 8} textAnchor="middle" fontSize={11} fill={INK_2}>
                    {c}
                  </text>
                )}
                <rect
                  x={PAD.left + i * band}
                  y={PAD.top}
                  width={band}
                  height={plotH}
                  fill="transparent"
                  tabIndex={0}
                  aria-label={`${c}: ${series.map((s) => `${s.name} ${format(s.values[i] ?? 0)}`).join(", ")}`}
                  onMouseEnter={() => setHover(i)}
                  onFocus={() => setHover(i)}
                  onBlur={() => setHover(null)}
                  className="outline-none"
                />
              </g>
            );
          })}
        </svg>
      )}
      {hover !== null && (
        <Tooltip
          x={PAD.left + hover * band + band / 2}
          y={PAD.top}
          width={width}
          title={categories[hover]}
          rows={series.map((s) => ({ name: s.name, color: s.color, value: format(s.values[hover] ?? 0) }))}
        />
      )}
    </div>
  );
}

/** Lines over an ordered x (dates or months). A crosshair snaps to the nearest point; the tooltip lists every series. */
export function LineChart({
  labels,
  series,
  format,
  axisFormat = format,
  height = 220,
  area = false,
  domain,
}: {
  labels: string[];
  series: Series[];
  format: (n: number) => string;
  axisFormat?: (n: number) => string;
  height?: number;
  /** Shade the first series down to the baseline. */
  area?: boolean;
  /** Fixed value range, e.g. [0, 100] for percentages. */
  domain?: [number, number];
}) {
  const [ref, width] = useWidth<HTMLDivElement>();
  const [hover, setHover] = useState<number | null>(null);
  const gradient = useId();
  const all = series.flatMap((s) => s.values);
  const ticks = domain ? niceTicks(domain[0], domain[1]) : niceTicks(Math.min(0, ...all), Math.max(0, ...all));
  const lo = ticks[0];
  const hi = ticks[ticks.length - 1];
  const plotW = Math.max(width - PAD.left - PAD.right - 8, 0);
  const plotH = height - PAD.top - PAD.bottom;
  const n = labels.length;
  const x = (i: number) => PAD.left + 4 + (n <= 1 ? plotW / 2 : (i / (n - 1)) * plotW);
  const y = (v: number) => PAD.top + plotH - ((v - lo) / (hi - lo || 1)) * plotH;
  const labelEvery = Math.ceil(n / Math.max(Math.floor(plotW / 64), 1));

  const onMove = (clientX: number) => {
    const rect = ref.current?.getBoundingClientRect();
    if (!rect || !n) return;
    const rel = clientX - rect.left - PAD.left - 4;
    setHover(Math.max(0, Math.min(n - 1, Math.round((rel / (plotW || 1)) * (n - 1)))));
  };

  return (
    <div
      ref={ref}
      className="relative outline-none"
      style={{ height }}
      tabIndex={0}
      aria-label={`Line chart of ${series.map((s) => s.name).join(", ")}. Use arrow keys to read values.`}
      onMouseMove={(e) => onMove(e.clientX)}
      onMouseLeave={() => setHover(null)}
      onFocus={() => setHover(n - 1)}
      onBlur={() => setHover(null)}
      onKeyDown={(e) => {
        if (e.key === "ArrowLeft") setHover((h) => Math.max(0, (h ?? n - 1) - 1));
        if (e.key === "ArrowRight") setHover((h) => Math.min(n - 1, (h ?? 0) + 1));
      }}
    >
      {width > 0 && (
        <svg className="max-w-full" width={width} height={height} role="img" aria-hidden>
          {ticks.map((t) => (
            <g key={t}>
              <line x1={PAD.left} x2={width - PAD.right} y1={y(t)} y2={y(t)} stroke={t === 0 ? AXIS : GRID} strokeWidth={1} shapeRendering="crispEdges" />
              <text x={PAD.left - 8} y={y(t)} dy="0.32em" textAnchor="end" fontSize={11} fill={INK_2} className="num">
                {axisFormat(t)}
              </text>
            </g>
          ))}
          {labels.map((l, i) =>
            showTick(i, n, labelEvery) ? (
              <text key={i} x={x(i)} y={height - 8} textAnchor={i === n - 1 && n > 1 ? "end" : i === 0 ? "start" : "middle"} fontSize={11} fill={INK_2}>
                {l}
              </text>
            ) : null,
          )}
          {area && series.length > 0 && n > 1 && (
            <g>
              <defs>
                <linearGradient id={gradient} x1="0" x2="0" y1="0" y2="1">
                  <stop offset="0%" stopColor={series[0].color} stopOpacity={0.18} />
                  <stop offset="100%" stopColor={series[0].color} stopOpacity={0.01} />
                </linearGradient>
              </defs>
              <path
                d={`M${x(0)},${y(Math.max(lo, 0))} ${series[0].values.map((v, i) => `L${x(i)},${y(v)}`).join(" ")} L${x(n - 1)},${y(Math.max(lo, 0))} Z`}
                fill={`url(#${gradient})`}
              />
            </g>
          )}
          {series.map((s) => (
            <g key={s.name}>
              <path d={s.values.map((v, i) => `${i ? "L" : "M"}${x(i)},${y(v)}`).join(" ")} fill="none" stroke={s.color} strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" />
              {n > 0 && <circle cx={x(n - 1)} cy={y(s.values[n - 1])} r={4} fill={s.color} stroke="#fff" strokeWidth={2} />}
            </g>
          ))}
          {hover !== null && (
            <g>
              <line x1={x(hover)} x2={x(hover)} y1={PAD.top} y2={PAD.top + plotH} stroke={AXIS} strokeWidth={1} />
              {series.map((s) => (
                <circle key={s.name} cx={x(hover)} cy={y(s.values[hover])} r={4} fill={s.color} stroke="#fff" strokeWidth={2} />
              ))}
            </g>
          )}
        </svg>
      )}
      {hover !== null && (
        <Tooltip x={x(hover)} y={PAD.top} width={width} title={labels[hover]} rows={series.map((s) => ({ name: s.name, color: s.color, value: format(s.values[hover]) }))} />
      )}
    </div>
  );
}

/**
 * Ranked horizontal bars for categories (cost codes, projects). One series → one colour.
 * The value sits at the bar end; an optional marker shows a reference (e.g. the budget) on the same scale.
 */
export function BarList({
  items,
  format,
  color = SERIES[0],
  markerLabel,
}: {
  items: { label: string; value: number; marker?: number | null; note?: ReactNode }[];
  format: (n: number) => string;
  color?: string;
  markerLabel?: string;
}) {
  const max = Math.max(1, ...items.flatMap((i) => [i.value, i.marker ?? 0]));
  return (
    <ul className="space-y-3">
      {items.map((i) => (
        <li key={i.label} className="text-sm">
          <div className="mb-1 flex items-baseline justify-between gap-3">
            <span className="truncate text-text-2">{i.label}</span>
            <span className="num shrink-0 font-medium">
              {format(i.value)}
              {i.note && <span className="ml-1.5 text-xs font-normal">{i.note}</span>}
            </span>
          </div>
          <div className="relative h-2 rounded-full bg-ink-100">
            <div className="h-full rounded-full" style={{ width: `${(Math.max(i.value, 0) / max) * 100}%`, background: color }} />
            {i.marker != null && i.marker > 0 && (
              <span
                className="absolute -top-1 h-[18px] w-0.5 rounded-full bg-text"
                style={{ left: `calc(${(i.marker / max) * 100}% - 1px)` }}
                title={`${markerLabel ?? "Reference"}: ${format(i.marker)}`}
                aria-label={`${markerLabel ?? "Reference"}: ${format(i.marker)}`}
              />
            )}
          </div>
        </li>
      ))}
    </ul>
  );
}

/** One whole split into parts (≤ 4): a tall 28px bar with each part's share printed inside when it fits, legend below. */
export function SegmentedBar({ parts, format }: { parts: { name: string; value: number; color: string; ink?: "light" | "dark" }[]; format: (n: number) => string }) {
  const total = parts.reduce((s, p) => s + Math.max(p.value, 0), 0);
  if (!total) return <p className="text-sm text-muted">Nothing to show yet.</p>;
  return (
    <div>
      <div className="flex h-7 gap-0.5 overflow-hidden" role="img" aria-label={parts.map((p) => `${p.name} ${format(p.value)}`).join(", ")}>
        {parts
          .filter((p) => p.value > 0)
          .map((p) => {
            const share = p.value / total;
            return (
              <div
                key={p.name}
                className="flex items-center rounded px-2 text-xs font-medium"
                style={{ width: `${share * 100}%`, background: p.color, color: p.ink === "dark" ? "#0b0b0b" : "#ffffff" }}
                title={`${p.name}: ${format(p.value)} (${Math.round(share * 100)}%)`}
              >
                {share >= 0.12 && <span className="num">{Math.round(share * 100)}%</span>}
              </div>
            );
          })}
      </div>
      <ul className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted">
        {parts.map((p) => (
          <li key={p.name} className="flex items-center gap-1.5">
            <span className="h-2.5 w-2.5 rounded-[3px]" style={{ background: p.color }} aria-hidden />
            {p.name} <span className="num font-medium text-text">{format(p.value)}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

export interface TableView {
  columns: { key: string; label: string; align?: "right" }[];
  rows: Record<string, ReactNode>[];
}

/** Card with title, legend and a Chart / Table switch (the table is the accessible twin of the chart). */
export function ChartCard({
  title,
  subtitle,
  legend,
  legendShape,
  table,
  children,
  className,
  loading,
}: {
  title: string;
  subtitle?: string;
  legend?: { name: string; color: string }[];
  legendShape?: "rect" | "line";
  table?: TableView;
  children: ReactNode;
  className?: string;
  /** Refetching: keep the last render, dimmed. */
  loading?: boolean;
}) {
  const [view, setView] = useState<"chart" | "table">("chart");
  return (
    <Card className={cn("min-w-0 p-4 sm:p-5 lg:p-6", className)}>
      <div className="mb-4 flex flex-col items-start justify-between gap-3 sm:flex-row">
        <div className="min-w-0">
          <h3 className="text-base font-semibold tracking-[-0.015em]">{title}</h3>
          {subtitle && <p className="mt-1 max-w-xl text-xs leading-5 text-muted">{subtitle}</p>}
        </div>
        {table && (
          <div className="inline-flex shrink-0 rounded-lg bg-ink-50 p-0.5 text-xs ring-1 ring-inset ring-line" role="tablist" aria-label={`${title} view`}>
            {(["chart", "table"] as const).map((v) => (
              <button
                key={v}
                role="tab"
                aria-selected={view === v}
                onClick={() => setView(v)}
                className={cn("rounded-md px-2.5 py-1 transition-colors phone:py-2", view === v ? "bg-white font-semibold text-brand-700 shadow-xs" : "text-muted hover:text-text")}
              >
                {v === "chart" ? "Chart" : "Table"}
              </button>
            ))}
          </div>
        )}
      </div>
      <div className={cn("transition-opacity", loading && "opacity-50")}>
        {view === "chart" || !table ? (
          <>
            {legend && (
              <div className="mb-3">
                <Legend items={legend} shape={legendShape} />
              </div>
            )}
            {children}
          </>
        ) : (
          <div className="max-h-72 overflow-auto">
            <table className="w-full text-sm">
              <thead className="sticky top-0 bg-white">
                <tr className="border-b border-line text-left text-xs text-muted">
                  {table.columns.map((c) => (
                    <th key={c.key} className={cn("px-2 py-1.5 font-medium", c.align === "right" && "text-right")}>
                      {c.label}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {table.rows.map((r, i) => (
                  <tr key={i} className="border-b border-line last:border-0">
                    {table.columns.map((c) => (
                      <td key={c.key} className={cn("px-2 py-1.5", c.align === "right" && "num text-right")}>
                        {r[c.key]}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </Card>
  );
}
