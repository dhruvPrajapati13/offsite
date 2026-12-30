"use client";

import { useState } from "react";
import { Plus, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { computeTransactionTotals, isInterState } from "@offsite/shared";
import { api } from "@/lib/api";
import { useCompanyId } from "@/lib/company";
import { formatINR } from "@/lib/format";
import { Button } from "@/components/ui/button";
import { Field, Input, Select, Textarea } from "@/components/ui/form";
import { Drawer } from "@/components/ui/overlay";
import { useApiErrors } from "@/features/materials/form-bits";
import { PartySelect } from "@/features/materials/party-select";
import { useParties } from "@/features/parties/api";
import { useProject } from "@/features/projects/api";
import { useCompanyProfile } from "@/features/settings/api";
import { proformasBase, useInvalidateBoq, type ProformaDetail } from "./api";
import { GstSelect, str, SumRow, today } from "./bits";

const EMPTY = { description: "", quantity: "1", unit: "", rate: "" };

/** A proforma typed line by line, with no BOQ behind it. Mount it only while open. */
export function ProformaFormDrawer({ projectId, proforma: p0, onClose, onSaved }: { projectId: string; proforma?: ProformaDetail; onClose: () => void; onSaved?: (id: string) => void }) {
  const companyId = useCompanyId();
  const invalidate = useInvalidateBoq();
  const err = useApiErrors();
  const project = useProject(projectId);
  const parties = useParties();
  const company = useCompanyProfile();
  const [v, setV] = useState({ number: p0?.number ?? "", date: p0?.date ?? today(), clientId: p0?.clientId ?? "", gstRate: str(p0?.gstRate ?? 18), gst: p0 ? (p0.interState ? "igst" : "split") : "auto", notes: p0?.notes ?? "" });
  const [items, setItems] = useState(p0?.lines.map((l) => ({ description: l.description, quantity: str(l.quantity), unit: str(l.unit), rate: str(l.rate) })) ?? [EMPTY]);
  const [saving, setSaving] = useState(false);
  const set = (k: keyof typeof v, value: string) => setV((x) => ({ ...x, [k]: value }));
  const change = (i: number, patch: Partial<typeof EMPTY>) => {
    err.clear();
    setItems((xs) => xs.map((x, k) => (k === i ? { ...x, ...patch } : x)));
  };
  const auto = isInterState(company.data?.gstin, parties.data?.find((p) => p.id === v.clientId)?.gstin);
  const interState = v.gst === "auto" ? auto : v.gst === "igst";
  const totals = computeTransactionTotals({ type: "sales_invoice", items, gstRate: v.gstRate, interState });

  async function save() {
    setSaving(true);
    try {
      const { gst, ...rest } = v;
      const saved = await api<{ id: string }>(`${proformasBase(companyId, projectId)}${p0 ? `/${p0.id}` : ""}`, {
        method: p0 ? "PATCH" : "POST",
        version: p0?.version,
        body: { ...rest, gstRate: Number(v.gstRate), interState: gst === "auto" ? null : interState, items },
      });
      await invalidate();
      toast.success(p0 ? "Proforma updated" : "Proforma invoice saved");
      onClose();
      onSaved?.(saved.id);
    } catch (e) {
      err.fail(e);
    } finally {
      setSaving(false);
    }
  }

  return (
    <Drawer
      open
      onClose={onClose}
      title={p0 ? `Edit ${p0.number}` : "New proforma invoice"}
      description={project.data?.name}
      width="max-w-3xl"
      headerActions={
        <>
          <Button variant="ghost" onClick={onClose}>Cancel</Button>
          <Button onClick={save} loading={saving}>Save proforma</Button>
        </>
      }
    >
      <div className="space-y-6 text-sm">
        <p className="rounded-lg bg-surface px-3 py-2 text-xs text-muted">A proforma shows the client what will be billed. It isn’t in any balance or GST figure until you convert it into an invoice. To bill quantities from a BOQ, raise it from the BOQ.</p>
        <section className="grid grid-cols-2 gap-4">
          <Field label="Proforma no." error={err.get("number")}>{(p) => <Input {...p} value={v.number} onChange={(e) => set("number", e.target.value)} placeholder="Auto (PI-…)" />}</Field>
          <Field label="Date" required error={err.get("date")}>{(p) => <Input {...p} type="date" value={v.date} onChange={(e) => set("date", e.target.value)} />}</Field>
          <Field label="Client" required className="col-span-2">{() => <PartySelect label="Client" first="client" required placeholder="Pick the client" value={v.clientId} error={err.get("clientId")} onChange={(id) => set("clientId", id)} />}</Field>
        </section>
        <section className="space-y-2">
          <h3 className="text-sm font-semibold">Items</h3>
          {items.map((item, i) => (
            <div key={i} className="grid grid-cols-6 gap-2 rounded-lg border border-line p-3 md:grid-cols-[1fr_90px_90px_120px_110px_auto] md:items-center md:border-0 md:p-0">
              <Input className="phone:col-span-6" aria-label={`Item ${i + 1}`} placeholder="Work or item" value={item.description} aria-invalid={!!err.get(`items.${i}.description`)} onChange={(e) => change(i, { description: e.target.value })} />
              <Input className="phone:col-span-2" aria-label={`Quantity ${i + 1}`} inputMode="decimal" placeholder="Qty" value={item.quantity} aria-invalid={!!err.get(`items.${i}.quantity`)} onChange={(e) => change(i, { quantity: e.target.value })} />
              <Input className="phone:col-span-2" aria-label={`Unit ${i + 1}`} placeholder="Unit" value={item.unit} onChange={(e) => change(i, { unit: e.target.value })} />
              <Input className="phone:col-span-2" aria-label={`Rate ${i + 1}`} inputMode="decimal" placeholder="Rate (₹)" value={item.rate} aria-invalid={!!err.get(`items.${i}.rate`)} onChange={(e) => change(i, { rate: e.target.value })} />
              <span className="num self-center text-right phone:col-span-5 phone:text-left phone:font-medium">{formatINR(totals.items[i]?.amount ?? 0, true)}</span>
              <Button variant="ghost" size="icon" className="phone:justify-self-end" aria-label={`Remove item ${i + 1}`} disabled={items.length === 1} onClick={() => setItems((xs) => xs.filter((_, k) => k !== i))}><Trash2 className="h-4 w-4" /></Button>
            </div>
          ))}
          <Button variant="secondary" size="sm" onClick={() => setItems((xs) => [...xs, EMPTY])}><Plus className="h-3.5 w-3.5" /> Add item</Button>
          {err.get("items") && <p className="text-xs text-red-600">{err.get("items")}</p>}
        </section>
        <section className="grid gap-5 border-t border-line pt-5 sm:grid-cols-2">
          <div className="grid content-start gap-4">
            <Field label="GST" error={err.get("gstRate")}>{(p) => <GstSelect id={p.id} value={v.gstRate} onChange={(x) => set("gstRate", x)} />}</Field>
            <Field label="GST type">
              {(p) => (
                <Select {...p} value={v.gst} onChange={(e) => set("gst", e.target.value)}>
                  {!p0 && <option value="auto">From GST numbers ({auto ? "IGST" : "CGST + SGST"})</option>}
                  <option value="split">CGST + SGST (same state)</option>
                  <option value="igst">IGST (another state)</option>
                </Select>
              )}
            </Field>
          </div>
          <dl className="h-fit space-y-1.5 rounded-lg bg-surface px-4 py-3">
            <SumRow label="Subtotal">{formatINR(totals.subtotal, true)}</SumRow>
            {interState ? <SumRow label="IGST">{formatINR(totals.igst, true)}</SumRow> : <><SumRow label="CGST">{formatINR(totals.cgst, true)}</SumRow><SumRow label="SGST">{formatINR(totals.sgst, true)}</SumRow></>}
            <SumRow label="Total" strong>{formatINR(totals.total, true)}</SumRow>
          </dl>
        </section>
        <Field label="Notes" error={err.get("notes")}>{(p) => <Textarea {...p} rows={2} value={v.notes} onChange={(e) => set("notes", e.target.value)} />}</Field>
      </div>
    </Drawer>
  );
}
