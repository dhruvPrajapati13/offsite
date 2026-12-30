"use client";

import { useState } from "react";
import { toast } from "sonner";
import { ChevronLeft, ChevronRight, Copy } from "lucide-react";
import { api } from "@/lib/api";
import { useCompanyId, usePermission } from "@/lib/company";
import { formatDate } from "@/lib/format";
import { useIsPhone } from "@/lib/use-is-phone";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Checkbox, Field, Select } from "@/components/ui/form";
import { Dialog } from "@/components/ui/overlay";
import { Card, ErrorState, Spinner } from "@/components/ui/misc";
import { localIso, mondayOf, shiftIso, teamPath, useInvalidateTeam, useTeamProjects, useRoster, useShifts, type Roster } from "./api";

const dayFmt = new Intl.DateTimeFormat("en-IN", { weekday: "short", day: "numeric", month: "short" });
const weekdayFmt = new Intl.DateTimeFormat("en-IN", { weekday: "short" });
const asDate = (iso: string) => new Date(`${iso}T00:00:00`);

interface CellTarget {
  member: Roster["members"][number];
  date: string;
  entry: Roster["entries"][number] | undefined;
}

/** Week planner: people × days. One entry per person per day, so a person can't be double-booked. */
export function RosterBoard() {
  const companyId = useCompanyId();
  const canPlan = usePermission("teamSchedule", "create");
  const invalidate = useInvalidateTeam();
  const [weekStart, setWeekStart] = useState(() => mondayOf(localIso()));
  const [target, setTarget] = useState<CellTarget | null>(null);
  const [copying, setCopying] = useState(false);
  const weekEnd = shiftIso(weekStart, 6);
  const roster = useRoster(weekStart, weekEnd);
  const today = localIso();
  const phone = useIsPhone();

  const entryAt = (memberId: string, date: string) => roster.data?.entries.find((e) => e.memberId === memberId && e.date === date);

  async function copyLastWeek() {
    setCopying(true);
    try {
      const res = await api<{ copied: number }>(`${teamPath(companyId)}/roster/copy-week`, { method: "POST", body: { weekStart } });
      toast.success(res.copied ? `Copied ${res.copied} ${res.copied === 1 ? "day" : "days"} from last week` : "Nothing to copy: last week is empty or these days are already planned");
      await invalidate();
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setCopying(false);
    }
  }

  return (
    <div>
      <div className="mb-4 flex flex-wrap items-center gap-2">
        <Button variant="secondary" size="icon" onClick={() => setWeekStart(shiftIso(weekStart, -7))} aria-label="Previous week">
          <ChevronLeft className="h-4 w-4" />
        </Button>
        <p className="min-w-52 text-center text-sm font-medium phone:min-w-0 phone:flex-1">
          {formatDate(weekStart)} – {formatDate(weekEnd)}
        </p>
        <Button variant="secondary" size="icon" onClick={() => setWeekStart(shiftIso(weekStart, 7))} aria-label="Next week">
          <ChevronRight className="h-4 w-4" />
        </Button>
        {weekStart !== mondayOf(today) && (
          <Button variant="ghost" size="sm" onClick={() => setWeekStart(mondayOf(today))}>
            This week
          </Button>
        )}
        {canPlan && (
          <Button variant="secondary" className="ml-auto phone:w-full" onClick={copyLastWeek} loading={copying}>
            <Copy className="h-4 w-4" /> Copy last week
          </Button>
        )}
      </div>

      <Card className="overflow-x-auto">
        {roster.isLoading ? (
          <Spinner label="Loading roster" />
        ) : roster.error || !roster.data ? (
          <ErrorState error={roster.error} onRetry={() => roster.refetch()} />
        ) : phone ? (
          <DayList roster={roster.data} today={today} canPlan={canPlan} onPick={setTarget} />
        ) : (
          <table className="w-full min-w-[900px] table-fixed text-sm">
            <thead>
              <tr className="border-b border-line text-left text-xs text-muted">
                <th className="w-48 px-4 py-2.5 font-medium">Person</th>
                {roster.data.days.map((d) => (
                  <th key={d.date} className={cn("px-2 py-2.5 font-medium", d.date === today && "text-brand-700")}>
                    {dayFmt.format(asDate(d.date))}
                    {d.holiday && <span className="block truncate font-normal text-pink-700">{d.holiday}</span>}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {roster.data.members.map((m) => (
                <tr key={m.id} className="border-b border-line last:border-0">
                  <td className="px-4 py-2">
                    <p className="truncate font-medium">{m.name}</p>
                    <p className="truncate text-xs text-muted">{m.designation ?? (m.staffType === "site" ? "Site staff" : "Office staff")}</p>
                  </td>
                  {roster.data.days.map((d) => {
                    const e = entryAt(m.id, d.date);
                    const off = d.holiday || d.weekOff;
                    return (
                      <td key={d.date} className={cn("p-1", off && "bg-slate-50")}>
                        <button
                          type="button"
                          disabled={!canPlan}
                          onClick={() => setTarget({ member: m, date: d.date, entry: e })}
                          aria-label={`${m.name}, ${d.date}: ${e ? (e.project?.name ?? "Office") : "not planned"}`}
                          className={cn(
                            "flex h-14 w-full flex-col items-start justify-center rounded-md px-2 text-left text-xs transition-colors",
                            e ? "border border-line bg-white shadow-xs" : "border border-dashed border-transparent",
                            canPlan && "hover:border-brand-300",
                          )}
                        >
                          {e ? (
                            <>
                              <span className="flex w-full items-center gap-1.5 truncate font-medium">
                                <span className="h-2 w-2 shrink-0 rounded-full" style={{ backgroundColor: e.project?.color ?? "#94a3b8" }} aria-hidden />
                                <span className="truncate">{e.project?.name ?? "Office"}</span>
                              </span>
                              {e.shift && (
                                <span className="truncate text-muted">
                                  {e.shift.name} {e.shift.startTime}–{e.shift.endTime}
                                </span>
                              )}
                            </>
                          ) : (
                            <span className="text-muted/60">{off ? (d.holiday ? "Holiday" : "Week off") : canPlan ? "+" : ""}</span>
                          )}
                        </button>
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Card>
      <p className="mt-2 text-xs text-muted">{phone ? "Pick a day, then tap a person to assign a project and shift." : "Click a day to assign a project and shift."} Each person has one plan per day.</p>

      <CellDialog target={target} weekDays={roster.data?.days ?? []} onClose={() => setTarget(null)} />
    </div>
  );
}

/** The week on a phone: one day at a time, and everyone's plan for it. */
function DayList({ roster, today, canPlan, onPick }: { roster: Roster; today: string; canPlan: boolean; onPick: (target: CellTarget) => void }) {
  const [picked, setPicked] = useState(today);
  // Another week was opened: start from its first day.
  const day = roster.days.find((d) => d.date === picked) ?? roster.days[0];
  const off = day.holiday ?? (day.weekOff ? "Week off" : null);
  const plans = new Map(roster.entries.filter((e) => e.date === day.date).map((e) => [e.memberId, e]));
  return (
    <>
      <div className="grid grid-cols-7 gap-1 border-b border-line p-2" role="group" aria-label="Day">
        {roster.days.map((d) => (
          <button
            key={d.date}
            type="button"
            aria-pressed={d.date === day.date}
            aria-label={dayFmt.format(asDate(d.date))}
            onClick={() => setPicked(d.date)}
            className={cn(
              "flex h-14 flex-col items-center justify-center rounded-lg text-xs text-muted transition-colors",
              (d.holiday || d.weekOff) && "bg-slate-50",
              d.date === today && "text-brand-700",
              d.date === day.date && "bg-brand-600 text-white",
            )}
          >
            {weekdayFmt.format(asDate(d.date))}
            <span className="num text-base font-semibold">{Number(d.date.slice(8))}</span>
          </button>
        ))}
      </div>
      {off && <p className="border-b border-line bg-slate-50 px-4 py-2 text-xs text-muted">{off}</p>}
      <ul className="divide-y divide-line">
        {roster.members.map((m) => {
          const e = plans.get(m.id);
          return (
            <li key={m.id}>
              <button
                type="button"
                disabled={!canPlan}
                onClick={() => onPick({ member: m, date: day.date, entry: e })}
                className="flex min-h-14 w-full items-center gap-3 px-4 py-2.5 text-left text-sm"
              >
                <span className="min-w-0 flex-1">
                  <span className="block font-medium">{m.name}</span>
                  <span className="block truncate text-xs text-muted">{m.designation ?? (m.staffType === "site" ? "Site staff" : "Office staff")}</span>
                </span>
                {e ? (
                  <span className="min-w-0 max-w-[55%] text-right">
                    <span className="flex items-center justify-end gap-1.5 font-medium">
                      <span className="h-2 w-2 shrink-0 rounded-full" style={{ backgroundColor: e.project?.color ?? "#94a3b8" }} aria-hidden />
                      <span className="truncate">{e.project?.name ?? "Office"}</span>
                    </span>
                    {e.shift && (
                      <span className="block truncate text-xs text-muted">
                        {e.shift.name} {e.shift.startTime}–{e.shift.endTime}
                      </span>
                    )}
                  </span>
                ) : (
                  <span className={cn("shrink-0 text-xs", canPlan && !off ? "font-medium text-brand-700" : "text-muted")}>{canPlan && !off ? "+ Assign" : "Not planned"}</span>
                )}
              </button>
            </li>
          );
        })}
      </ul>
    </>
  );
}

function CellDialog({ target, weekDays, onClose }: { target: CellTarget | null; weekDays: Roster["days"]; onClose: () => void }) {
  const companyId = useCompanyId();
  const invalidate = useInvalidateTeam();
  const projects = useTeamProjects().data ?? [];
  const shifts = useShifts().data ?? [];
  const [projectId, setProjectId] = useState("");
  const [shiftId, setShiftId] = useState("");
  const [wholeWeek, setWholeWeek] = useState(false);
  const [busy, setBusy] = useState(false);
  const [last, setLast] = useState(target);
  if (target !== last) {
    // A new cell was opened: start from its current plan.
    setLast(target);
    setProjectId(target?.entry?.project?.id ?? "");
    setShiftId(target?.entry?.shift?.id ?? "");
    setWholeWeek(false);
  }
  if (!target) return null;

  const dates = wholeWeek ? weekDays.filter((d) => !d.holiday && !d.weekOff).map((d) => d.date) : [target.date];
  async function save(clear: boolean) {
    setBusy(true);
    try {
      await api(`${teamPath(companyId)}/roster`, {
        method: "PUT",
        body: { entries: dates.map((date) => ({ memberId: target!.member.id, date, clear, projectId: projectId || null, shiftId: shiftId || null })) },
      });
      await invalidate();
      onClose();
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog
      open
      onClose={onClose}
      title={`${target.member.name} · ${formatDate(target.date)}`}
      footer={
        <>
          {target.entry && (
            <Button variant="outline-danger" className="mr-auto" onClick={() => save(true)} loading={busy}>
              Clear
            </Button>
          )}
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button onClick={() => save(false)} loading={busy}>
            Save
          </Button>
        </>
      }
    >
      <div className="space-y-4 text-text">
        <Field label="Works at">
          {(p) => (
            <Select {...p} value={projectId} onChange={(e) => setProjectId(e.target.value)}>
              <option value="">Office</option>
              {projects.map((pr) => (
                <option key={pr.id} value={pr.id}>
                  {pr.name}
                </option>
              ))}
            </Select>
          )}
        </Field>
        <Field label="Shift">
          {(p) => (
            <Select {...p} value={shiftId} onChange={(e) => setShiftId(e.target.value)}>
              <option value="">No shift</option>
              {shifts.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name} ({s.startTime}–{s.endTime})
                </option>
              ))}
            </Select>
          )}
        </Field>
        <Checkbox label="Same for every working day this week" checked={wholeWeek} onChange={(e) => setWholeWeek(e.target.checked)} />
      </div>
    </Dialog>
  );
}
