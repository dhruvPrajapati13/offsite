"use client";

import { useMemo, useState } from "react";
import { ArrowRight } from "lucide-react";
import { toast } from "sonner";
import { PAYMENT_MODES, PAYMENT_MODE_LABELS } from "@offsite/shared";
import { api } from "@/lib/api";
import { useCompanyId } from "@/lib/company";
import { formatINR } from "@/lib/format";
import { Button } from "@/components/ui/button";
import { Field, Input, Select, Textarea } from "@/components/ui/form";
import { Drawer } from "@/components/ui/overlay";
import { AutoNumberField } from "@/components/common/auto-number-field";
import { ProjectPickerDialog } from "@/features/finance/project-picker";
import { PartySelect } from "@/features/materials/party-select";
import { useApiErrors } from "@/features/materials/form-bits";
import { useParties } from "@/features/parties/api";
import { useProject } from "@/features/projects/api";
import { useMasters } from "@/features/settings/api";
import { AttachmentPicker, type FileDto } from "@/features/site/attachments";
import { txBase, useInvalidateMoney, useNextPaymentNumber, useOpenBills, type TransactionDetail, type TxScope } from "./api";
import { allocate, SettleBills } from "./settle-bills";

interface Props {
  scope: TxScope;
  transaction?: TransactionDetail;
  /** "I received": the money came to this party, the person entering it. */
  receiver?: { id: string; name: string };
  onClose: () => void;
}

const today = () => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(new Date());

/** One party paid another directly. Both balances move and no company account does. Mount it only while open. */
export function PartyPaymentDrawer(props: Props) {
  const [projectId, setProjectId] = useState<string | null | undefined>("projectId" in props.scope ? props.scope.projectId : props.transaction ? props.transaction.project?.id ?? null : undefined);
  if (projectId === undefined) return <ProjectPickerDialog onPick={setProjectId} onClose={props.onClose} />;
  return <PartyPaymentForm {...props} projectId={projectId} />;
}

function PartyPaymentForm({ scope, transaction: t, receiver, onClose, projectId }: Props & { projectId: string | null }) {
  const companyId = useCompanyId();
  const invalidate = useInvalidateMoney();
  const err = useApiErrors();
  const project = useProject(projectId ?? "");
  const parties = useParties();
  const costCodes = useMasters("cost-codes");
  const nextNumber = useNextPaymentNumber("party_payment", !t);
  const [v, setV] = useState({
    number: t?.number ?? "", date: t?.date ?? today(), chargedToPartyId: t?.chargedTo?.id ?? "", partyId: t?.party?.id ?? receiver?.id ?? "", amount: t ? String(t.total) : "",
    paymentMode: t?.paymentMode ?? "", chequeDate: t?.chequeDate ?? "", costCodeId: t?.costCodeId ?? "", reference: t?.reference ?? "", notes: t?.notes ?? "",
  });
  const [bills, setBills] = useState<string[]>(t?.settles.filter((x) => x.billType === "purchase").map((x) => x.billId) ?? []);
  const [invoices, setInvoices] = useState<string[]>(t?.settles.filter((x) => x.billType === "sales_invoice").map((x) => x.billId) ?? []);
  const [files, setFiles] = useState<FileDto[]>(t?.attachments ?? []);
  const [saving, setSaving] = useState(false);
  const set = (k: keyof typeof v, value: string) => setV((x) => ({ ...x, [k]: value }));
  const amount = Number(v.amount) || 0;
  const open = { projectId: projectId ?? undefined, excludePaymentId: t?.id };
  const theirBills = useOpenBills(scope, v.partyId, { ...open, type: "purchase" });
  const theirInvoices = useOpenBills(scope, v.chargedToPartyId, { ...open, type: "sales_invoice" });
  // The whole amount counts on each side: what the company owes one, and what the other owes the company.
  const billSplit = useMemo(() => allocate(theirBills.data ?? [], bills, amount), [theirBills.data, bills, amount]);
  const invoiceSplit = useMemo(() => allocate(theirInvoices.data ?? [], invoices, amount), [theirInvoices.data, invoices, amount]);
  const nameOf = (id: string) => (id === receiver?.id ? receiver.name : parties.data?.find((p) => p.id === id)?.name);
  const [payer, payee] = [nameOf(v.chargedToPartyId), nameOf(v.partyId)];

  async function save() {
    setSaving(true);
    try {
      const base = txBase(companyId, scope);
      await api(t ? `${base}/${t.id}` : base, {
        method: t ? "PATCH" : "POST",
        version: t?.version,
        body: {
          ...v, type: "party_payment", projectId,
          settlements: [...billSplit.lines, ...invoiceSplit.lines].filter((l) => l.amount > 0).map((l) => ({ billId: l.bill.id, amount: l.amount })),
          attachmentIds: files.map((f) => f.id),
        },
      });
      await invalidate();
      toast.success(t ? "Transaction updated" : receiver ? "Money received saved" : "Party to party payment saved");
      onClose();
    } catch (e) {
      err.fail(e);
    } finally {
      setSaving(false);
    }
  }
  const toggle = (setList: typeof setBills) => (id: string) => setList((list) => (list.includes(id) ? list.filter((x) => x !== id) : [...list, id]));

  return (
    <Drawer
      open
      onClose={onClose}
      title={t ? "Edit party to party" : receiver ? "I received" : "Party to party"}
      description={projectId ? project.data?.name : "Company (office)"}
      headerActions={
        <>
          <Button variant="ghost" onClick={onClose}>Cancel</Button>
          <Button onClick={save} loading={saving}>Save</Button>
        </>
      }
    >
      <div className="space-y-6">
        <p className="rounded-lg bg-surface px-3 py-2 text-xs text-muted">
          {receiver ? "Money a party gave you. It stays with you as petty cash, and lowers what they owe." : "For money that went straight from one party to another, e.g. the client paying your supplier. Both balances change; no company account does."}
        </p>
        <section className="grid grid-cols-2 gap-4">
          <AutoNumberField label="Payment number" required error={err.get("number")} value={v.number} suggested={t?.number ?? nextNumber.data?.number} onChange={(x) => set("number", x)} />
          <Field label="Payment date" required error={err.get("date")}>{(p) => <Input {...p} type="date" max={today()} value={v.date} onChange={(e) => set("date", e.target.value)} />}</Field>
          <Field label="From (who paid)" required className="col-span-2 sm:col-span-1">
            {() => <PartySelect label="From party" first="client" required value={v.chargedToPartyId} exclude={v.partyId} error={err.get("chargedToPartyId")} onChange={(id) => { set("chargedToPartyId", id); setInvoices([]); }} />}
          </Field>
          <Field label="To (who received)" required className="col-span-2 sm:col-span-1">
            {(p) => receiver ? <Input {...p} readOnly value={`${receiver.name} (you)`} /> : <PartySelect label="To party" required value={v.partyId} exclude={v.chargedToPartyId} error={err.get("partyId")} onChange={(id) => { set("partyId", id); setBills([]); }} />}
          </Field>
          <Field label="Amount (₹)" required error={err.get("amount")} className="col-span-2">{(p) => <Input {...p} inputMode="decimal" placeholder="0" value={v.amount} onChange={(e) => set("amount", e.target.value)} />}</Field>
        </section>
        {payer && payee && amount > 0 && (
          <p className="flex flex-wrap items-center gap-1.5 text-sm">
            <strong>{payer}</strong> <ArrowRight className="h-3.5 w-3.5 text-muted" aria-label="paid" /> <strong>{payee}</strong> <span className="num">{formatINR(amount, true)}</span>
          </p>
        )}
        {!!v.chargedToPartyId && !!theirInvoices.data?.length && (
          <SettleBills title={`Invoices of ${payer ?? "the payer"} it settles`} invoices note={false} loading={theirInvoices.isLoading} allocation={invoiceSplit} selected={invoices} onToggle={toggle(setInvoices)} />
        )}
        {!receiver && !!v.partyId && !!theirBills.data?.length && (
          <SettleBills title={`Bills of ${payee ?? "the receiver"} it settles`} invoices={false} note={false} loading={theirBills.isLoading} allocation={billSplit} selected={bills} onToggle={toggle(setBills)} />
        )}
        {err.get("settlements") && <p className="text-xs text-red-600">{err.get("settlements")}</p>}
        <section className="grid grid-cols-2 gap-4">
          <Field label="Payment method" error={err.get("paymentMode")}>
            {(p) => (
              <Select {...p} value={v.paymentMode} onChange={(e) => set("paymentMode", e.target.value)}>
                <option value="">Not specified</option>
                {PAYMENT_MODES.map((m) => <option key={m} value={m}>{PAYMENT_MODE_LABELS[m]}</option>)}
              </Select>
            )}
          </Field>
          <Field label="Reference no." error={err.get("reference")} hint="Cheque, UTR or receipt no.">{(p) => <Input {...p} value={v.reference} onChange={(e) => set("reference", e.target.value)} />}</Field>
          {v.paymentMode === "cheque" && <Field label="Cheque date" error={err.get("chequeDate")}>{(p) => <Input {...p} type="date" value={v.chequeDate} onChange={(e) => set("chequeDate", e.target.value)} />}</Field>}
          <Field label="Cost code" error={err.get("costCodeId")}>
            {(p) => (
              <Select {...p} value={v.costCodeId} onChange={(e) => set("costCodeId", e.target.value)}>
                <option value="">None</option>
                {costCodes.data?.map((c) => <option key={c.id} value={c.id}>{c.code} · {c.name}</option>)}
              </Select>
            )}
          </Field>
        </section>
        <Field label="Notes" error={err.get("notes")}>{(p) => <Textarea {...p} rows={2} value={v.notes} onChange={(e) => set("notes", e.target.value)} />}</Field>
        <AttachmentPicker companyId={companyId} projectId={projectId} value={files} onChange={setFiles} label="Attach receipt" />
      </div>
    </Drawer>
  );
}
