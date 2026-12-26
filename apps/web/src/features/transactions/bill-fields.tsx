"use client";

import { useState } from "react";
import { useForm, useWatch } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { companyTransactionSchema, PAYMENT_MODES, PAYMENT_MODE_LABELS, type CompanyTransactionInput } from "@offsite/shared";
import { formatINR } from "@/lib/format";
import { Field, Input, Select } from "@/components/ui/form";
import { OptionalField } from "@/features/materials/form-bits";
import { AccountSelect } from "@/features/finance/account-select";

// One schema for both places: a project's tab ignores projectId (the project comes from the URL).
export const useTransactionForm = (defaultValues: CompanyTransactionInput) => useForm({ resolver: zodResolver(companyTransactionSchema), defaultValues });
export type TransactionFormApi = ReturnType<typeof useTransactionForm>;

const ADJUSTMENTS = [
  { name: "charges", label: "Additional charges", hint: "Freight, loading or similar" },
  { name: "discount", label: "Discount", hint: "Taken off after GST" },
  { name: "deduction", label: "Deduction", hint: "Held back or recovered from them" },
  { name: "roundOff", label: "Round off", hint: "Up to ₹10, plus or minus" },
] as const;

/** Charges, discount, deduction and round-off of a purchase bill, each shown once it is asked for. */
export function BillAdjustments({ form }: { form: TransactionFormApi }) {
  const { errors } = form.formState;
  const [shown, setShown] = useState(() => ADJUSTMENTS.filter((a) => Number(form.getValues(a.name)) !== 0).map((a) => a.name as string));
  return (
    <div className="flex flex-wrap items-start gap-x-5 gap-y-3">
      {ADJUSTMENTS.map(({ name, label, hint }) => (
        <OptionalField
          key={name}
          label={`Add ${label.toLowerCase()}`}
          shown={shown.includes(name)}
          onShow={() => setShown((s) => [...s, name])}
          onHide={() => {
            setShown((s) => s.filter((x) => x !== name));
            form.setValue(name, "", { shouldDirty: true, shouldValidate: form.formState.isSubmitted });
          }}
        >
          <Field label={`${label} (₹)`} hint={hint} error={errors[name]?.message}>
            {(p) => <Input {...p} inputMode={name === "roundOff" ? "text" : "decimal"} className="w-44" placeholder="0" {...form.register(name)} />}
          </Field>
        </OptionalField>
      ))}
    </div>
  );
}

/** What is paid while the bill is entered. It is saved as a payment of its own that settles the bill; the rest stays due. */
export function PaidNow({ form, total }: { form: TransactionFormApi; total: number }) {
  const { errors } = form.formState;
  const [paid, mode, accountId] = useWatch({ control: form.control, name: ["paidAmount", "paymentMode", "accountId"] });
  const [open, setOpen] = useState(false);
  const amount = Number(paid) || 0;
  const due = Math.round((total - amount) * 100) / 100;
  return (
    <section className="space-y-3 rounded-lg border border-line p-4">
      <label className="flex cursor-pointer items-center gap-2 text-sm font-medium">
        <input
          type="checkbox"
          className="accent-brand-600"
          checked={open}
          onChange={(e) => {
            setOpen(e.target.checked);
            form.setValue("paidAmount", e.target.checked && total > 0 ? String(total) : "", { shouldDirty: true });
            if (!e.target.checked) form.setValue("accountId", "");
          }}
        />
        Paid now, in full or part
      </label>
      {open && (
        <div className="grid grid-cols-2 gap-4">
          <Field label="Amount paid (₹)" required error={errors.paidAmount?.message}>
            {(p) => <Input {...p} inputMode="decimal" {...form.register("paidAmount")} />}
          </Field>
          <Field label="Payment method" error={errors.paymentMode?.message}>
            {(p) => (
              <Select {...p} {...form.register("paymentMode")}>
                <option value="">Not specified</option>
                {PAYMENT_MODES.map((m) => (
                  <option key={m} value={m}>
                    {PAYMENT_MODE_LABELS[m]}
                  </option>
                ))}
              </Select>
            )}
          </Field>
          <Field label="Paid from" required error={errors.accountId?.message}>
            {(p) => <AccountSelect {...p} required mode={mode} value={accountId ?? ""} onChange={(v) => form.setValue("accountId", v, { shouldDirty: true, shouldValidate: form.formState.isSubmitted })} />}
          </Field>
          {mode === "cheque" && <ChequeDate form={form} />}
        </div>
      )}
      <p className="text-xs text-muted">
        {amount > total
          ? `${formatINR(amount - total, true)} more than the bill: it stays with them as an advance.`
          : due > 0
            ? `${formatINR(due, true)} stays due. The whole bill counts as cost now; only what is paid counts as money out.`
            : "Nothing stays due."}
      </p>
    </section>
  );
}

export function ChequeDate({ form }: { form: TransactionFormApi }) {
  return (
    <Field label="Cheque date" error={form.formState.errors.chequeDate?.message} hint="The date written on it">
      {(p) => <Input {...p} type="date" {...form.register("chequeDate")} />}
    </Field>
  );
}
