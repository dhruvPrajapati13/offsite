"use client";

import { useParams } from "next/navigation";
import { useState } from "react";
import { useForm, useWatch } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { toast } from "sonner";
import { Pencil, Users } from "lucide-react";
import { staffPaySchema, WAGE_TYPES, WAGE_TYPE_LABELS, type StaffPayInput } from "@offsite/shared";
import { api } from "@/lib/api";
import { usePermission } from "@/lib/company";
import { formatINR } from "@/lib/format";
import { handleFormError } from "@/lib/forms";
import { Button } from "@/components/ui/button";
import { Field, Input, Select } from "@/components/ui/form";
import { Drawer } from "@/components/ui/overlay";
import { Badge, Card, EmptyState, ErrorState, Spinner } from "@/components/ui/misc";
import { useInvalidatePayroll, useStaffPay, useTemplates, type StaffPay } from "@/features/payroll/api";

export default function SalarySetupPage() {
  const staff = useStaffPay();
  const canEdit = usePermission("payroll", "edit");
  const [editing, setEditing] = useState<StaffPay | null>(null);
  const missing = staff.data?.filter((s) => !s.configured).length ?? 0;

  return (
    <div>
      <p className="mb-4 text-sm text-muted">
        Salary, template and bank details for each person. Only people with a salary or daily rate are included in payroll runs.
        {missing > 0 && <span className="text-amber-700"> {missing} not set up yet.</span>}
      </p>
      <Card className="overflow-x-auto">
        {staff.isLoading ? (
          <Spinner label="Loading staff" />
        ) : staff.error ? (
          <ErrorState error={staff.error} onRetry={() => staff.refetch()} />
        ) : !staff.data?.length ? (
          <EmptyState icon={<Users className="h-5 w-5" />} title="No staff yet">
            Add people in Settings › Team & access first.
          </EmptyState>
        ) : (
          <table className="card-table w-full min-w-[720px] text-sm">
            <thead>
              <tr className="border-b border-line text-left text-xs text-muted">
                <th className="px-4 py-2.5 font-medium">Person</th>
                <th className="px-4 py-2.5 font-medium">Pay</th>
                <th className="px-4 py-2.5 font-medium">Template</th>
                <th className="hidden px-4 py-2.5 font-medium lg:table-cell">Bank</th>
                <th className="hidden px-4 py-2.5 font-medium lg:table-cell">PAN / UAN</th>
                <th className="px-4 py-2.5 text-right font-medium">Advance due</th>
                <th className="w-12" />
              </tr>
            </thead>
            <tbody>
              {staff.data.map((s) => (
                <tr key={s.memberId} className="border-b border-line last:border-0 hover:bg-surface/50">
                  <td className="px-4 py-2.5" data-cell="title">
                    <p className="font-medium">{s.name}</p>
                    <p className="text-xs text-muted">{s.designation ?? s.roleName}</p>
                  </td>
                  <td className="px-4 py-2.5" data-cell="side">
                    {s.configured ? (
                      <>
                        <p className="num">{s.wageType === "daily" ? `${formatINR(s.dailyRate)}/day` : `${formatINR(s.monthlySalary)}/month`}</p>
                        {s.overtimeRate > 0 && <p className="text-xs text-muted">OT {formatINR(s.overtimeRate)}/h</p>}
                      </>
                    ) : (
                      <Badge tone="amber">Not set up</Badge>
                    )}
                  </td>
                  <td className="px-4 py-2.5 text-muted" data-cell={s.configured ? "meta" : undefined} data-before="Template:">{s.salaryTemplate?.name ?? "Default"}</td>
                  <td className="hidden px-4 py-2.5 text-muted lg:table-cell">
                    {s.bankName ? (
                      <>
                        {s.bankName}
                        <span className="block text-xs">{s.bankAccount ? `•••• ${s.bankAccount.slice(-4)}` : ""}</span>
                      </>
                    ) : (
                      "—"
                    )}
                  </td>
                  <td className="hidden px-4 py-2.5 font-mono text-xs text-muted lg:table-cell">
                    {s.pan ?? "—"}
                    {s.uan && <span className="block">{s.uan}</span>}
                  </td>
                  <td className="num px-4 py-2.5 text-right" data-label={s.advanceOutstanding ? "Advance due" : undefined}>{s.advanceOutstanding ? formatINR(s.advanceOutstanding) : "—"}</td>
                  <td className="pr-3" data-cell="menu">
                    {canEdit && (
                      <Button variant="ghost" size="icon" onClick={() => setEditing(s)} aria-label={`Edit pay for ${s.name}`}>
                        <Pencil className="h-4 w-4" />
                      </Button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Card>
      {editing && <PayDrawer key={editing.memberId} staff={editing} onClose={() => setEditing(null)} />}
    </div>
  );
}

function PayDrawer({ staff: s, onClose }: { staff: StaffPay; onClose: () => void }) {
  const { companyId } = useParams<{ companyId: string }>();
  const templates = useTemplates();
  const invalidate = useInvalidatePayroll();
  const form = useForm({
    resolver: zodResolver(staffPaySchema),
    defaultValues: {
      wageType: s.wageType,
      monthlySalary: s.monthlySalary === null ? "" : String(s.monthlySalary),
      dailyRate: s.dailyRate === null ? "" : String(s.dailyRate),
      overtimeRate: s.overtimeRate ? String(s.overtimeRate) : "",
      salaryTemplateId: s.salaryTemplate?.id ?? "",
      bankName: s.bankName ?? "",
      bankAccount: s.bankAccount ?? "",
      ifsc: s.ifsc ?? "",
      pan: s.pan ?? "",
      uan: s.uan ?? "",
      esiNumber: s.esiNumber ?? "",
    } satisfies StaffPayInput,
  });
  const { errors, isSubmitting } = form.formState;
  const r = form.register;
  const wageType = useWatch({ control: form.control, name: "wageType" });

  const onSubmit = form.handleSubmit(async (values) => {
    try {
      await api(`/companies/${companyId}/payroll/staff/${s.memberId}`, { method: "PATCH", body: values });
      await invalidate();
      toast.success(`Pay details saved for ${s.name}`);
      onClose();
    } catch (err) {
      handleFormError(err, form.setError);
    }
  });

  return (
    <Drawer
      open
      onClose={onClose}
      title={`Pay details · ${s.name}`}
      description={s.designation ?? s.roleName}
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
      <form onSubmit={onSubmit} className="space-y-6" noValidate>
        <section className="grid grid-cols-2 gap-4">
          <Field label="Wage type" className="col-span-2">
            {(p) => (
              <Select {...p} {...r("wageType")}>
                {WAGE_TYPES.map((w) => (
                  <option key={w} value={w}>
                    {WAGE_TYPE_LABELS[w]}
                  </option>
                ))}
              </Select>
            )}
          </Field>
          {wageType === "monthly" ? (
            <Field label="Monthly salary (gross, ₹)" required error={errors.monthlySalary?.message}>
              {(p) => <Input {...p} inputMode="decimal" placeholder="45000" {...r("monthlySalary")} />}
            </Field>
          ) : (
            <Field label="Daily rate (₹)" required error={errors.dailyRate?.message}>
              {(p) => <Input {...p} inputMode="decimal" placeholder="800" {...r("dailyRate")} />}
            </Field>
          )}
          <Field label="Overtime rate (₹/hour)" error={errors.overtimeRate?.message}>
            {(p) => <Input {...p} inputMode="decimal" placeholder="0" {...r("overtimeRate")} />}
          </Field>
          <Field label="Salary template" className="col-span-2" hint="Splits gross into earnings and works out PF, ESI and other deductions">
            {(p) => (
              <Select {...p} {...r("salaryTemplateId")}>
                <option value="">Company default</option>
                {templates.data?.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.name}
                    {t.isDefault ? " (default)" : ""}
                  </option>
                ))}
              </Select>
            )}
          </Field>
        </section>
        <section className="grid grid-cols-2 gap-4 border-t border-line pt-5">
          <Field label="Bank" error={errors.bankName?.message}>
            {(p) => <Input {...p} placeholder="HDFC Bank" {...r("bankName")} />}
          </Field>
          <Field label="Account number" error={errors.bankAccount?.message}>
            {(p) => <Input {...p} inputMode="numeric" {...r("bankAccount")} />}
          </Field>
          <Field label="IFSC" error={errors.ifsc?.message}>
            {(p) => <Input {...p} className="uppercase" maxLength={11} {...r("ifsc")} />}
          </Field>
          <Field label="PAN" error={errors.pan?.message}>
            {(p) => <Input {...p} className="uppercase" maxLength={10} {...r("pan")} />}
          </Field>
          <Field label="UAN (PF)" error={errors.uan?.message}>
            {(p) => <Input {...p} inputMode="numeric" {...r("uan")} />}
          </Field>
          <Field label="ESI number" error={errors.esiNumber?.message}>
            {(p) => <Input {...p} {...r("esiNumber")} />}
          </Field>
        </section>
        <button type="submit" hidden />
      </form>
    </Drawer>
  );
}
