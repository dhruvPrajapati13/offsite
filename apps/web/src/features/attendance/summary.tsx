"use client";

import { useMemo, useState } from "react";
import { BarChart3 } from "lucide-react";
import { formatDate, formatINR } from "@/lib/format";
import { useIsPhone } from "@/lib/use-is-phone";
import { Field, Input } from "@/components/ui/form";
import { Card, EmptyState, ErrorState, Spinner } from "@/components/ui/misc";
import { localIso, shiftIso, useAttendanceSummary } from "./api";

const MAX_DAYS = 92;
const dayCount = (from: string, to: string) => Math.round((new Date(`${to}T00:00:00`).getTime() - new Date(`${from}T00:00:00`).getTime()) / 86_400_000) + 1;
const fmtNum = (n: number) => (Number.isInteger(n) ? String(n) : n.toFixed(1));

export function AttendanceSummaryView({ projectId }: { projectId: string }) {
  const today = localIso();
  const phone = useIsPhone();
  const [from, setFrom] = useState(`${today.slice(0, 8)}01`);
  const [to, setTo] = useState(today);

  const rangeError = !from || !to ? "Pick both dates" : to < from ? "“To” must be on or after “From”" : dayCount(from, to) > MAX_DAYS ? "Pick up to 3 months" : null;
  const summary = useAttendanceSummary(projectId, from, to, !rangeError);
  const data = summary.data;

  // Every day in the range, so days with nobody on site show as gaps.
  const bars = useMemo(() => {
    if (!data) return [];
    const byDay = new Map(data.daily.map((d) => [d.date, d.manDays]));
    const out: { date: string; manDays: number }[] = [];
    for (let d = data.from; d <= data.to; d = shiftIso(d, 1)) out.push({ date: d, manDays: byDay.get(d) ?? 0 });
    return out;
  }, [data]);
  const peak = Math.max(1, ...bars.map((b) => b.manDays));

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end gap-3">
        <Field label="From" className="w-40 phone:w-0 phone:flex-1">
          {(p) => <Input {...p} type="date" value={from} max={today} onChange={(e) => setFrom(e.target.value)} />}
        </Field>
        <Field label="To" className="w-40 phone:w-0 phone:flex-1" error={rangeError ?? undefined}>
          {(p) => <Input {...p} type="date" value={to} max={today} onChange={(e) => setTo(e.target.value)} />}
        </Field>
      </div>

      {rangeError ? null : summary.isLoading ? (
        <Spinner label="Loading summary" />
      ) : summary.error ? (
        <ErrorState error={summary.error} onRetry={() => summary.refetch()} />
      ) : !data || !data.workers.length ? (
        <Card>
          <EmptyState icon={<BarChart3 className="h-5 w-5" />} title="No attendance in this period">
            Mark daily attendance and the totals will appear here.
          </EmptyState>
        </Card>
      ) : (
        <>
          <div className="grid grid-cols-3 gap-3 phone:gap-2">
            <Total label="Man-days" value={fmtNum(data.totals.manDays)} />
            <Total label="Overtime hours" value={fmtNum(data.totals.overtimeHours)} />
            <Total label="Wages earned" value={formatINR(data.totals.wages)} />
          </div>

          <Card className="p-4">
            <h3 className="text-sm font-semibold">Man-days per day</h3>
            <div className="mt-3 flex h-32 items-end gap-px" role="img" aria-label="Daily man-days chart">
              {bars.map((b) => (
                <div
                  key={b.date}
                  title={`${formatDate(b.date)}: ${fmtNum(b.manDays)} man-days`}
                  className="flex-1 rounded-t-sm bg-brand-500/80 hover:bg-brand-600"
                  style={{ height: `${(b.manDays / peak) * 100}%`, minHeight: b.manDays ? 2 : 0 }}
                />
              ))}
            </div>
            <div className="mt-1 flex justify-between text-[11px] text-muted">
              <span>{formatDate(data.from)}</span>
              <span>Peak {fmtNum(peak)}</span>
              <span>{formatDate(data.to)}</span>
            </div>
          </Card>

          <Card className="overflow-x-auto">
            <h3 className="px-4 pt-4 text-sm font-semibold">By labour contractor</h3>
            <table className="card-table mt-2 w-full text-sm">
              <thead>
                <tr className="border-b border-line text-left text-xs text-muted">
                  <th className="px-4 py-2 font-medium">Contractor</th>
                  <th className="px-4 py-2 text-right font-medium">Workers</th>
                  <th className="px-4 py-2 text-right font-medium">Man-days</th>
                  <th className="px-4 py-2 text-right font-medium">Wages</th>
                </tr>
              </thead>
              <tbody>
                {data.contractors.map((c) => (
                  <tr key={c.id ?? "direct"} className="border-b border-line last:border-0">
                    <td data-cell="title" className="px-4 py-2.5">{c.name}</td>
                    <td data-cell="meta" data-before="Workers" className="num px-4 py-2.5 text-right">{c.workers}</td>
                    <td data-cell="status" data-after="man-days" className="num px-4 py-2.5 text-right">{fmtNum(c.manDays)}</td>
                    <td data-cell="amount" className="num px-4 py-2.5 text-right font-medium">{formatINR(c.wages)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </Card>

          <Card className="overflow-x-auto">
            <h3 className="px-4 pt-4 text-sm font-semibold">By worker</h3>
            <table className="card-table mt-2 w-full min-w-[560px] text-sm">
              <thead>
                <tr className="border-b border-line text-left text-xs text-muted">
                  <th className="px-4 py-2 font-medium">Worker</th>
                  <th className="px-3 py-2 text-right font-medium">Present</th>
                  <th className="px-3 py-2 text-right font-medium">Half day</th>
                  <th className="px-3 py-2 text-right font-medium">Absent</th>
                  <th className="px-3 py-2 text-right font-medium">OT hrs</th>
                  <th className="px-4 py-2 text-right font-medium">Wages</th>
                </tr>
              </thead>
              <tbody>
                {data.workers.map((w) => (
                  <tr key={w.worker.id} className="border-b border-line last:border-0">
                    <td data-cell="title" className="px-4 py-2.5">
                      <p className="font-medium">{w.worker.name}</p>
                      <p className="text-xs text-muted">{[w.worker.trade, w.worker.contractor?.name ?? "Direct"].filter(Boolean).join(" · ")}</p>
                      {phone && (
                        <p className="num mt-0.5 text-[13px] text-text-2">
                          {w.present} present · {w.halfDay} half day · {w.absent} absent
                        </p>
                      )}
                    </td>
                    <td className="num px-3 py-2.5 text-right">{w.present}</td>
                    <td className="num px-3 py-2.5 text-right">{w.halfDay}</td>
                    <td className="num px-3 py-2.5 text-right">{w.absent}</td>
                    <td data-cell={w.overtimeHours ? "meta" : undefined} data-after="hours of overtime" className="num px-3 py-2.5 text-right">{fmtNum(w.overtimeHours)}</td>
                    <td data-cell="amount" className="num px-4 py-2.5 text-right font-medium">{formatINR(w.wages)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </Card>
        </>
      )}
    </div>
  );
}

function Total({ label, value }: { label: string; value: string }) {
  return (
    <Card className="p-4 phone:p-3">
      <p className="text-xs font-medium text-muted">{label}</p>
      <p className="num mt-1 text-lg font-semibold phone:text-[15px]">{value}</p>
    </Card>
  );
}
