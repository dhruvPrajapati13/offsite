"use client";

import { useMemo, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { ChevronLeft, ChevronRight, HardHat, UserPlus } from "lucide-react";
import { ATTENDANCE_STATUS_LABELS, ATTENDANCE_STATUSES, wageFor, type AttendanceStatus } from "@offsite/shared";
import { api } from "@/lib/api";
import { useCompanyId } from "@/lib/company";
import { formatDate, formatINR } from "@/lib/format";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Input, Select } from "@/components/ui/form";
import { ConfirmDialog } from "@/components/ui/overlay";
import { Badge, Card, EmptyState, ErrorState, RowMenu, Spinner } from "@/components/ui/misc";
import { useTasks } from "@/features/tasks/api";
import { localIso, shiftIso, useAttendanceDay, useInvalidateAttendance, type AttendanceDay, type AttendanceRow, type Worker } from "./api";

interface Edit {
  status: AttendanceStatus | null;
  overtimeHours: string;
  taskId: string;
}

const statusStyle: Record<AttendanceStatus, string> = {
  present: "bg-emerald-600 text-white border-emerald-600",
  half_day: "bg-amber-500 text-white border-amber-500",
  absent: "bg-red-600 text-white border-red-600",
};

export function DailyAttendance({
  projectId,
  canMark,
  canManage,
  onAddWorkers,
  onEditWorker,
}: {
  projectId: string;
  canMark: boolean;
  canManage: boolean;
  onAddWorkers: () => void;
  onEditWorker: (w: Worker) => void;
}) {
  const companyId = useCompanyId();
  const qc = useQueryClient();
  const invalidate = useInvalidateAttendance();
  const today = localIso();
  const [date, setDate] = useState(today);
  const [edits, setEdits] = useState<Record<string, Edit>>({});
  const [saving, setSaving] = useState(false);
  const [toRemove, setToRemove] = useState<Worker | null>(null);
  const day = useAttendanceDay(projectId, date);
  // Tasks that could have been worked on that day.
  const tasks = (useTasks(projectId).data?.tasks ?? []).filter((t) => !t.isGroup && t.status !== "cancelled" && (!t.actualEnd || t.actualEnd >= date));

  const rows = useMemo(() => day.data?.rows ?? [], [day.data]);
  const effective = (row: AttendanceRow): Edit => edits[row.worker.id] ?? { status: row.status, overtimeHours: row.overtimeHours ? String(row.overtimeHours) : "", taskId: row.task?.id ?? "" };
  const changed = rows.filter((row) => {
    const e = edits[row.worker.id];
    return e && (e.status !== row.status || (Number(e.overtimeHours) || 0) !== row.overtimeHours || e.taskId !== (row.task?.id ?? ""));
  });

  // Live totals, including unsaved edits. Unchanged rows keep the wage saved with them.
  const totals = useMemo(() => {
    const t = { present: 0, halfDay: 0, absent: 0, unmarked: 0, wages: 0 };
    for (const row of rows) {
      if (row.markedElsewhere) continue;
      const e = edits[row.worker.id];
      const status = e ? e.status : row.status;
      if (!status) t.unmarked++;
      else if (status === "present") t.present++;
      else if (status === "half_day") t.halfDay++;
      else t.absent++;
      if (status) t.wages += e ? wageFor(status, row.worker.dailyWage, Number(e.overtimeHours) || 0, row.worker.overtimeRate) : row.wage;
    }
    return t;
  }, [rows, edits]);

  function goTo(next: string) {
    if (next > today || next === date) return;
    if (changed.length && !window.confirm(`You have ${changed.length} unsaved change${changed.length > 1 ? "s" : ""}. Discard them?`)) return;
    setEdits({});
    setDate(next);
  }

  function setRow(row: AttendanceRow, patch: Partial<Edit>) {
    setEdits((all) => {
      const next = { ...effective(row), ...patch };
      if (next.status === null || next.status === "absent") Object.assign(next, { overtimeHours: "", taskId: "" });
      return { ...all, [row.worker.id]: next };
    });
  }

  function markAllPresent() {
    setEdits((all) => {
      const next = { ...all };
      for (const row of rows) {
        if (row.markedElsewhere || effective(row).status) continue;
        next[row.worker.id] = { status: "present", overtimeHours: "", taskId: "" };
      }
      return next;
    });
  }

  async function save() {
    const entries = changed.map((row) => {
      const e = edits[row.worker.id];
      return { workerId: row.worker.id, status: e.status, overtimeHours: e.status && e.status !== "absent" ? Number(e.overtimeHours) || 0 : 0, taskId: e.taskId || null };
    });
    const bad = entries.find((e) => e.overtimeHours < 0 || e.overtimeHours > 16);
    if (bad) return toast.error("Overtime must be between 0 and 16 hours");
    setSaving(true);
    try {
      const result = await api<AttendanceDay>(`/companies/${companyId}/projects/${projectId}/attendance`, {
        method: "PUT",
        body: { date, entries },
      });
      qc.setQueryData(["attendance", companyId, projectId, "day", date], result);
      setEdits({});
      toast.success(`Attendance saved for ${formatDate(date)}`);
      await invalidate();
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setSaving(false);
    }
  }

  async function removeWorker() {
    if (!toRemove) return;
    try {
      await api(`/companies/${companyId}/projects/${projectId}/workers/${toRemove.id}`, { method: "DELETE" });
      toast.success(`${toRemove.name} removed from this project`);
      setEdits((all) => {
        const next = { ...all };
        delete next[toRemove.id];
        return next;
      });
      setToRemove(null);
      await invalidate();
    } catch (e) {
      toast.error((e as Error).message);
    }
  }

  const unmarkedCount = rows.filter((r) => !r.markedElsewhere && !effective(r).status).length;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-1.5 phone:w-full">
          <Button variant="secondary" size="icon" onClick={() => goTo(shiftIso(date, -1))} aria-label="Previous day">
            <ChevronLeft className="h-4 w-4" />
          </Button>
          <Input
            type="date"
            aria-label="Attendance date"
            className="w-40 phone:min-w-0 phone:flex-1"
            value={date}
            max={today}
            onChange={(e) => e.target.value && goTo(e.target.value)}
          />
          <Button variant="secondary" size="icon" onClick={() => goTo(shiftIso(date, 1))} disabled={date >= today} aria-label="Next day">
            <ChevronRight className="h-4 w-4" />
          </Button>
          {date !== today && (
            <Button variant="ghost" size="sm" onClick={() => goTo(today)}>
              Today
            </Button>
          )}
        </div>
        {canMark && rows.length > 0 && (
          <Button variant="secondary" size="sm" className="phone:w-full" onClick={markAllPresent} disabled={!unmarkedCount}>
            Mark {unmarkedCount ? `${unmarkedCount} unmarked` : "all"} present
          </Button>
        )}
      </div>

      <div className="grid grid-cols-3 gap-2 sm:grid-cols-6">
        <Stat label="Workers" value={rows.length} />
        <Stat label="Present" value={totals.present} tone="text-emerald-700" />
        <Stat label="Half day" value={totals.halfDay} tone="text-amber-700" />
        <Stat label="Absent" value={totals.absent} tone="text-red-700" />
        <Stat label="Unmarked" value={totals.unmarked} tone="text-muted" />
        <Stat label="Wages" value={formatINR(totals.wages)} />
      </div>

      <Card>
        {day.isLoading ? (
          <Spinner label="Loading attendance" />
        ) : day.error ? (
          <ErrorState error={day.error} onRetry={() => day.refetch()} />
        ) : !rows.length ? (
          <EmptyState
            icon={<HardHat className="h-5 w-5" />}
            title="No workers on this project yet"
            action={
              canMark && (
                <Button onClick={onAddWorkers}>
                  <UserPlus className="h-4 w-4" /> Add workers
                </Button>
              )
            }
          >
            Labour is tracked by name. Add each worker, usually under their labour contractor, with a daily wage and overtime rate.
          </EmptyState>
        ) : (
          <ul className="divide-y divide-line">
            {rows.map((row) => {
              const e = effective(row);
              const isChanged = changed.includes(row);
              const wage = e.status
                ? isChanged
                  ? wageFor(e.status, row.worker.dailyWage, Number(e.overtimeHours) || 0, row.worker.overtimeRate)
                  : row.wage
                : 0;
              const worked = !!e.status && e.status !== "absent";
              const readOnly = !canMark || !!row.markedElsewhere || row.billed;
              const menu = (
                <RowMenu
                  label={`Actions for ${row.worker.name}`}
                  items={[
                    { label: "Edit worker", onClick: () => onEditWorker(row.worker) },
                    { label: "Remove from project", danger: true, onClick: () => setToRemove(row.worker) },
                  ]}
                />
              );
              return (
                <li
                  key={row.worker.id}
                  className={cn("flex flex-col gap-3 px-4 py-3 phone:gap-2.5 md:flex-row md:items-center", isChanged && "bg-brand-50/40")}
                >
                  <div className="flex min-w-0 flex-1 items-start gap-2">
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm font-medium">{row.worker.name}</p>
                      <p className="truncate text-xs text-muted">
                        {row.billed && <span className="font-medium text-brand-700">Billed · </span>}
                        {[row.worker.trade, row.worker.contractor?.name ?? "Direct", `${formatINR(row.worker.dailyWage)}/day`].filter(Boolean).join(" · ")}
                      </p>
                    </div>
                    {canManage && <div className="-mt-1.5 -mr-3 md:hidden">{menu}</div>}
                  </div>

                  {row.markedElsewhere ? (
                    <Badge tone="blue">Marked on {row.markedElsewhere.name}</Badge>
                  ) : (
                    <div className="flex flex-wrap items-center gap-3">
                      <div className="inline-flex overflow-hidden rounded-md border border-line phone:w-full phone:rounded-lg" role="radiogroup" aria-label={`Attendance for ${row.worker.name}`}>
                        {ATTENDANCE_STATUSES.map((s) => {
                          const active = e.status === s;
                          return (
                            <button
                              key={s}
                              type="button"
                              role="radio"
                              aria-checked={active}
                              disabled={readOnly}
                              title={row.billed ? "Already on a contractor bill. Delete that bill first to change it" : active && !readOnly ? "Click again to clear" : ATTENDANCE_STATUS_LABELS[s]}
                              onClick={() => setRow(row, { status: active ? null : s })}
                              className={cn(
                                "border-l border-line px-2.5 py-1.5 text-xs font-medium first:border-l-0 disabled:cursor-default phone:h-11 phone:flex-1 phone:text-sm",
                                active ? statusStyle[s] : "bg-white text-muted hover:bg-surface disabled:hover:bg-white",
                              )}
                            >
                              {ATTENDANCE_STATUS_LABELS[s]}
                            </button>
                          );
                        })}
                      </div>
                      <label className={cn("flex items-center gap-1.5 text-xs text-muted", !worked && "phone:hidden")}>
                        OT
                        <Input
                          type="number"
                          inputMode="decimal"
                          min={0}
                          max={16}
                          step={0.5}
                          className="h-8 w-16 px-2 text-right phone:h-10"
                          aria-label={`Overtime hours for ${row.worker.name}`}
                          disabled={readOnly || !worked}
                          value={e.overtimeHours}
                          placeholder="0"
                          onChange={(ev) => setRow(row, { overtimeHours: ev.target.value })}
                        />
                        h
                      </label>
                      {(tasks.length > 0 || row.task) && (
                        <Select
                          aria-label={`Task for ${row.worker.name}`}
                          className={cn("h-8 w-40 py-0 text-xs phone:h-10 phone:w-0 phone:flex-1", !worked && "phone:hidden")}
                          disabled={readOnly || !worked}
                          value={e.taskId}
                          onChange={(ev) => setRow(row, { taskId: ev.target.value })}
                        >
                          <option value="">No task</option>
                          {row.task && !tasks.some((t) => t.id === row.task!.id) && <option value={row.task.id}>{row.task.name}</option>}
                          {tasks.map((t) => (
                            <option key={t.id} value={t.id}>
                              {t.name}
                            </option>
                          ))}
                        </Select>
                      )}
                      <span className={cn("num w-20 text-right text-sm phone:ml-auto phone:w-auto", !worked && "phone:hidden")}>{e.status ? formatINR(wage) : "—"}</span>
                    </div>
                  )}

                  {canManage && <div className="hidden md:block">{menu}</div>}
                </li>
              );
            })}
          </ul>
        )}
      </Card>

      {changed.length > 0 && (
        <div className="sticky bottom-[var(--shortcut-height,0px)] z-20 -mx-4 flex items-center justify-between gap-3 border-t border-line bg-white/95 px-4 py-3 backdrop-blur phone:flex-wrap phone:gap-2 lg:-mx-8 lg:px-8">
          <p className="text-sm">
            <span className="font-medium">{changed.length}</span> unsaved change{changed.length > 1 ? "s" : ""} for {formatDate(date)}
          </p>
          <div className="flex gap-2 phone:w-full phone:*:grow">
            <Button variant="secondary" onClick={() => setEdits({})} disabled={saving}>
              Discard
            </Button>
            <Button onClick={save} loading={saving}>
              Save attendance
            </Button>
          </div>
        </div>
      )}

      <ConfirmDialog
        open={!!toRemove}
        onClose={() => setToRemove(null)}
        onConfirm={removeWorker}
        danger
        title="Remove worker from project?"
        confirmLabel="Remove"
        message={
          <>
            <strong className="text-text">{toRemove?.name}</strong> won’t appear in this project’s daily list. Attendance already saved stays in
            the records.
          </>
        }
      />
    </div>
  );
}

function Stat({ label, value, tone }: { label: string; value: React.ReactNode; tone?: string }) {
  return (
    <Card className="px-3 py-2.5">
      <p className="text-[11px] font-medium text-muted">{label}</p>
      <p className={cn("num mt-0.5 text-base font-semibold", tone)}>{value}</p>
    </Card>
  );
}
