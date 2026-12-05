"use client";

import { useState } from "react";
import { useForm, useWatch } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { toast } from "sonner";
import { CalendarPlus, ChevronLeft, ChevronRight, Clock, LogIn, LogOut } from "lucide-react";
import { leaveApplySchema, STAFF_STATUS_LABELS, type LeaveApplyInput } from "@offsite/shared";
import { api } from "@/lib/api";
import { useCompanyId } from "@/lib/company";
import { formatDate } from "@/lib/format";
import { handleFormError } from "@/lib/forms";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Checkbox, Field, Input, Select, Textarea } from "@/components/ui/form";
import { ConfirmDialog, Drawer } from "@/components/ui/overlay";
import { Card, ErrorState, Spinner } from "@/components/ui/misc";
import { AttachmentPicker, type FileDto } from "@/features/site/attachments";
import { formatMonth, formatTime, localIso, shiftMonth, teamPath, thisMonth, useInvalidateTeam, useLeaveTypes, useMyLeave, useMyMonth, useMyToday, type LeaveRequest } from "./api";
import { leaveDates, LeaveStatus } from "./leave";
import { STATUS_STYLE, StatusChip } from "./status";

const DOW = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

/** Punch in/out for today, and the month's attendance as a calendar. */
export function MyAttendanceCard() {
  const companyId = useCompanyId();
  const invalidate = useInvalidateTeam();
  const today = useMyToday();
  const [projectId, setProjectId] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const t = today.data;
  const chosen = projectId ?? t?.roster?.project?.id ?? "";

  async function punch(action: "in" | "out") {
    setBusy(true);
    try {
      await api(`${teamPath(companyId)}/me/punch-${action}`, { method: "POST", body: action === "in" ? { projectId: chosen || null } : undefined });
      toast.success(action === "in" ? "Punched in" : "Punched out");
      await invalidate();
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card className="p-5">
      <div className="flex items-start justify-between gap-3">
        <div>
          <h2 className="text-sm font-semibold">Today</h2>
          <p className="text-xs text-muted">{formatDate(localIso())}</p>
        </div>
        {t && <StatusChip status={t.status} />}
      </div>
      {today.isLoading ? (
        <Spinner label="Loading" />
      ) : today.error || !t ? (
        <ErrorState error={today.error} onRetry={() => today.refetch()} />
      ) : (
        <div className="mt-4 space-y-4">
          {t.holiday && <p className="rounded-md bg-pink-50 px-3 py-2 text-sm text-pink-700">Holiday: {t.holiday}</p>}
          <div className="grid grid-cols-2 gap-3 text-sm">
            <div className="rounded-lg bg-surface px-3 py-2.5">
              <p className="text-xs text-muted">Punched in</p>
              <p className="num text-lg font-semibold">{formatTime(t.punchIn)}</p>
            </div>
            <div className="rounded-lg bg-surface px-3 py-2.5">
              <p className="text-xs text-muted">Punched out</p>
              <p className="num text-lg font-semibold">{formatTime(t.punchOut)}</p>
            </div>
          </div>
          {t.roster && (
            <p className="flex items-center gap-1.5 text-xs text-muted">
              <Clock className="h-3.5 w-3.5" /> Planned: {t.roster.project?.name ?? "Office"}
              {t.roster.shift ? ` · ${t.roster.shift.name} ${t.roster.shift.startTime}–${t.roster.shift.endTime}` : ""}
            </p>
          )}
          {t.canPunchIn && (
            <div className="flex flex-col gap-2 sm:flex-row">
              <Select aria-label="Where are you working today?" value={chosen} onChange={(e) => setProjectId(e.target.value)} className="sm:flex-1">
                <option value="">Office</option>
                {t.projects.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </Select>
              <Button className="h-11 justify-center px-6 text-base" onClick={() => punch("in")} loading={busy}>
                <LogIn className="h-5 w-5" /> Punch in
              </Button>
            </div>
          )}
          {t.canPunchOut && (
            <Button className="h-11 w-full justify-center text-base" variant="danger" onClick={() => punch("out")} loading={busy}>
              <LogOut className="h-5 w-5" /> Punch out
            </Button>
          )}
          {!t.canPunchIn && !t.canPunchOut && t.punchOut && <p className="text-sm text-muted">You’re done for today{t.overtimeHours ? ` · ${t.overtimeHours} h overtime` : ""}.</p>}
          {!t.canPunchIn && !t.canPunchOut && !t.punchIn && <p className="text-sm text-muted">You’re on leave today.</p>}
        </div>
      )}
      <MonthCalendar />
    </Card>
  );
}

function MonthCalendar() {
  const [month, setMonth] = useState(thisMonth());
  const data = useMyMonth(month);
  const today = localIso();
  const first = data.data?.days[0];
  const lead = first ? (first.weekday + 6) % 7 : 0;
  return (
    <div className="mt-6 border-t border-line pt-5">
      <div className="mb-3 flex items-center justify-between">
        <h3 className="text-sm font-semibold">My attendance</h3>
        <div className="flex items-center gap-1">
          <Button variant="ghost" size="icon" onClick={() => setMonth(shiftMonth(month, -1))} aria-label="Previous month">
            <ChevronLeft className="h-4 w-4" />
          </Button>
          <span className="w-32 text-center text-sm">{formatMonth(month)}</span>
          <Button variant="ghost" size="icon" onClick={() => setMonth(shiftMonth(month, 1))} disabled={month >= thisMonth()} aria-label="Next month">
            <ChevronRight className="h-4 w-4" />
          </Button>
        </div>
      </div>
      {data.isLoading || !data.data ? (
        <Spinner label="Loading" />
      ) : (
        <>
          <div className="grid grid-cols-7 gap-1 text-center text-[11px] text-muted">
            {DOW.map((d) => (
              <span key={d}>{d}</span>
            ))}
            {Array.from({ length: lead }, (_, i) => (
              <span key={`lead-${i}`} />
            ))}
            {data.data.days.map((d) => (
              <span
                key={d.date}
                title={[d.status ? STAFF_STATUS_LABELS[d.status] : d.date <= today ? "Not marked" : "", d.holiday, d.punchIn ? `${formatTime(d.punchIn)}–${formatTime(d.punchOut)}` : ""].filter(Boolean).join(" · ")}
                className={cn(
                  "flex h-9 items-center justify-center rounded-md text-xs ring-1 ring-inset",
                  d.status ? STATUS_STYLE[d.status] : "text-text ring-line",
                  d.date === today && "font-bold outline outline-2 outline-brand-500",
                  d.date > today && !d.status && "text-muted/50",
                )}
              >
                {Number(d.date.slice(8))}
              </span>
            ))}
          </div>
          <p className="mt-3 text-xs text-muted">
            {data.data.totals.present} present · {data.data.totals.halfDay} half · {data.data.totals.paidLeave + data.data.totals.unpaidLeave} leave · {data.data.totals.absent} absent
          </p>
        </>
      )}
    </div>
  );
}

/** Leave balances, applying for leave and the status of my requests. */
export function MyLeaveCard() {
  const companyId = useCompanyId();
  const invalidate = useInvalidateTeam();
  const mine = useMyLeave();
  const [applying, setApplying] = useState(false);
  const [cancelling, setCancelling] = useState<LeaveRequest | null>(null);
  return (
    <Card className="p-5">
      <div className="mb-4 flex items-center justify-between gap-3">
        <h2 className="text-sm font-semibold">My leave{mine.data ? ` · ${mine.data.year}` : ""}</h2>
        <Button size="sm" onClick={() => setApplying(true)} disabled={!mine.data?.balances.length}>
          <CalendarPlus className="h-3.5 w-3.5" /> Apply for leave
        </Button>
      </div>
      {mine.isLoading ? (
        <Spinner label="Loading leave" />
      ) : mine.error || !mine.data ? (
        <ErrorState error={mine.error} onRetry={() => mine.refetch()} />
      ) : (
        <>
          {!mine.data.balances.length ? (
            <p className="text-sm text-muted">Leave types haven’t been set up yet.</p>
          ) : (
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
              {mine.data.balances.map((b) => (
                <div key={b.leaveType.id} className="rounded-lg bg-surface px-3 py-2.5" title={b.leaveType.name}>
                  <p className="truncate text-xs text-muted">{b.leaveType.name}</p>
                  <p className="num text-lg font-semibold">{b.available === null ? b.used : b.available}</p>
                  <p className="text-[11px] text-muted">
                    {b.available === null ? "days taken" : `left of ${b.quota + b.carried}`}
                    {b.pending ? ` · ${b.pending} pending` : ""}
                  </p>
                </div>
              ))}
            </div>
          )}
          <h3 className="mb-2 mt-5 text-xs font-medium text-muted">Requests</h3>
          {!mine.data.requests.length ? (
            <p className="text-sm text-muted">No leave requests yet.</p>
          ) : (
            <ul className="divide-y divide-line text-sm">
              {mine.data.requests.map((r) => (
                <li key={r.id} className="flex items-center justify-between gap-3 py-2">
                  <div className="min-w-0">
                    <p className="font-medium">
                      {r.leaveType.name} · {r.days} {r.days === 1 ? "day" : "days"}
                    </p>
                    <p className="text-xs text-muted">{leaveDates(r)}</p>
                  </div>
                  <div className="flex shrink-0 items-center gap-2">
                    <LeaveStatus r={r} />
                    {r.status === "pending" && (
                      <Button variant="ghost" size="sm" onClick={() => setCancelling(r)}>
                        Cancel
                      </Button>
                    )}
                  </div>
                </li>
              ))}
            </ul>
          )}
        </>
      )}
      {applying && <ApplyLeaveDrawer onClose={() => setApplying(false)} />}
      <ConfirmDialog
        open={!!cancelling}
        onClose={() => setCancelling(null)}
        title="Cancel this leave request?"
        confirmLabel="Cancel request"
        danger
        message={cancelling ? `${cancelling.leaveType.name}, ${leaveDates(cancelling)}.` : ""}
        onConfirm={async () => {
          try {
            await api(`${teamPath(companyId)}/me/leave/${cancelling!.id}`, { method: "DELETE" });
            toast.success("Leave request cancelled");
            setCancelling(null);
            await invalidate();
          } catch (e) {
            toast.error((e as Error).message);
          }
        }}
      />
    </Card>
  );
}

function ApplyLeaveDrawer({ onClose }: { onClose: () => void }) {
  const companyId = useCompanyId();
  const invalidate = useInvalidateTeam();
  const types = useLeaveTypes();
  const balances = useMyLeave().data?.balances ?? [];
  const [files, setFiles] = useState<FileDto[]>([]);
  const today = localIso();
  const form = useForm({
    resolver: zodResolver(leaveApplySchema),
    defaultValues: { leaveTypeId: "", fromDate: today, toDate: today, halfDay: false, reason: "" } satisfies LeaveApplyInput,
  });
  const { errors, isSubmitting } = form.formState;
  const r = form.register;
  const [from, to] = useWatch({ control: form.control, name: ["fromDate", "toDate"] });
  const singleDay = from === to;

  const onSubmit = form.handleSubmit(async (values) => {
    try {
      const res = await api<LeaveRequest>(`${teamPath(companyId)}/me/leave`, {
        method: "POST",
        body: { ...values, halfDay: singleDay && values.halfDay, attachmentIds: files.map((f) => f.id) },
      });
      toast.success(res.status === "approved" ? "Leave approved" : res.waitingOn ? `Sent to ${res.waitingOn} for approval` : "Leave applied");
      await invalidate();
      onClose();
    } catch (e) {
      handleFormError(e, form.setError);
    }
  });

  return (
    <Drawer
      open
      onClose={onClose}
      title="Apply for leave"
      description="Week-offs and holidays inside the dates aren’t counted."
      width="max-w-lg"
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button onClick={onSubmit} loading={isSubmitting}>
            Apply
          </Button>
        </>
      }
    >
      <form onSubmit={onSubmit} className="grid grid-cols-2 gap-4" noValidate>
        <Field label="Leave type" required error={errors.leaveTypeId?.message} className="col-span-2">
          {(p) => (
            <Select {...p} {...r("leaveTypeId")}>
              <option value="">Pick a leave type</option>
              {types.data?.map((t) => {
                const b = balances.find((x) => x.leaveType.id === t.id);
                return (
                  <option key={t.id} value={t.id}>
                    {t.name}
                    {b?.available !== null && b?.available !== undefined ? ` (${b.available} left)` : t.paid ? "" : " (unpaid)"}
                  </option>
                );
              })}
            </Select>
          )}
        </Field>
        <Field label="From" required error={errors.fromDate?.message}>
          {(p) => (
            <Input
              {...p}
              type="date"
              {...r("fromDate", {
                onChange: (e) => {
                  if (form.getValues("toDate") < e.target.value) form.setValue("toDate", e.target.value);
                },
              })}
            />
          )}
        </Field>
        <Field label="To" required error={errors.toDate?.message}>
          {(p) => <Input {...p} type="date" min={from} {...r("toDate")} />}
        </Field>
        <div className="col-span-2">
          <Checkbox label="Half day" description={singleDay ? "Counts as half a day" : "Only for a single date"} disabled={!singleDay} {...r("halfDay")} />
          {errors.halfDay?.message && <p className="mt-1 text-xs text-red-600">{errors.halfDay.message}</p>}
        </div>
        <Field label="Reason" error={errors.reason?.message} className="col-span-2">
          {(p) => <Textarea {...p} rows={2} {...r("reason")} />}
        </Field>
        <div className="col-span-2">
          <AttachmentPicker companyId={companyId} value={files} onChange={setFiles} label="Attach a medical certificate or document" max={5} />
        </div>
        <button type="submit" hidden />
      </form>
    </Drawer>
  );
}
