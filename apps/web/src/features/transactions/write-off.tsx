"use client";

import { useState } from "react";
import { toast } from "sonner";
import { MAX_ROUNDING, WRITE_OFF_KIND_LABELS, WRITE_OFF_KINDS, type WriteOffKind } from "@offsite/shared";
import { api } from "@/lib/api";
import { useCompanyId } from "@/lib/company";
import { formatINR } from "@/lib/format";
import { Button } from "@/components/ui/button";
import { Field, Input, Select, Textarea } from "@/components/ui/form";
import { Dialog } from "@/components/ui/overlay";
import { useApiErrors } from "@/features/materials/form-bits";
import { txBase, useInvalidateMoney, type Transaction, type TxScope } from "./api";

const today = () => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(new Date());

/** Writes off what is left on a bill or invoice. Mount it only while open. */
export function WriteOffDialog({ scope, bill, onClose }: { scope: TxScope; bill: Pick<Transaction, "id" | "type"> & { billPayment: { balanceDue: number } | null }; onClose: () => void }) {
  const companyId = useCompanyId();
  const invalidate = useInvalidateMoney();
  const err = useApiErrors();
  // Kept from when it opened: the bill behind refreshes to nothing due before this closes.
  const [due] = useState(bill.billPayment!.balanceDue);
  const invoice = bill.type === "sales_invoice";
  const [v, setV] = useState({ kind: (due <= MAX_ROUNDING ? "rounding" : "discount") as WriteOffKind, date: today(), amount: String(due), notes: "" });
  const [saving, setSaving] = useState(false);
  const set = (k: keyof typeof v) => (e: { target: { value: string } }) => setV((x) => ({ ...x, [k]: e.target.value }));

  async function save() {
    setSaving(true);
    try {
      await api(`${txBase(companyId, scope)}/write-off`, { method: "POST", body: { ...v, billId: bill.id } });
      await invalidate();
      toast.success("Written off");
      onClose();
    } catch (e) {
      err.fail(e);
    } finally {
      setSaving(false);
    }
  }

  return (
    <Dialog
      open
      onClose={onClose}
      title={invoice ? "Write off from this invoice" : "Write off from this bill"}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>Cancel</Button>
          <Button onClick={save} loading={saving}>Write off</Button>
        </>
      }
    >
      <div className="space-y-4 text-text">
        <p className="text-sm text-muted">
          {formatINR(due, true)} is still due. {invoice ? "What you write off will never be received, and lowers this project’s income." : "What you write off will never be paid, and lowers this project’s cost."}
        </p>
        <div className="grid grid-cols-2 gap-4">
          <Field label="Reason" error={err.get("kind")}>
            {(p) => (
              <Select {...p} value={v.kind} onChange={set("kind")}>
                {WRITE_OFF_KINDS.filter((k) => invoice || k !== "bad_debt").map((k) => <option key={k} value={k}>{WRITE_OFF_KIND_LABELS[k]}</option>)}
              </Select>
            )}
          </Field>
          <Field label="Date" required error={err.get("date")}>{(p) => <Input {...p} type="date" max={today()} value={v.date} onChange={set("date")} />}</Field>
          <Field label="Amount (₹)" required error={err.get("amount") ?? err.get("billId")} className="col-span-2">{(p) => <Input {...p} inputMode="decimal" value={v.amount} onChange={set("amount")} />}</Field>
          <Field label="Notes" error={err.get("notes")} className="col-span-2">{(p) => <Textarea {...p} rows={2} value={v.notes} onChange={set("notes")} />}</Field>
        </div>
      </div>
    </Dialog>
  );
}
