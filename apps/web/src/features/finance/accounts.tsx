"use client";

import { useState } from "react";
import { useForm, useWatch } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { toast } from "sonner";
import { ACCOUNT_TYPES, ACCOUNT_TYPE_LABELS, accountSchema, transferSchema, type AccountInput, type TransferInput } from "@offsite/shared";
import { Download } from "lucide-react";
import { api, downloadFile } from "@/lib/api";
import { useCompanyId } from "@/lib/company";
import { formatDate, formatINR } from "@/lib/format";
import { handleFormError } from "@/lib/forms";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Field, Input, Select, Textarea } from "@/components/ui/form";
import { Drawer } from "@/components/ui/overlay";
import { EmptyState, ErrorState, Spinner } from "@/components/ui/misc";
import { useInvalidateFinance, useStatement, type AccountRow } from "./api";

function todayIso() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

/** Add or edit a bank/cash account. Mounts fresh on each open. */
export function AccountFormDrawer(props: { open: boolean; account?: AccountRow; onClose: () => void }) {
  return props.open ? <AccountForm {...props} /> : null;
}

function AccountForm({ account, onClose }: { account?: AccountRow; onClose: () => void }) {
  const companyId = useCompanyId();
  const invalidate = useInvalidateFinance();
  const form = useForm({
    resolver: zodResolver(accountSchema),
    defaultValues: {
      name: account?.name ?? "",
      type: account?.type ?? "bank",
      bankName: account?.bankName ?? "",
      accountNumber: account?.accountNumber ?? "",
      ifsc: account?.ifsc ?? "",
      holderName: account?.holderName ?? "",
      bankAddress: account?.bankAddress ?? "",
      iban: account?.iban ?? "",
      upiId: account?.upiId ?? "",
      overdraftLimit: account?.overdraftLimit === null || account === undefined ? "" : String(account.overdraftLimit),
      openingBalance: account ? String(account.openingBalance) : "",
    } satisfies AccountInput,
  });
  const { errors, isSubmitting } = form.formState;
  const r = form.register;
  const type = useWatch({ control: form.control, name: "type" });

  const onSubmit = form.handleSubmit(async (values) => {
    try {
      const url = `/companies/${companyId}/finance/accounts${account ? `/${account.id}` : ""}`;
      await api(url, { method: account ? "PATCH" : "POST", version: account?.version, body: values });
      await invalidate();
      toast.success(account ? "Account updated" : "Account added");
      onClose();
    } catch (err) {
      handleFormError(err, form.setError);
    }
  });

  return (
    <Drawer
      open
      onClose={onClose}
      title={account ? "Edit account" : "New account"}
      description="Payments and expenses can name the account the money moved through."
      width="max-w-lg"
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button onClick={onSubmit} loading={isSubmitting}>
            {account ? "Save changes" : "Add account"}
          </Button>
        </>
      }
    >
      <form onSubmit={onSubmit} className="grid grid-cols-2 gap-4" noValidate>
        <Field label="Type" error={errors.type?.message}>
          {(p) => (
            <Select {...p} {...r("type")}>
              {ACCOUNT_TYPES.map((t) => (
                <option key={t} value={t}>
                  {ACCOUNT_TYPE_LABELS[t]}
                </option>
              ))}
            </Select>
          )}
        </Field>
        <Field label="Name" required error={errors.name?.message}>
          {(p) => <Input {...p} placeholder={type === "cash" ? "Site cash" : "HDFC Current A/c"} {...r("name")} />}
        </Field>
        {type === "bank" && (
          <>
            <Field label="Bank" error={errors.bankName?.message}>
              {(p) => <Input {...p} {...r("bankName")} />}
            </Field>
            <Field label="Account number" error={errors.accountNumber?.message}>
              {(p) => <Input {...p} inputMode="numeric" {...r("accountNumber")} />}
            </Field>
            <Field label="IFSC" error={errors.ifsc?.message}>
              {(p) => <Input {...p} className="uppercase" maxLength={11} {...r("ifsc")} />}
            </Field>
            <Field label="Account holder" error={errors.holderName?.message}>
              {(p) => <Input {...p} {...r("holderName")} />}
            </Field>
            <Field label="UPI ID" error={errors.upiId?.message}>
              {(p) => <Input {...p} placeholder="name@bank" {...r("upiId")} />}
            </Field>
            <Field label="IBAN" error={errors.iban?.message} hint="For payments from abroad">
              {(p) => <Input {...p} className="uppercase" {...r("iban")} />}
            </Field>
            <Field label="Branch address" error={errors.bankAddress?.message} className="col-span-2">
              {(p) => <Textarea {...p} rows={2} {...r("bankAddress")} />}
            </Field>
            <Field label="Overdraft limit (₹)" error={errors.overdraftLimit?.message} hint="You’re warned when the balance goes further below zero">
              {(p) => <Input {...p} inputMode="decimal" placeholder="None" {...r("overdraftLimit")} />}
            </Field>
          </>
        )}
        <Field label="Opening balance (₹)" error={errors.openingBalance?.message} hint="Balance on the day you start using Offsite" className={type === "bank" ? "" : "col-span-2"}>
          {(p) => <Input {...p} inputMode="decimal" placeholder="0" {...r("openingBalance")} />}
        </Field>
        <button type="submit" hidden />
      </form>
    </Drawer>
  );
}

/** Move money between two accounts. Mounts fresh on each open. */
export function TransferDrawer(props: { open: boolean; accounts: AccountRow[]; fromId?: string; onClose: () => void }) {
  return props.open ? <TransferForm {...props} /> : null;
}

function TransferForm({ accounts, fromId, onClose }: { accounts: AccountRow[]; fromId?: string; onClose: () => void }) {
  const companyId = useCompanyId();
  const invalidate = useInvalidateFinance();
  const form = useForm({
    resolver: zodResolver(transferSchema),
    defaultValues: {
      fromAccountId: fromId ?? accounts[0]?.id ?? "",
      toAccountId: accounts.find((a) => a.id !== (fromId ?? accounts[0]?.id))?.id ?? "",
      amount: "",
      date: todayIso(),
      reference: "",
      notes: "",
    } satisfies TransferInput,
  });
  const { errors, isSubmitting } = form.formState;
  const r = form.register;

  const onSubmit = form.handleSubmit(async (values) => {
    try {
      await api(`/companies/${companyId}/finance/transfers`, { method: "POST", body: { ...values, date: form.getValues("date") } });
      await invalidate();
      toast.success("Transfer recorded");
      onClose();
    } catch (err) {
      handleFormError(err, form.setError);
    }
  });

  const options = accounts.map((a) => (
    <option key={a.id} value={a.id}>
      {a.name} ({formatINR(a.balance)})
    </option>
  ));
  return (
    <Drawer
      open
      onClose={onClose}
      title="Transfer between accounts"
      description="For example, cash withdrawn from the bank for site expenses."
      width="max-w-lg"
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button onClick={onSubmit} loading={isSubmitting}>
            Record transfer
          </Button>
        </>
      }
    >
      <form onSubmit={onSubmit} className="grid grid-cols-2 gap-4" noValidate>
        <Field label="From" required error={errors.fromAccountId?.message}>
          {(p) => <Select {...p} {...r("fromAccountId")}>{options}</Select>}
        </Field>
        <Field label="To" required error={errors.toAccountId?.message}>
          {(p) => <Select {...p} {...r("toAccountId")}>{options}</Select>}
        </Field>
        <Field label="Amount (₹)" required error={errors.amount?.message}>
          {(p) => <Input {...p} inputMode="decimal" placeholder="0" {...r("amount")} />}
        </Field>
        <Field label="Date" required error={errors.date?.message}>
          {(p) => <Input {...p} type="date" max={todayIso()} {...r("date")} />}
        </Field>
        <Field label="Reference" error={errors.reference?.message} className="col-span-2" hint="Cheque or UTR number">
          {(p) => <Input {...p} {...r("reference")} />}
        </Field>
        <Field label="Notes" error={errors.notes?.message} className="col-span-2">
          {(p) => <Textarea {...p} rows={2} {...r("notes")} />}
        </Field>
        <button type="submit" hidden />
      </form>
    </Drawer>
  );
}

function monthStart() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-01`;
}

/** Account statement: opening balance, each movement with a running balance, closing balance. */
export function StatementDrawer({ account, onClose }: { account: AccountRow | null; onClose: () => void }) {
  const [range, setRange] = useState({ from: monthStart(), to: todayIso() });
  const companyId = useCompanyId();
  const [exporting, setExporting] = useState(false);
  const q = useStatement(account?.id ?? null, range);

  async function exportXlsx() {
    setExporting(true);
    try {
      const params = new URLSearchParams(Object.entries(range).filter(([, v]) => v));
      await downloadFile(`/companies/${companyId}/finance/accounts/${account!.id}/statement/export?${params}`, "account-statement.xlsx");
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setExporting(false);
    }
  }
  const s = q.data;
  return (
    <Drawer open={!!account} onClose={onClose} title={account ? `${account.name} statement` : "Statement"} width="max-w-3xl">
      <div className="space-y-4">
        <div className="flex flex-wrap items-end gap-2">
          <label className="text-xs text-muted phone:w-0 phone:grow">
            <span className="mb-1 block">From</span>
            <Input type="date" className="w-40 phone:w-full" value={range.from} max={range.to || undefined} onChange={(e) => setRange((r) => ({ ...r, from: e.target.value }))} />
          </label>
          <label className="text-xs text-muted phone:w-0 phone:grow">
            <span className="mb-1 block">To</span>
            <Input type="date" className="w-40 phone:w-full" value={range.to} min={range.from || undefined} onChange={(e) => setRange((r) => ({ ...r, to: e.target.value }))} />
          </label>
          <Button variant="ghost" className="phone:ml-auto" onClick={() => setRange({ from: "", to: "" })}>
            All time
          </Button>
          <Button variant="secondary" className="ml-auto phone:ml-0" onClick={exportXlsx} loading={exporting} disabled={!s}>
            <Download className="h-4 w-4" /> Export
          </Button>
        </div>
        {q.isLoading ? (
          <Spinner label="Loading statement" />
        ) : q.error || !s ? (
          <ErrorState error={q.error} onRetry={() => q.refetch()} />
        ) : (
          <>
            <div className="grid grid-cols-2 gap-3 rounded-lg bg-surface px-4 py-3 text-sm sm:grid-cols-4">
              <Figure label="Opening">{formatINR(s.openingBalance, true)}</Figure>
              <Figure label="In" tone="text-emerald-700">
                {formatINR(s.totalIn, true)}
              </Figure>
              <Figure label="Out">
                {formatINR(s.totalOut, true)}
              </Figure>
              <Figure label="Closing">{formatINR(s.closingBalance, true)}</Figure>
            </div>
            {!s.entries.length ? (
              <EmptyState title="Nothing moved in this period" />
            ) : (
              <div className="overflow-x-auto rounded-lg border border-line">
                <table className="card-table w-full text-sm">
                  <thead>
                    <tr className="border-b border-line text-left text-xs text-muted">
                      <th className="px-3 py-2 font-medium">Date</th>
                      <th className="px-3 py-2 font-medium">Details</th>
                      <th className="px-3 py-2 text-right font-medium">In</th>
                      <th className="px-3 py-2 text-right font-medium">Out</th>
                      <th className="px-3 py-2 text-right font-medium">Balance</th>
                    </tr>
                  </thead>
                  <tbody>
                    {s.entries.map((e) => (
                      <tr key={`${e.kind}-${e.id}`} className="border-b border-line last:border-0">
                        <td data-cell="meta" className="whitespace-nowrap px-3 py-2 text-muted">{formatDate(e.date)}</td>
                        <td data-cell="title" className="px-3 py-2">
                          <p className="max-w-72 truncate phone:max-w-none phone:whitespace-normal">{e.description}</p>
                          {(e.projectName || e.reference) && <p className="text-xs text-muted">{[e.projectName, e.reference].filter(Boolean).join(" · ")}</p>}
                        </td>
                        <td data-cell={e.moneyIn ? "amount" : undefined} data-before="+" className="num px-3 py-2 text-right text-emerald-700">{e.moneyIn ? formatINR(e.moneyIn, true) : ""}</td>
                        <td data-cell={e.moneyOut ? "amount" : undefined} data-before="−" className="num px-3 py-2 text-right">{e.moneyOut ? formatINR(e.moneyOut, true) : ""}</td>
                        <td data-cell="status" data-before="Balance" className={cn("num px-3 py-2 text-right", e.balance < 0 && "text-red-700")}>{formatINR(e.balance, true)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </>
        )}
      </div>
    </Drawer>
  );
}

function Figure({ label, tone, children }: { label: string; tone?: string; children: React.ReactNode }) {
  return (
    <div>
      <p className="text-xs text-muted">{label}</p>
      <p className={cn("num font-medium", tone)}>{children}</p>
    </div>
  );
}
