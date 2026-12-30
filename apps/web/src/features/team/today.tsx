"use client";

import { useMemo, useState } from "react";
import { toast } from "sonner";
import { ChevronLeft, ChevronRight, HardHat, LogIn, LogOut, UserCheck } from "lucide-react";
import { STAFF_STATUS_LABELS, STAFF_STATUSES, type StaffStatus } from "@offsite/shared";
import { api } from "@/lib/api";
import { useCompanyId, usePermission } from "@/lib/company";
import { formatDate } from "@/lib/format";
import { useIsPhone } from "@/lib/use-is-phone";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Field, Input, Select } from "@/components/ui/form";
import { ConfirmDialog, Dialog } from "@/components/ui/overlay";
import { Badge, Card, EmptyState, ErrorState, Spinner } from "@/components/ui/misc";
import { formatTime, localIso, shiftIso, teamPath, useDailySheet, useInvalidateTeam, useTeamProjects, type DailyRow } from "./api";
import { StatusChip } from "./status";

interface Edit {
  status: StaffStatus | null;
  projectId: string;
  overtimeHours: string;
}

const STAT_ORDER: { key: StaffStatus | "unmarked"; label: string; tone: string }[] = [
  { key: "present", label: "Present", tone: "text-emerald-700" },
  { key: "half_day", label: "Half day", tone: "text-amber-700" },
  { key: "absent", label: "Absent", tone: "text-red-700" },
  { key: "paid_leave", label: "Paid leave", tone: "text-sky-700" },
  { key: "unpaid_leave", label: "Unpaid leave", tone: "text-violet-700" },
  { key: "unmarked", label: "Not marked", tone: "text-muted" },
];

/** Company-wide staff attendance for a day: mark in bulk, punch a crew in or out, see labour on site. */
export function TodaySheet() {
  const companyId = useCompanyId();
  const canMark = usePermission("teamSchedule", "create");
  const invalidate = useInvalidateTeam();
  const today = localIso();
  const [date, setDate] = useState(today);
  const [edits, setEdits] = useState<Record<string, Edit>>({});
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [projectFilter, setProjectFilter] = useState("");
  const [typeFilter, setTypeFilter] = useState("");
  const [saving, setSaving] = useState(false);
  const [crew, setCrew] = useState<"in" | "out" | null>(null);
  const [pendingDate, setPendingDate] = useState<string | null>(null);
  const phone = useIsPhone();
  const sheet = useDailySheet(date);
  const projects = useTeamProjects().data ?? [];

  const data = sheet.data;
  const calendarStatus: StaffStatus | null = data?.holiday ? "holiday" : data?.weekOff ? "week_off" : null;
  const original = (row: DailyRow): Edit => ({
    status: row.marked ? row.status : null,
    projectId: row.project?.id ?? "",
    overtimeHours: row.overtimeHours ? String(row.overtimeHours) : "",
  });
  const effective = (row: DailyRow) => edits[row.member.id] ?? original(row);
  const shown = (row: DailyRow) => effective(row).status ?? calendarStatus;
  const isChanged = (row: DailyRow) => {
    const e = edits[row.member.id];
    if (!e) return false;
    const o = original(row);
    return e.status !== o.status || e.projectId !== o.projectId || (Number(e.overtimeHours) || 0) !== (Number(o.overtimeHours) || 0);
  };

  const rows = useMemo(
    () =>
      (data?.rows ?? []).filter(
        (r) => (!projectFilter || r.project?.id === projectFilter || edits[r.member.id]?.projectId === projectFilter) && (!typeFilter || r.member.staffType === typeFilter),
      ),
    [data, projectFilter, typeFilter, edits],
  );
  const changed = (data?.rows ?? []).filter(isChanged);
  const counts = useMemo(() => {
    const c: Record<string, number> = {};
    for (const r of rows) {
      const s = (edits[r.member.id] ? edits[r.member.id].status ?? calendarStatus : r.status) ?? "unmarked";
      c[s] = (c[s] ?? 0) + 1;
    }
    return c;
  }, [rows, edits, calendarStatus]);

  const edit = (row: DailyRow, patch: Partial<Edit>) => setEdits((all) => ({ ...all, [row.member.id]: { ...effective(row), ...patch } }));

  function goTo(next: string) {
    if (next > today) return;
    if (changed.length) setPendingDate(next);
    else {
      setDate(next);
      setSelected(new Set());
    }
  }

  async function save() {
    setSaving(true);
    try {
      await api(`${teamPath(companyId)}/attendance`, {
        method: "PUT",
        body: {
          date,
          entries: changed.map((r) => {
            const e = edits[r.member.id];
            return { memberId: r.member.id, status: e.status, projectId: e.projectId || null, overtimeHours: Number(e.overtimeHours) || 0, note: r.note };
          }),
        },
      });
      toast.success(`Saved attendance for ${changed.length} ${changed.length === 1 ? "person" : "people"}`);
      setEdits({});
      await invalidate();
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setSaving(false);
    }
  }

  function markSelectedPresent() {
    const next = { ...edits };
    for (const r of rows.filter((r) => selected.has(r.member.id))) next[r.member.id] = { ...effective(r), status: "present" };
    setEdits(next);
  }

  const allSelected = rows.length > 0 && rows.every((r) => selected.has(r.member.id));
  const toggleAll = () => setSelected(allSelected ? new Set() : new Set(rows.map((r) => r.member.id)));

  return (
    <div className={cn(changed.length > 0 && "pb-20")}>
      <div className="mb-4 flex flex-wrap items-center gap-2">
        <Button variant="secondary" size="icon" onClick={() => goTo(shiftIso(date, -1))} aria-label="Previous day">
          <ChevronLeft className="h-4 w-4" />
        </Button>
        <Input type="date" aria-label="Date" className="w-40 phone:w-auto phone:min-w-0 phone:flex-1" value={date} max={today} onChange={(e) => e.target.value && goTo(e.target.value)} />
        <Button variant="secondary" size="icon" onClick={() => goTo(shiftIso(date, 1))} disabled={date >= today} aria-label="Next day">
          <ChevronRight className="h-4 w-4" />
        </Button>
        {date !== today && (
          <Button variant="ghost" size="sm" onClick={() => goTo(today)}>
            Today
          </Button>
        )}
        {data?.holiday && <Badge tone="red">Holiday · {data.holiday}</Badge>}
        {!data?.holiday && data?.weekOff && <Badge>Week off</Badge>}
        <div className="ml-auto flex flex-wrap gap-2 phone:w-full phone:flex-nowrap">
          <Select aria-label="Filter by project" className="min-w-0 w-56 phone:w-auto phone:flex-[2]" value={projectFilter} onChange={(e) => setProjectFilter(e.target.value)}>
            <option value="">All projects and office</option>
            {projects.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </Select>
          <Select aria-label="Filter by staff type" className="min-w-0 w-36 phone:w-auto phone:flex-1" value={typeFilter} onChange={(e) => setTypeFilter(e.target.value)}>
            <option value="">All staff</option>
            <option value="office">Office staff</option>
            <option value="site">Site staff</option>
          </Select>
        </div>
      </div>

      <div className="mb-4 grid grid-cols-3 gap-3 phone:gap-2 sm:grid-cols-6">
        {STAT_ORDER.map((s) => (
          <Card key={s.key} className="px-3 py-2.5 phone:py-1.5">
            <p className="text-xs text-muted">{s.label}</p>
            <p className={cn("num text-lg font-semibold", s.tone)}>{counts[s.key] ?? 0}</p>
          </Card>
        ))}
      </div>

      <div className="grid gap-5 xl:grid-cols-[1fr_280px]">
        <Card>
          {phone && canMark && rows.length > 0 && (
            <label className="flex items-center gap-3 border-b border-line px-4 py-2.5 text-sm">
              <input type="checkbox" checked={allSelected} onChange={toggleAll} className="accent-brand-600" />
              Select all {rows.length}
            </label>
          )}
          {canMark && selected.size > 0 && (
            <div className="flex flex-wrap items-center gap-2 border-b border-line bg-brand-50/50 px-4 py-2 text-sm phone:sticky phone:top-16 phone:z-10 phone:bg-brand-50">
              <span className="mr-2 font-medium">{selected.size} selected</span>
              <Button size="sm" variant="secondary" onClick={markSelectedPresent}>
                <UserCheck className="h-3.5 w-3.5" /> Mark present
              </Button>
              {date === today && (
                <>
                  <Button size="sm" variant="secondary" onClick={() => setCrew("in")}>
                    <LogIn className="h-3.5 w-3.5" /> Punch in crew
                  </Button>
                  <Button size="sm" variant="secondary" onClick={() => setCrew("out")}>
                    <LogOut className="h-3.5 w-3.5" /> Punch out crew
                  </Button>
                </>
              )}
            </div>
          )}
          {sheet.isLoading ? (
            <Spinner label="Loading attendance" />
          ) : sheet.error ? (
            <ErrorState error={sheet.error} onRetry={() => sheet.refetch()} />
          ) : !rows.length ? (
            <EmptyState title="No one to show">Change the filters to see more people.</EmptyState>
          ) : (
            <div className="overflow-x-auto">
              <table className="card-table w-full min-w-[760px] text-sm">
                <thead>
                  <tr className="border-b border-line text-left text-xs text-muted">
                    {canMark && (
                      <th className="w-10 px-4 py-2.5">
                        <input type="checkbox" aria-label="Select everyone" checked={allSelected} onChange={toggleAll} className="h-4 w-4 accent-brand-600" />
                      </th>
                    )}
                    <th className="px-4 py-2.5 font-medium">Person</th>
                    <th className="px-2 py-2.5 font-medium">Status</th>
                    <th className="px-2 py-2.5 font-medium">In / out</th>
                    <th className="px-2 py-2.5 font-medium">Project</th>
                    <th className="px-2 py-2.5 font-medium">OT (h)</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((r) => {
                    const e = effective(r);
                    const status = shown(r);
                    return (
                      <tr key={r.member.id} className={cn("border-b border-line last:border-0", isChanged(r) && "bg-amber-50/40")}>
                        {canMark && (
                          <td className="px-4 py-2" data-cell="check">
                            <input
                              type="checkbox"
                              aria-label={`Select ${r.member.name}`}
                              checked={selected.has(r.member.id)}
                              onChange={() =>
                                setSelected((s) => {
                                  const n = new Set(s);
                                  if (n.has(r.member.id)) n.delete(r.member.id);
                                  else n.add(r.member.id);
                                  return n;
                                })
                              }
                              className="h-4 w-4 accent-brand-600"
                            />
                          </td>
                        )}
                        <td className="px-4 py-2" data-cell="title">
                          <p className="font-medium">{r.member.name}</p>
                          <p className="text-xs text-muted">
                            {r.member.designation ?? r.member.roleName}
                            {r.shift ? ` · ${r.shift.name} ${r.shift.startTime}–${r.shift.endTime}` : ""}
                          </p>
                          {r.leave && <p className="text-xs text-sky-700">On {r.leave.name.toLowerCase()}{r.leave.halfDay ? " (half day)" : ""}</p>}
                        </td>
                        <td className="px-2 py-2" data-cell={canMark ? "meta" : "amount"}>
                          {canMark ? (
                            <Select
                              aria-label={`Status for ${r.member.name}`}
                              className="w-36 phone:mt-1.5 phone:w-full"
                              value={e.status ?? ""}
                              onChange={(ev) => edit(r, { status: (ev.target.value || null) as StaffStatus | null })}
                            >
                              <option value="">{calendarStatus ? `${STAFF_STATUS_LABELS[calendarStatus]} (calendar)` : "Not marked"}</option>
                              {STAFF_STATUSES.map((s) => (
                                <option key={s} value={s}>
                                  {STAFF_STATUS_LABELS[s]}
                                </option>
                              ))}
                            </Select>
                          ) : (
                            <StatusChip status={status} />
                          )}
                        </td>
                        <td className="num px-2 py-2 text-xs text-muted" data-label={r.punchIn ? "In / out" : undefined}>
                          {r.punchIn ? `${formatTime(r.punchIn)} – ${r.punchOut ? formatTime(r.punchOut) : "…"}` : "—"}
                        </td>
                        <td className="px-2 py-2" data-cell={canMark ? "wide" : "meta"}>
                          {canMark ? (
                            <Select aria-label={`Project for ${r.member.name}`} className="w-44 phone:w-full" value={e.projectId} onChange={(ev) => edit(r, { projectId: ev.target.value })}>
                              <option value="">Office</option>
                              {r.project && !projects.some((p) => p.id === r.project!.id) && <option value={r.project.id}>{r.project.name}</option>}
                              {projects.map((p) => (
                                <option key={p.id} value={p.id}>
                                  {p.name}
                                </option>
                              ))}
                            </Select>
                          ) : (
                            <span className="text-muted">{r.project?.name ?? "Office"}</span>
                          )}
                        </td>
                        <td className="px-2 py-2 phone:whitespace-nowrap" data-cell={canMark || e.overtimeHours ? "status" : undefined} data-before="OT">
                          <Input
                            aria-label={`Overtime hours for ${r.member.name}`}
                            className="w-16 text-right"
                            inputMode="decimal"
                            placeholder="0"
                            disabled={!canMark || !(status === "present" || status === "half_day")}
                            value={e.overtimeHours}
                            onChange={(ev) => edit(r, { overtimeHours: ev.target.value })}
                          />
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </Card>

        <Card className="h-fit p-4">
          <h2 className="flex items-center gap-2 text-sm font-semibold">
            <HardHat className="h-4 w-4 text-muted" /> Labour on site
          </h2>
          <p className="mt-0.5 text-xs text-muted">Named workers marked on project Attendance, {formatDate(date)}</p>
          <ul className="mt-3 space-y-2 text-sm">
            {data?.labour.map((l) => (
              <li key={l.project.id} className="flex items-center justify-between gap-2">
                <span className="truncate">{l.project.name}</span>
                <span className="num shrink-0 text-xs">
                  <span className="font-semibold text-emerald-700">{l.present + l.halfDay * 0.5}</span>
                  <span className="text-muted"> on site{l.absent ? ` · ${l.absent} absent` : ""}</span>
                </span>
              </li>
            ))}
            {!data?.labour.length && <li className="text-sm text-muted">No labour attendance marked.</li>}
          </ul>
        </Card>
      </div>

      {changed.length > 0 && (
        <div className="fixed inset-x-0 bottom-[var(--shortcut-height,0px)] z-30 border-t border-line bg-white/95 backdrop-blur lg:left-[var(--sidebar-width)]">
          <div className="flex items-center justify-between gap-3 px-4 py-3 phone:gap-2 phone:py-2 lg:px-8">
            <p className="text-sm">
              <span className="font-medium">{changed.length}</span> unsaved {changed.length === 1 ? "change" : "changes"} for {formatDate(date)}
            </p>
            <div className="flex gap-2">
              <Button variant="secondary" onClick={() => setEdits({})}>
                Discard
              </Button>
              <Button onClick={save} loading={saving}>
                Save attendance
              </Button>
            </div>
          </div>
        </div>
      )}

      <CrewPunchDialog
        action={crew}
        memberIds={[...selected]}
        projects={projects}
        onClose={() => setCrew(null)}
        onDone={async () => {
          setCrew(null);
          setSelected(new Set());
          await invalidate();
        }}
      />
      <ConfirmDialog
        open={!!pendingDate}
        onClose={() => setPendingDate(null)}
        onConfirm={() => {
          setEdits({});
          setSelected(new Set());
          setDate(pendingDate!);
          setPendingDate(null);
        }}
        title="Discard unsaved changes?"
        confirmLabel="Discard and continue"
        danger
        message={`You have ${changed.length} unsaved ${changed.length === 1 ? "change" : "changes"} for ${formatDate(date)}.`}
      />
    </div>
  );
}

function CrewPunchDialog({
  action,
  memberIds,
  projects,
  onClose,
  onDone,
}: {
  action: "in" | "out" | null;
  memberIds: string[];
  projects: { id: string; name: string }[];
  onClose: () => void;
  onDone: () => void;
}) {
  const companyId = useCompanyId();
  const [projectId, setProjectId] = useState("");
  const [busy, setBusy] = useState(false);
  async function submit() {
    setBusy(true);
    try {
      const res = await api<{ done: number; skipped: string[] }>(`${teamPath(companyId)}/attendance/punch`, {
        method: "POST",
        body: { memberIds, action, projectId: action === "in" ? projectId || null : null },
      });
      toast.success(`Punched ${action} ${res.done} ${res.done === 1 ? "person" : "people"}`);
      if (res.skipped.length) toast.message(`Skipped: ${res.skipped.join(", ")}`, { description: action === "in" ? "Already punched in or on leave" : "Not punched in, or already out" });
      onDone();
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <Dialog
      open={!!action}
      onClose={onClose}
      title={action === "in" ? `Punch in ${memberIds.length} ${memberIds.length === 1 ? "person" : "people"}` : `Punch out ${memberIds.length} ${memberIds.length === 1 ? "person" : "people"}`}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button onClick={submit} loading={busy}>
            Punch {action} now
          </Button>
        </>
      }
    >
      {action === "in" ? (
        <Field label="Project" hint="Leave as Office for office work">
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
      ) : (
        <p>Records the current time as their punch-out.</p>
      )}
    </Dialog>
  );
}
