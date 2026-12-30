"use client";

import { useParams } from "next/navigation";
import { useState } from "react";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { toast } from "sonner";
import { HandCoins, Plus } from "lucide-react";
import { salaryAdvanceSchema, type SalaryAdvanceInput } from "@offsite/shared";
import { api } from "@/lib/api";
import { usePermission } from "@/lib/company";
import { formatDate, formatINR } from "@/lib/format";
import { handleFormError } from "@/lib/forms";
import { Button } from "@/components/ui/button";
import { Field, Input, Select, Textarea } from "@/components/ui/form";
import { ConfirmDialog, Drawer } from "@/components/ui/overlay";
import { Badge, Card, EmptyState, ErrorState, RowMenu, Spinner } from "@/components/ui/misc";
import { localIso, useAdvances, useInvalidatePayroll, usePayrollAccounts, useStaffPay, type Advance } from "@/features/payroll/api";

export default function AdvancesPage() {
  const { companyId } = useParams<{ companyId: string }>();
  const advances = useAdvances();
  const invalidate = useInvalidatePayroll();
  const canCreate = usePermission("payroll", "create");
  const canDelete = usePermission("payroll", "delete");
  const [adding, setAdding] = useState(false);
  const [removing, setRemoving] = useState<Advance | null>(null);
  const outstanding = advances.data?.reduce((s, a) => s + a.outstanding, 0) ?? 0;

  return (
    <div>
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm text-muted">
          Money paid ahead of salary, recovered a fixed amount each payroll run.
          {outstanding > 0 && <span className="text-text"> Outstanding: {formatINR(outstanding)}</span>}
        </p>
        {canCreate && (
          <Button className="phone:w-full" onClick={() => setAdding(true)}>
            <Plus className="h-4 w-4" /> Give advance
          </Button>
        )}
      </div>
      <Card className="overflow-x-auto">
        {advances.isLoading ? (
          <Spinner label="Loading advances" />
        ) : advances.error ? (
          <ErrorState error={advances.error} onRetry={() => advances.refetch()} />
        ) : !advances.data?.length ? (
          <EmptyState icon={<HandCoins className="h-5 w-5" />} title="No salary advances">
            Advances you give are recorded as money out in Finance and recovered through payroll.
          </EmptyState>
        ) : (
          <table className="card-table w-full min-w-[640px] text-sm">
            <thead>
              <tr className="border-b border-line text-left text-xs text-muted">
                <th className="px-4 py-2.5 font-medium">Person</th>
                <th className="px-4 py-2.5 font-medium">Date</th>
                <th className="px-4 py-2.5 text-right font-medium">Advance</th>
                <th className="px-4 py-2.5 text-right font-medium">Per month</th>
                <th className="px-4 py-2.5 text-right font-medium">Recovered</th>
                <th className="px-4 py-2.5 text-right font-medium">Outstanding</th>
                <th className="w-12" />
              </tr>
            </thead>
            <tbody>
              {advances.data.map((a) => (
                <tr key={a.id} className="border-b border-line last:border-0">
                  <td className="px-4 py-2.5" data-cell="title">
                    <p className="font-medium">{a.name}</p>
                    {(a.note || a.account) && <p className="text-xs text-muted">{[a.note, a.account].filter(Boolean).join(" · ")}</p>}
                  </td>
                  <td className="px-4 py-2.5 text-muted" data-cell="meta">{formatDate(a.date)}</td>
                  <td className="num px-4 py-2.5 text-right phone:text-muted" data-cell="status" data-before="of">{formatINR(a.amount)}</td>
                  <td className="num px-4 py-2.5 text-right text-muted" data-cell={a.outstanding > 0 ? "meta" : undefined} data-after="a month">{formatINR(a.monthlyRecovery)}</td>
                  <td className="num px-4 py-2.5 text-right text-muted">{formatINR(a.recovered)}</td>
                  <td className="num px-4 py-2.5 text-right font-medium" data-cell="amount">{a.outstanding > 0 ? formatINR(a.outstanding) : <Badge tone="green">Recovered</Badge>}</td>
                  <td className="pr-2" data-cell="menu">
                    <RowMenu items={[{ label: "Delete", danger: true, onClick: () => setRemoving(a), hidden: !canDelete || a.recovered > 0 }]} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Card>
      {adding && <AdvanceDrawer onClose={() => setAdding(false)} />}
      <ConfirmDialog
        open={!!removing}
        onClose={() => setRemoving(null)}
        danger
        title="Delete this advance?"
        confirmLabel="Delete"
        message="The advance and its money-out entry in Finance will be removed."
        onConfirm={async () => {
          try {
            await api(`/companies/${companyId}/payroll/advances/${removing!.id}`, { method: "DELETE" });
            await invalidate();
            toast.success("Advance deleted");
            setRemoving(null);
          } catch (e) {
            toast.error((e as Error).message);
          }
        }}
      />
    </div>
  );
}

function AdvanceDrawer({ onClose }: { onClose: () => void }) {
  const { companyId } = useParams<{ companyId: string }>();
  const staff = useStaffPay();
  const accounts = usePayrollAccounts();
  const invalidate = useInvalidatePayroll();
  const form = useForm({
    resolver: zodResolver(salaryAdvanceSchema),
    defaultValues: { memberId: "", date: localIso(), amount: "", monthlyRecovery: "", accountId: "", note: "" } as unknown as SalaryAdvanceInput,
  });
  const { errors, isSubmitting } = form.formState;
  const r = form.register;

  const onSubmit = form.handleSubmit(async () => {
    try {
      // Send the raw form values: the parsed date would serialise as a timestamp.
      await api(`/companies/${companyId}/payroll/advances`, { method: "POST", body: form.getValues() });
      await invalidate();
      toast.success("Advance recorded");
      onClose();
    } catch (err) {
      handleFormError(err, form.setError);
    }
  });

  return (
    <Drawer
      open
      onClose={onClose}
      title="Give a salary advance"
      description="Recorded as money out in Finance and recovered from salary each month."
      width="max-w-lg"
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button onClick={onSubmit} loading={isSubmitting}>
            Save advance
          </Button>
        </>
      }
    >
      <form onSubmit={onSubmit} className="grid grid-cols-2 gap-4" noValidate>
        <Field label="Person" required error={errors.memberId?.message} className="col-span-2">
          {(p) => (
            <Select {...p} {...r("memberId")}>
              <option value="">Pick a person</option>
              {staff.data?.map((s) => (
                <option key={s.memberId} value={s.memberId}>
                  {s.name}
                </option>
              ))}
            </Select>
          )}
        </Field>
        <Field label="Date" required error={errors.date?.message}>
          {(p) => <Input {...p} type="date" {...r("date")} />}
        </Field>
        <Field label="Paid from" error={errors.accountId?.message}>
          {(p) => (
            <Select {...p} {...r("accountId")}>
              <option value="">No account</option>
              {accounts.data?.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.name}
                </option>
              ))}
            </Select>
          )}
        </Field>
        <Field label="Amount (₹)" required error={errors.amount?.message}>
          {(p) => <Input {...p} inputMode="decimal" {...r("amount")} />}
        </Field>
        <Field label="Recover per month (₹)" required error={errors.monthlyRecovery?.message}>
          {(p) => <Input {...p} inputMode="decimal" {...r("monthlyRecovery")} />}
        </Field>
        <Field label="Note" error={errors.note?.message} className="col-span-2">
          {(p) => <Textarea {...p} rows={2} {...r("note")} />}
        </Field>
        <button type="submit" hidden />
      </form>
    </Drawer>
  );
}
