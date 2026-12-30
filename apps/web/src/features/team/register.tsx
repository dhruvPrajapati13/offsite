"use client";

import { useState } from "react";
import { toast } from "sonner";
import { ChevronLeft, ChevronRight, Download } from "lucide-react";
import { STAFF_STATUS_CODES, STAFF_STATUS_LABELS, STAFF_STATUSES } from "@offsite/shared";
import { downloadFile } from "@/lib/api";
import { useCompanyId } from "@/lib/company";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Card, EmptyState, ErrorState, Spinner } from "@/components/ui/misc";
import { formatMonth, localIso, shiftMonth, teamPath, thisMonth, useRegister } from "./api";
import { StatusCode } from "./status";

const DOW = ["S", "M", "T", "W", "T", "F", "S"];

/** Monthly attendance register (muster roll): people × days with totals. */
export function RegisterView() {
  const companyId = useCompanyId();
  const [month, setMonth] = useState(thisMonth());
  const [exporting, setExporting] = useState(false);
  const reg = useRegister(month);
  const today = localIso();

  async function exportXlsx() {
    setExporting(true);
    try {
      await downloadFile(`${teamPath(companyId)}/register/export?month=${month}`, `muster-roll-${month}.xlsx`);
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setExporting(false);
    }
  }

  return (
    <div>
      <div className="mb-4 flex flex-wrap items-center gap-2">
        <Button variant="secondary" size="icon" onClick={() => setMonth(shiftMonth(month, -1))} aria-label="Previous month">
          <ChevronLeft className="h-4 w-4" />
        </Button>
        <p className="min-w-36 text-center text-sm font-medium phone:min-w-0 phone:flex-1">{formatMonth(month)}</p>
        <Button variant="secondary" size="icon" onClick={() => setMonth(shiftMonth(month, 1))} disabled={month >= thisMonth()} aria-label="Next month">
          <ChevronRight className="h-4 w-4" />
        </Button>
        <Button variant="secondary" className="ml-auto phone:w-full" onClick={exportXlsx} loading={exporting}>
          <Download className="h-4 w-4" /> Export muster roll
        </Button>
      </div>

      <Card className="overflow-x-auto">
        {reg.isLoading ? (
          <Spinner label="Loading register" />
        ) : reg.error || !reg.data ? (
          <ErrorState error={reg.error} onRetry={() => reg.refetch()} />
        ) : !reg.data.rows.length ? (
          <EmptyState title="No staff yet" />
        ) : (
          <table className="text-xs">
            <thead>
              <tr className="border-b border-line text-muted">
                <th className="sticky left-0 z-10 min-w-44 bg-white px-3 py-2 text-left font-medium phone:min-w-28">Person</th>
                {reg.data.days.map((d) => (
                  <th
                    key={d.date}
                    className={cn("w-7 px-0.5 py-2 text-center font-medium", (d.weekOff || d.holiday) && "bg-slate-50", d.date === today && "text-brand-700")}
                    title={d.holiday ?? undefined}
                  >
                    {Number(d.date.slice(8))}
                    <span className="block font-normal">{DOW[d.weekday]}</span>
                  </th>
                ))}
                {["P", "H", "PL", "UL", "A", "WO", "HO", "OT"].map((h) => (
                  <th key={h} className="px-1.5 py-2 text-right font-medium">
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {reg.data.rows.map((r) => (
                <tr key={r.member.id} className="border-b border-line last:border-0">
                  <td className="sticky left-0 z-10 bg-white px-3 py-1.5 phone:max-w-28 phone:border-r phone:border-line">
                    <p className="truncate text-sm font-medium">{r.member.name}</p>
                    {r.member.designation && <p className="truncate text-muted">{r.member.designation}</p>}
                  </td>
                  {r.statuses.map((s, i) => (
                    <td key={reg.data.days[i].date} className={cn("px-0.5 py-1.5 text-center", (reg.data.days[i].weekOff || reg.data.days[i].holiday) && "bg-slate-50")}>
                      <StatusCode status={s} />
                    </td>
                  ))}
                  {[r.totals.present, r.totals.halfDay, r.totals.paidLeave, r.totals.unpaidLeave, r.totals.absent, r.totals.weekOff, r.totals.holiday, r.totals.overtimeHours].map((v, i) => (
                    <td key={i} className={cn("num px-1.5 py-1.5 text-right", i === 4 && v > 0 && "font-medium text-red-700")}>
                      {v}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Card>
      <p className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted">
        {STAFF_STATUSES.map((s) => (
          <span key={s}>
            <strong className="text-text">{STAFF_STATUS_CODES[s]}</strong> {STAFF_STATUS_LABELS[s]}
          </span>
        ))}
        <span>· Not marked</span>
      </p>
    </div>
  );
}
