"use client";

import { useMemo, useState } from "react";
import { CloudUpload } from "lucide-react";
import { toast } from "sonner";
import { PAYMENT_MODE_LABELS, STAFF_PARTY_TYPES } from "@offsite/shared";
import { api } from "@/lib/api";
import { useCompany, usePermission } from "@/lib/company";
import { formatINR } from "@/lib/format";
import { cn } from "@/lib/utils";
import { AutoNumberField } from "@/components/common/auto-number-field";
import { MoreDetails } from "@/components/common/more-details";
import { Button } from "@/components/ui/button";
import { Field, Input, Textarea } from "@/components/ui/form";
import { Drawer } from "@/components/ui/overlay";
import { usePettyCashOptions } from "@/features/finance/api";
import { useApiErrors } from "@/features/materials/form-bits";
import { PartySelect } from "@/features/materials/party-select";
import { useProject } from "@/features/projects/api";
import { AttachmentPicker, type FileDto } from "@/features/site/attachments";
import { txBase, useInvalidateMoney, useNextPaymentNumber, useOpenBills, type TxScope } from "./api";
import { allocate, SettleBills } from "./settle-bills";

const today = () => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(new Date());
const METHODS = ["cash", "bank_transfer", "cheque"] as const;

/**
 * "I paid" and "I received" for a Supervisor: money out of, or into, what they hold themselves. No company account is
 * asked for or moved. Mount it only while open.
 */
export function MyMoneyDrawer({ scope, projectId, received, onClose }: { scope: TxScope; projectId: string | null; received: boolean; onClose: () => void }) {
  const company = useCompany()!;
  const invalidate = useInvalidateMoney();
  const err = useApiErrors();
  const project = useProject(projectId ?? "");
  const mine = usePettyCashOptions(true);
  const me = mine.data?.[0];
  const seesBooks = usePermission("finance", "view");
  const [toParty, setToParty] = useState(false);
  const type = received ? "party_payment" : toParty ? "payment_out" : "expense";
  const withParty = received || toParty;
  const nextNumber = useNextPaymentNumber(type, true);
  const [v, setV] = useState({ number: "", date: today(), partyId: "", amount: "", paymentMode: received ? "cash" : "", chequeDate: "", reference: "", notes: "" });
  const [bills, setBills] = useState<string[]>([]);
  const [files, setFiles] = useState<FileDto[]>([]);
  const [more, setMore] = useState(false);
  const [saving, setSaving] = useState(false);
  const set = (k: keyof typeof v, value: string) => setV((x) => ({ ...x, [k]: value }));
  const amount = Number(v.amount) || 0;
  const openBills = useOpenBills(scope, withParty ? v.partyId : "", { type: received ? "sales_invoice" : "purchase", projectId: projectId ?? undefined });
  const split = useMemo(() => allocate(openBills.data ?? [], bills, amount), [openBills.data, bills, amount]);
  const due = withParty && v.partyId ? openBills.data?.length ?? 0 : 0;

  async function save() {
    setSaving(true);
    try {
      // The first time, their own party is added: it is what keeps the balance of the money they hold.
      const own = me?.id ?? (await api<{ id: string }>(`/companies/${company.id}/parties/team-members`, { method: "POST", body: { memberId: company.memberId } })).id;
      const { partyId, ...rest } = v;
      await api(txBase(company.id, scope), {
        method: "POST",
        body: {
          ...rest,
          type,
          projectId,
          partyId: received ? own : toParty ? partyId : "",
          chargedToPartyId: received ? partyId : own,
          reference: withParty ? v.reference : "",
          chequeDate: v.paymentMode === "cheque" ? v.chequeDate : "",
          settlements: withParty ? split.lines.filter((l) => l.amount > 0).map((l) => ({ billId: l.bill.id, amount: l.amount })) : [],
          attachmentIds: files.map((f) => f.id),
        },
      });
      await invalidate();
      toast.success(received ? "Money received saved" : "Payment saved");
      onClose();
    } catch (e) {
      err.fail(e);
    } finally {
      setSaving(false);
    }
  }

  const note = (
    <Field label={received ? "Description" : "Note"} error={err.get("notes")}>
      {(p) => <Textarea {...p} rows={2} value={v.notes} onChange={(e) => set("notes", e.target.value)} />}
    </Field>
  );
  const settle = due > 0 && (
    <SettleBills invoices={received} note={false} loading={false} allocation={split} selected={bills} error={err.get("settlements")} onToggle={(id) => setBills((list) => (list.includes(id) ? list.filter((x) => x !== id) : [...list, id]))} />
  );
  const summary = due > 0 ? `${due} open ${received ? "invoice" : "bill"}${due === 1 ? "" : "s"}` : v.notes.trim() && !received ? "Note added" : "";

  return (
    <Drawer
      open
      onClose={onClose}
      title={received ? "I received" : "I paid"}
      description={projectId ? project.data?.name : "Company (office)"}
      width="max-w-xl"
      headerActions={
        <>
          <Button variant="ghost" onClick={onClose}>Cancel</Button>
          <Button onClick={save} loading={saving} disabled={mine.isLoading}>Save</Button>
        </>
      }
    >
      <form
        className="space-y-5"
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          if (!saving && !mine.isLoading) void save();
        }}
      >
        <section className="grid grid-cols-2 gap-4">
          <AutoNumberField key={type} label={type === "expense" ? "Receipt no." : "Payment number"} required error={err.get("number")} value={v.number} suggested={nextNumber.data?.number} onChange={(x) => set("number", x)} />
          <Field label="Payment date" required error={err.get("date")}>{(p) => <Input {...p} type="date" max={today()} value={v.date} onChange={(e) => set("date", e.target.value)} />}</Field>
          {!received && (
            <div className="col-span-2 grid grid-cols-2 gap-2" role="radiogroup" aria-label="What you paid for">
              {[{ value: false, label: "Site expense" }, { value: true, label: "Party payment" }].map((o) => (
                <Choice
                  key={o.label}
                  name="i-paid"
                  label={o.label}
                  checked={toParty === o.value}
                  onPick={() => {
                    setToParty(o.value);
                    setBills([]);
                    set("number", "");
                    err.clear();
                  }}
                />
              ))}
            </div>
          )}
          {withParty && (
            <Field label={received ? "Payment from" : "Party name"} required className="col-span-2">
              {() => (
                <PartySelect
                  label={received ? "Payment from" : "Party name"}
                  first={received ? "client" : "vendor"}
                  required
                  value={v.partyId}
                  exclude={me?.id}
                  // Another person's petty cash is theirs to give, unless this one keeps the books.
                  without={received && !seesBooks ? STAFF_PARTY_TYPES : undefined}
                  error={err.get(received ? "chargedToPartyId" : "partyId")}
                  onChange={(id) => {
                    set("partyId", id);
                    setBills([]);
                  }}
                />
              )}
            </Field>
          )}
          <Field label="Amount (₹)" required error={err.get("amount")} className="col-span-2" hint={!received && me && me.pettyCash > 0 ? `You have ${formatINR(me.pettyCash)} petty cash` : undefined}>
            {(p) => <Input {...p} inputMode="decimal" placeholder="0" value={v.amount} onChange={(e) => set("amount", e.target.value)} />}
          </Field>
          {received && (
            <fieldset className="col-span-2">
              <legend className="mb-1.5 text-[13px] font-medium">Payment method</legend>
              <div className="grid grid-cols-3 gap-2">
                {METHODS.map((m) => <Choice key={m} name="i-received" label={PAYMENT_MODE_LABELS[m]} checked={v.paymentMode === m} onPick={() => set("paymentMode", m)} />)}
              </div>
              {err.get("paymentMode") && <p className="mt-1 text-xs text-red-600">{err.get("paymentMode")}</p>}
            </fieldset>
          )}
          {v.paymentMode === "cheque" && (
            <Field label="Cheque date" className="col-span-2" error={err.get("chequeDate")}>{(p) => <Input {...p} type="date" value={v.chequeDate} onChange={(e) => set("chequeDate", e.target.value)} />}</Field>
          )}
          {received && <div className="col-span-2">{note}</div>}
          {withParty && <Field label="Reference no." error={err.get("reference")} className="col-span-2">{(p) => <Input {...p} value={v.reference} onChange={(e) => set("reference", e.target.value)} />}</Field>}
        </section>
        {(!received || due > 0) && (
          <MoreDetails open={more || !!err.get("settlements") || (!received && !!err.get("notes"))} onToggle={() => setMore((o) => !o)} summary={summary}>
            <div className="space-y-4">
              {!received && note}
              {settle}
            </div>
          </MoreDetails>
        )}
        <AttachmentPicker
          companyId={company.id}
          projectId={projectId}
          value={files}
          onChange={setFiles}
          trigger={(pick, busy, full) => (
            <button
              type="button"
              onClick={pick}
              disabled={busy || full}
              className="flex w-full items-center justify-center gap-2 rounded-lg border border-dashed border-line-strong bg-surface px-4 py-5 text-sm text-muted transition-colors hover:border-brand-500 hover:text-brand-700 disabled:opacity-60"
            >
              {busy ? "Uploading…" : "Upload files"} <CloudUpload className="h-5 w-5 text-brand-700" aria-hidden />
            </button>
          )}
        />
        <button type="submit" hidden />
      </form>
    </Drawer>
  );
}

/** One of a few answers, as a box with a radio button. */
function Choice({ name, label, checked, onPick }: { name: string; label: string; checked: boolean; onPick: () => void }) {
  return (
    <label className={cn("flex min-h-11 cursor-pointer items-center gap-2 rounded-lg px-3 py-2 text-sm ring-1 ring-inset phone:px-2.5", checked ? "bg-brand-50 text-brand-700 ring-brand-300" : "ring-line hover:bg-surface")}>
      <input type="radio" name={name} className="shrink-0 accent-brand-600" checked={checked} onChange={onPick} />
      {label}
    </label>
  );
}
