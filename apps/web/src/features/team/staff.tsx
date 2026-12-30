"use client";

import { useState } from "react";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { toast } from "sonner";
import { Search } from "lucide-react";
import { STAFF_TYPE_LABELS, STAFF_TYPES, staffProfileSchema, type StaffProfileInput } from "@offsite/shared";
import { api } from "@/lib/api";
import { useCompanyId, usePermission } from "@/lib/company";
import { formatDate } from "@/lib/format";
import { handleFormError } from "@/lib/forms";
import { Button } from "@/components/ui/button";
import { Field, Input, Select } from "@/components/ui/form";
import { Drawer } from "@/components/ui/overlay";
import { Avatar, Badge, Card, EmptyState, ErrorState, Spinner } from "@/components/ui/misc";
import { useMasters } from "@/features/settings/api";
import { formatTime, teamPath, useInvalidateTeam, useStaff, type StaffRow } from "./api";
import { StatusChip } from "./status";

/** Everyone in the company with their profile and where they are today. */
export function StaffDirectory() {
  const canEdit = usePermission("teamSchedule", "edit");
  const staff = useStaff();
  const [search, setSearch] = useState("");
  const [type, setType] = useState("");
  const [editing, setEditing] = useState<StaffRow | null>(null);
  const q = search.trim().toLowerCase();
  const rows = (staff.data ?? []).filter(
    (s) => (!type || s.staffType === type) && (!q || [s.name, s.email, s.designation ?? "", s.role.name].some((v) => v.toLowerCase().includes(q))),
  );

  return (
    <div>
      <div className="mb-4 flex flex-wrap gap-2 phone:flex-nowrap">
        <div className="relative w-full phone:min-w-0 phone:flex-1 md:w-72">
          <Search className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-muted" />
          <Input aria-label="Search staff" placeholder="Search by name, role or designation" className="pl-9" value={search} onChange={(e) => setSearch(e.target.value)} />
        </div>
        <Select aria-label="Staff type" className="w-40 phone:w-32 phone:shrink-0" value={type} onChange={(e) => setType(e.target.value)}>
          <option value="">All staff</option>
          {STAFF_TYPES.map((t) => (
            <option key={t} value={t}>
              {STAFF_TYPE_LABELS[t]}
            </option>
          ))}
        </Select>
      </div>
      <Card>
        {staff.isLoading ? (
          <Spinner label="Loading staff" />
        ) : staff.error ? (
          <ErrorState error={staff.error} onRetry={() => staff.refetch()} />
        ) : !rows.length ? (
          <EmptyState title="No one matches">Add people from Settings › Team & access.</EmptyState>
        ) : (
          <table className="card-table w-full text-sm">
            <thead>
              <tr className="border-b border-line text-left text-xs text-muted">
                <th className="px-4 py-2.5 font-medium">Person</th>
                <th className="hidden px-4 py-2.5 font-medium md:table-cell">Type</th>
                <th className="hidden px-4 py-2.5 font-medium lg:table-cell">Branch · joined</th>
                <th className="px-4 py-2.5 font-medium">Today</th>
                <th className="w-20" />
              </tr>
            </thead>
            <tbody>
              {rows.map((s) => (
                <tr key={s.id} className="border-b border-line last:border-0">
                  <td className="px-4 py-2.5" data-cell="title">
                    <div className="flex items-center gap-2.5">
                      <Avatar name={s.name} size="sm" color="#334155" />
                      <div className="min-w-0">
                        <p className="truncate font-medium">{s.name}</p>
                        <p className="truncate text-xs text-muted">
                          {s.designation ?? s.role.name}
                          {s.department ? ` · ${s.department.name}` : ""}
                        </p>
                      </div>
                    </div>
                  </td>
                  <td className="hidden px-4 py-2.5 md:table-cell">
                    <Badge tone={s.staffType === "site" ? "amber" : "neutral"}>{STAFF_TYPE_LABELS[s.staffType]}</Badge>
                  </td>
                  <td className="hidden px-4 py-2.5 text-muted lg:table-cell">
                    {s.branch?.name ?? "—"} · {formatDate(s.joiningDate)}
                  </td>
                  <td className="px-4 py-2.5 phone:ml-9.5 phone:flex phone:flex-wrap phone:items-center phone:gap-x-2" data-cell="meta">
                    <StatusChip status={s.today.status} />
                    <p className="mt-0.5 text-xs text-muted">
                      {s.today.project?.name ?? (s.today.status ? "Office" : "")}
                      {s.today.punchIn ? ` · in ${formatTime(s.today.punchIn)}` : ""}
                      {s.today.punchOut ? `, out ${formatTime(s.today.punchOut)}` : ""}
                    </p>
                  </td>
                  <td className="px-4 py-2.5 text-right" data-cell="menu">
                    {canEdit && (
                      <Button variant="ghost" size="sm" onClick={() => setEditing(s)}>
                        Edit
                      </Button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Card>
      {editing && <ProfileDrawer staff={editing} onClose={() => setEditing(null)} />}
    </div>
  );
}

function ProfileDrawer({ staff, onClose }: { staff: StaffRow; onClose: () => void }) {
  const companyId = useCompanyId();
  const invalidate = useInvalidateTeam();
  const branches = useMasters("branches");
  const departments = useMasters("departments");
  const form = useForm({
    resolver: zodResolver(staffProfileSchema),
    defaultValues: {
      designation: staff.designation ?? "",
      staffType: staff.staffType,
      branchId: staff.branch?.id ?? "",
      departmentId: staff.department?.id ?? "",
      joiningDate: staff.joiningDate ?? "",
    } satisfies StaffProfileInput,
  });
  const { errors, isSubmitting } = form.formState;
  const r = form.register;
  const onSubmit = form.handleSubmit(async () => {
    try {
      // Send the raw form values: the parsed joining date would serialise as a timestamp.
      await api(`${teamPath(companyId)}/staff/${staff.id}`, { method: "PATCH", body: form.getValues() });
      await invalidate();
      toast.success("Profile updated");
      onClose();
    } catch (e) {
      handleFormError(e, form.setError);
    }
  });
  return (
    <Drawer
      open
      onClose={onClose}
      title={staff.name}
      description={`${staff.role.name} · ${staff.email}`}
      width="max-w-lg"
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
      <form onSubmit={onSubmit} className="grid grid-cols-2 gap-4" noValidate>
        <Field label="Designation" error={errors.designation?.message} className="col-span-2">
          {(p) => <Input {...p} placeholder="e.g. Site Supervisor" {...r("designation")} />}
        </Field>
        <Field label="Staff type" error={errors.staffType?.message}>
          {(p) => (
            <Select {...p} {...r("staffType")}>
              {STAFF_TYPES.map((t) => (
                <option key={t} value={t}>
                  {STAFF_TYPE_LABELS[t]}
                </option>
              ))}
            </Select>
          )}
        </Field>
        <Field label="Joining date" error={errors.joiningDate?.message}>
          {(p) => <Input {...p} type="date" {...r("joiningDate")} />}
        </Field>
        <Field label="Branch" error={errors.branchId?.message}>
          {(p) => (
            <Select {...p} {...r("branchId")}>
              <option value="">No branch</option>
              {branches.data?.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.name}
                </option>
              ))}
            </Select>
          )}
        </Field>
        <Field label="Department" error={errors.departmentId?.message}>
          {(p) => (
            <Select {...p} {...r("departmentId")}>
              <option value="">No department</option>
              {departments.data?.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.name}
                </option>
              ))}
            </Select>
          )}
        </Field>
        <p className="col-span-2 text-xs text-muted">Salary, bank and statutory details are set in Payroll › Salary setup.</p>
        <button type="submit" hidden />
      </form>
    </Drawer>
  );
}
