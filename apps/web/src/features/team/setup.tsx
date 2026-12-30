"use client";

import { useState, type ReactNode } from "react";
import { useForm, useWatch } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { toast } from "sonner";
import { ChevronLeft, ChevronRight, Plus } from "lucide-react";
import { holidaySchema, leaveTypeSchema, shiftSchema, WEEKDAY_LABELS, type HolidayInput, type LeaveTypeInput, type ShiftInput } from "@offsite/shared";
import { api } from "@/lib/api";
import { useCompanyId, usePermission } from "@/lib/company";
import { formatDate } from "@/lib/format";
import { handleFormError } from "@/lib/forms";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Checkbox, Field, Input } from "@/components/ui/form";
import { ConfirmDialog, Dialog } from "@/components/ui/overlay";
import { Badge, Card, ErrorState, RowMenu, Spinner } from "@/components/ui/misc";
import { localIso, teamPath, useHolidays, useInvalidateTeam, useLeaveTypes, useShifts, useTeamSettings, type Holiday, type LeaveType, type Shift } from "./api";

/** Week-offs, shifts, leave types and the holiday calendar. */
export function TeamSetup() {
  return (
    <div className="grid gap-5 xl:grid-cols-2">
      <div className="space-y-5">
        <WeekOffs />
        <Shifts />
        <LeaveTypes />
      </div>
      <Holidays />
    </div>
  );
}

function Section({ title, description, action, children }: { title: string; description: string; action?: ReactNode; children: ReactNode }) {
  return (
    <Card className="p-5 phone:p-4">
      <div className="mb-4 flex items-start justify-between gap-3 phone:flex-wrap">
        <div className="phone:min-w-0 phone:flex-[1_1_9rem]">
          <h2 className="text-sm font-semibold">{title}</h2>
          <p className="mt-0.5 text-xs text-muted">{description}</p>
        </div>
        {action}
      </div>
      {children}
    </Card>
  );
}

function WeekOffs() {
  const companyId = useCompanyId();
  const canEdit = usePermission("teamSchedule", "edit");
  const settings = useTeamSettings();
  const invalidate = useInvalidateTeam();
  const days = settings.data?.weekOffDays ?? [];
  async function toggle(d: number) {
    const next = days.includes(d) ? days.filter((x) => x !== d) : [...days, d];
    if (next.length > 6) return toast.error("Leave at least one working day");
    try {
      await api(`${teamPath(companyId)}/settings/week-off`, { method: "PATCH", body: { weekOffDays: next } });
      await invalidate();
      toast.success("Week-offs updated");
    } catch (e) {
      toast.error((e as Error).message);
    }
  }
  return (
    <Section title="Weekly off days" description="Unmarked days on these weekdays count as week-offs">
      <div className="flex flex-wrap gap-1.5" role="group" aria-label="Weekly off days">
        {WEEKDAY_LABELS.map((label, d) => (
          <button
            key={label}
            type="button"
            disabled={!canEdit}
            aria-pressed={days.includes(d)}
            onClick={() => toggle(d)}
            className={cn(
              "rounded-full border px-3 py-1 text-[13px] disabled:cursor-not-allowed phone:py-2",
              days.includes(d) ? "border-brand-300 bg-brand-50 font-medium text-brand-700" : "border-line bg-white text-text hover:bg-surface",
            )}
          >
            {label.slice(0, 3)}
          </button>
        ))}
      </div>
    </Section>
  );
}

function Shifts() {
  const companyId = useCompanyId();
  const canEdit = usePermission("teamSchedule", "edit");
  const shifts = useShifts();
  const invalidate = useInvalidateTeam();
  const [editing, setEditing] = useState<Shift | "new" | null>(null);
  const [removing, setRemoving] = useState<Shift | null>(null);
  return (
    <Section
      title="Shifts"
      description="Used in the roster; punching out after a rostered shift ends records overtime"
      action={
        canEdit && (
          <Button size="sm" variant="secondary" onClick={() => setEditing("new")}>
            <Plus className="h-3.5 w-3.5" /> Add shift
          </Button>
        )
      }
    >
      {shifts.isLoading ? (
        <Spinner label="Loading shifts" />
      ) : shifts.error ? (
        <ErrorState error={shifts.error} />
      ) : !shifts.data?.length ? (
        <p className="text-sm text-muted">No shifts yet.</p>
      ) : (
        <ul className="divide-y divide-line text-sm">
          {shifts.data.map((s) => (
            <li key={s.id} className="flex items-center justify-between gap-3 py-2">
              <div>
                <p className="font-medium">{s.name}</p>
                <p className="text-xs text-muted">
                  {s.startTime}–{s.endTime} · {s.breakMinutes} min break · {s.graceMinutes} min grace
                </p>
              </div>
              {canEdit && (
                <RowMenu
                  items={[
                    { label: "Edit", onClick: () => setEditing(s) },
                    { label: "Delete", danger: true, onClick: () => setRemoving(s) },
                  ]}
                />
              )}
            </li>
          ))}
        </ul>
      )}
      {editing && <ShiftDialog shift={editing === "new" ? null : editing} onClose={() => setEditing(null)} />}
      <ConfirmDialog
        open={!!removing}
        onClose={() => setRemoving(null)}
        danger
        title="Delete shift?"
        confirmLabel="Delete"
        message={`${removing?.name} will no longer be offered in the roster. Days already planned keep it.`}
        onConfirm={async () => {
          try {
            await api(`${teamPath(companyId)}/shifts/${removing!.id}`, { method: "DELETE" });
            await invalidate();
            setRemoving(null);
          } catch (e) {
            toast.error((e as Error).message);
          }
        }}
      />
    </Section>
  );
}

function ShiftDialog({ shift, onClose }: { shift: Shift | null; onClose: () => void }) {
  const companyId = useCompanyId();
  const invalidate = useInvalidateTeam();
  const form = useForm({
    resolver: zodResolver(shiftSchema),
    defaultValues: (shift
      ? { name: shift.name, startTime: shift.startTime, endTime: shift.endTime, breakMinutes: shift.breakMinutes, graceMinutes: shift.graceMinutes }
      : { name: "", startTime: "09:00", endTime: "18:00", breakMinutes: 60, graceMinutes: 10 }) satisfies ShiftInput,
  });
  const { errors, isSubmitting } = form.formState;
  const r = form.register;
  const onSubmit = form.handleSubmit(async (values) => {
    try {
      await api(shift ? `${teamPath(companyId)}/shifts/${shift.id}` : `${teamPath(companyId)}/shifts`, { method: shift ? "PATCH" : "POST", body: values });
      await invalidate();
      onClose();
    } catch (e) {
      handleFormError(e, form.setError);
    }
  });
  return (
    <Dialog
      open
      onClose={onClose}
      title={shift ? "Edit shift" : "New shift"}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button onClick={onSubmit} loading={isSubmitting}>
            Save
          </Button>
        </>
      }
    >
      <form onSubmit={onSubmit} className="grid grid-cols-2 gap-3 text-text" noValidate>
        <Field label="Name" required error={errors.name?.message} className="col-span-2">
          {(p) => <Input {...p} placeholder="e.g. General" {...r("name")} />}
        </Field>
        <Field label="Starts" required error={errors.startTime?.message}>
          {(p) => <Input {...p} type="time" {...r("startTime")} />}
        </Field>
        <Field label="Ends" required error={errors.endTime?.message}>
          {(p) => <Input {...p} type="time" {...r("endTime")} />}
        </Field>
        <Field label="Break (minutes)" error={errors.breakMinutes?.message}>
          {(p) => <Input {...p} inputMode="numeric" {...r("breakMinutes")} />}
        </Field>
        <Field label="Grace (minutes)" error={errors.graceMinutes?.message}>
          {(p) => <Input {...p} inputMode="numeric" {...r("graceMinutes")} />}
        </Field>
        <button type="submit" hidden />
      </form>
    </Dialog>
  );
}

function LeaveTypes() {
  const companyId = useCompanyId();
  const canEdit = usePermission("teamSchedule", "edit");
  const types = useLeaveTypes();
  const invalidate = useInvalidateTeam();
  const [editing, setEditing] = useState<LeaveType | "new" | null>(null);
  const [removing, setRemoving] = useState<LeaveType | null>(null);
  return (
    <Section
      title="Leave types"
      description="Yearly quota per person; unpaid types have no limit"
      action={
        canEdit && (
          <Button size="sm" variant="secondary" onClick={() => setEditing("new")}>
            <Plus className="h-3.5 w-3.5" /> Add leave type
          </Button>
        )
      }
    >
      {types.isLoading ? (
        <Spinner label="Loading leave types" />
      ) : !types.data?.length ? (
        <p className="text-sm text-muted">No leave types yet.</p>
      ) : (
        <ul className="divide-y divide-line text-sm">
          {types.data.map((t) => (
            <li key={t.id} className="flex items-center justify-between gap-3 py-2">
              <div className="flex items-center gap-2">
                <Badge tone="blue">{t.code}</Badge>
                <div>
                  <p className="font-medium">{t.name}</p>
                  <p className="text-xs text-muted">
                    {t.paid ? `${t.yearlyQuota} days a year · paid` : "Unpaid"}
                    {t.carryForward ? " · unused days carry forward" : ""}
                  </p>
                </div>
              </div>
              {canEdit && (
                <RowMenu
                  items={[
                    { label: "Edit", onClick: () => setEditing(t) },
                    { label: "Delete", danger: true, onClick: () => setRemoving(t) },
                  ]}
                />
              )}
            </li>
          ))}
        </ul>
      )}
      {editing && <LeaveTypeDialog type={editing === "new" ? null : editing} onClose={() => setEditing(null)} />}
      <ConfirmDialog
        open={!!removing}
        onClose={() => setRemoving(null)}
        danger
        title="Delete leave type?"
        confirmLabel="Delete"
        message={`People can no longer apply for ${removing?.name}. Past requests stay.`}
        onConfirm={async () => {
          try {
            await api(`${teamPath(companyId)}/leave-types/${removing!.id}`, { method: "DELETE" });
            await invalidate();
            setRemoving(null);
          } catch (e) {
            toast.error((e as Error).message);
          }
        }}
      />
    </Section>
  );
}

function LeaveTypeDialog({ type, onClose }: { type: LeaveType | null; onClose: () => void }) {
  const companyId = useCompanyId();
  const invalidate = useInvalidateTeam();
  const form = useForm({
    resolver: zodResolver(leaveTypeSchema),
    defaultValues: (type
      ? { name: type.name, code: type.code, yearlyQuota: type.yearlyQuota, paid: type.paid, carryForward: type.carryForward }
      : { name: "", code: "", yearlyQuota: 12, paid: true, carryForward: false }) satisfies LeaveTypeInput,
  });
  const { errors, isSubmitting } = form.formState;
  const r = form.register;
  const paid = useWatch({ control: form.control, name: "paid" });
  const onSubmit = form.handleSubmit(async (values) => {
    try {
      await api(type ? `${teamPath(companyId)}/leave-types/${type.id}` : `${teamPath(companyId)}/leave-types`, { method: type ? "PATCH" : "POST", body: values });
      await invalidate();
      onClose();
    } catch (e) {
      handleFormError(e, form.setError);
    }
  });
  return (
    <Dialog
      open
      onClose={onClose}
      title={type ? "Edit leave type" : "New leave type"}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button onClick={onSubmit} loading={isSubmitting}>
            Save
          </Button>
        </>
      }
    >
      <form onSubmit={onSubmit} className="grid grid-cols-2 gap-3 text-text" noValidate>
        <Field label="Name" required error={errors.name?.message} className="col-span-2">
          {(p) => <Input {...p} placeholder="e.g. Casual leave" {...r("name")} />}
        </Field>
        <Field label="Code" required error={errors.code?.message}>
          {(p) => <Input {...p} placeholder="CL" className="uppercase" maxLength={6} {...r("code")} />}
        </Field>
        <Field label="Days per year" error={errors.yearlyQuota?.message}>
          {(p) => <Input {...p} inputMode="decimal" disabled={!paid} {...r("yearlyQuota")} />}
        </Field>
        <div className="col-span-2 space-y-2">
          <Checkbox label="Paid leave" description="Unpaid leave reduces salary and has no yearly limit" {...r("paid")} />
          <Checkbox label="Carry unused days into next year" disabled={!paid} {...r("carryForward")} />
        </div>
        <button type="submit" hidden />
      </form>
    </Dialog>
  );
}

function Holidays() {
  const companyId = useCompanyId();
  const canEdit = usePermission("teamSchedule", "edit");
  const [year, setYear] = useState(Number(localIso().slice(0, 4)));
  const holidays = useHolidays(year);
  const invalidate = useInvalidateTeam();
  const [adding, setAdding] = useState(false);
  const [removing, setRemoving] = useState<Holiday | null>(null);
  return (
    <Section
      title="Holiday calendar"
      description="Company holidays count as paid days off"
      action={
        <div className="flex items-center gap-1">
          <Button variant="ghost" size="icon" onClick={() => setYear(year - 1)} aria-label="Previous year">
            <ChevronLeft className="h-4 w-4" />
          </Button>
          <span className="num w-12 text-center text-sm font-medium">{year}</span>
          <Button variant="ghost" size="icon" onClick={() => setYear(year + 1)} aria-label="Next year">
            <ChevronRight className="h-4 w-4" />
          </Button>
          {canEdit && (
            <Button size="sm" variant="secondary" className="ml-2" onClick={() => setAdding(true)}>
              <Plus className="h-3.5 w-3.5" /> Add
            </Button>
          )}
        </div>
      }
    >
      {holidays.isLoading ? (
        <Spinner label="Loading holidays" />
      ) : !holidays.data?.length ? (
        <p className="text-sm text-muted">No holidays in {year}.</p>
      ) : (
        <ul className="divide-y divide-line text-sm">
          {holidays.data.map((h) => (
            <li key={h.id} className={cn("flex items-center justify-between gap-3 py-2", h.date < localIso() && "text-muted")}>
              <div className="flex items-center gap-3">
                <span className="num w-28 shrink-0 phone:w-24">{formatDate(h.date)}</span>
                <span className="w-10 text-xs text-muted phone:w-7">{WEEKDAY_LABELS[h.weekday].slice(0, 3)}</span>
                <span className="font-medium text-text">{h.name}</span>
              </div>
              {canEdit && <RowMenu items={[{ label: "Delete", danger: true, onClick: () => setRemoving(h) }]} />}
            </li>
          ))}
        </ul>
      )}
      {adding && <HolidayDialog year={year} onClose={() => setAdding(false)} />}
      <ConfirmDialog
        open={!!removing}
        onClose={() => setRemoving(null)}
        danger
        title="Delete holiday?"
        confirmLabel="Delete"
        message={`${removing?.name} on ${formatDate(removing?.date)} will become a normal working day.`}
        onConfirm={async () => {
          try {
            await api(`${teamPath(companyId)}/holidays/${removing!.id}`, { method: "DELETE" });
            await invalidate();
            setRemoving(null);
          } catch (e) {
            toast.error((e as Error).message);
          }
        }}
      />
    </Section>
  );
}

function HolidayDialog({ year, onClose }: { year: number; onClose: () => void }) {
  const companyId = useCompanyId();
  const invalidate = useInvalidateTeam();
  const form = useForm({ resolver: zodResolver(holidaySchema), defaultValues: { date: `${year}-01-01`, name: "" } satisfies HolidayInput });
  const { errors, isSubmitting } = form.formState;
  const onSubmit = form.handleSubmit(async (values) => {
    try {
      await api(`${teamPath(companyId)}/holidays`, { method: "POST", body: values });
      await invalidate();
      toast.success("Holiday added");
      onClose();
    } catch (e) {
      handleFormError(e, form.setError);
    }
  });
  return (
    <Dialog
      open
      onClose={onClose}
      title="Add holiday"
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button onClick={onSubmit} loading={isSubmitting}>
            Add
          </Button>
        </>
      }
    >
      <form onSubmit={onSubmit} className="grid grid-cols-2 gap-3 text-text" noValidate>
        <Field label="Date" required error={errors.date?.message}>
          {(p) => <Input {...p} type="date" {...form.register("date")} />}
        </Field>
        <Field label="Name" required error={errors.name?.message}>
          {(p) => <Input {...p} placeholder="e.g. Diwali" {...form.register("name")} />}
        </Field>
        <button type="submit" hidden />
      </form>
    </Dialog>
  );
}
