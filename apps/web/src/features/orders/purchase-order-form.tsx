"use client";

import { useState } from "react";
import { PackagePlus } from "lucide-react";
import { toast } from "sonner";
import { computeMaterialBill, isInterState, round2 } from "@offsite/shared";
import { api } from "@/lib/api";
import { useCompanyId } from "@/lib/company";
import { formatINR } from "@/lib/format";
import { Button } from "@/components/ui/button";
import { Field, Input, Select, Textarea } from "@/components/ui/form";
import { Drawer } from "@/components/ui/overlay";
import { GstSelect, str, SumRow, today } from "@/features/boq/bits";
import { Labelled, LineCard, toNum, useApiErrors } from "@/features/materials/form-bits";
import { MaterialPickerDrawer } from "@/features/materials/material-picker";
import { PartySelect } from "@/features/materials/party-select";
import type { RequestRow } from "@/features/materials/api";
import { useParties } from "@/features/parties/api";
import { useCompanyProfile } from "@/features/settings/api";
import { AttachmentPicker, type FileDto } from "@/features/site/attachments";
import { ordersBase, useInvalidateOrders, type PurchaseOrder } from "./api";

interface Line {
  material: { id: string; name: string; unit: string };
  request: { lineId: string; number: string } | null;
  quantity: string;
  rate: string;
  discount: string;
  gstRate: string;
  specs: string;
}

const newLine = (material: Line["material"], extra: Partial<Line> = {}): Line => ({ material, request: null, quantity: "", rate: "", discount: "", gstRate: "18", specs: "", ...extra });

/** A purchase order, new (blank or from approved requests) or being changed. Mount it only while open. */
export function PurchaseOrderFormDrawer({ projectId, order, requests = [], onClose, onSaved }: {
  projectId: string;
  order?: PurchaseOrder;
  requests?: RequestRow[];
  onClose: () => void;
  onSaved?: (id: string) => void;
}) {
  const companyId = useCompanyId();
  const invalidate = useInvalidateOrders();
  const err = useApiErrors();
  const parties = useParties();
  const company = useCompanyProfile();
  const [saving, setSaving] = useState(false);
  const [picking, setPicking] = useState(false);
  const [files, setFiles] = useState<FileDto[]>(order?.attachments ?? []);
  const [lines, setLines] = useState<Line[]>(() =>
    order
      ? order.lines.map((l) => newLine(l.material, { request: l.request, quantity: str(l.quantity), rate: str(l.rate), discount: str(l.discount || ""), gstRate: str(l.gstRate), specs: l.specs ?? "" }))
      : requests.map((r) => newLine(r.material, { request: { lineId: r.lineId, number: r.number }, quantity: str(Math.max(0, r.quantity - Math.max(r.ordered, r.received)) || ""), specs: r.specs ?? "" })),
  );
  const [v, setV] = useState({
    number: order?.number ?? "", date: order?.date ?? today(), deliveryDate: order?.deliveryDate ?? "", vendorId: order?.vendor.id ?? requests.find((r) => r.orderedParty)?.orderedParty?.id ?? "",
    deliverTo: order?.deliverTo ?? "", gst: order ? (order.interState ? "igst" : "split") : "auto", charges: str(order?.totals?.charges || ""), roundOff: str(order?.totals?.roundOff || ""), terms: order?.terms ?? "", notes: order?.notes ?? "",
  });
  const set = (k: keyof typeof v) => (e: { target: { value: string } }) => setV((x) => ({ ...x, [k]: e.target.value }));
  const change = (i: number, patch: Partial<Line>) => { err.clear(); setLines((ls) => ls.map((l, k) => (k === i ? { ...l, ...patch } : l))); };
  const auto = isInterState(company.data?.gstin, parties.data?.find((p) => p.id === v.vendorId)?.gstin);
  const interState = v.gst === "auto" ? auto : v.gst === "igst";
  const totals = computeMaterialBill({ interState, lines, charges: v.charges, discount: 0, deduction: 0 });
  const total = round2(totals.total + toNum(v.roundOff));

  async function save() {
    setSaving(true);
    try {
      const base = ordersBase(companyId, projectId, "purchase-orders");
      const { gst, ...rest } = v;
      const saved = await api<{ id: string; approvalStatus: string }>(order ? `${base}/${order.id}` : base, {
        method: order ? "PATCH" : "POST",
        version: order?.version,
        body: {
          ...rest,
          interState: gst === "auto" ? null : interState,
          lines: lines.map((l) => ({ materialId: l.material.id, requestLineId: l.request?.lineId ?? null, quantity: l.quantity, rate: l.rate, discount: l.discount, gstRate: l.gstRate, specs: l.specs })),
          attachmentIds: files.map((f) => f.id),
        },
      });
      await invalidate();
      toast.success(saved.approvalStatus === "pending" ? "Saved and sent for approval" : order ? "Purchase order updated" : "Purchase order raised");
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
      title={order ? `Edit ${order.number}` : "New purchase order"}
      description="Goods are received and billed against it."
      width="max-w-3xl"
      headerActions={
        <>
          <Button variant="ghost" onClick={onClose}>Cancel</Button>
          <Button onClick={save} loading={saving} disabled={!lines.length || !v.vendorId}>{order ? "Save" : "Raise order"}</Button>
        </>
      }
    >
      <div className="space-y-6 text-sm">
        <section className="grid grid-cols-2 gap-4">
          <div className="col-span-2 space-y-1.5">
            <p className="text-[13px] font-medium">Vendor</p>
            <PartySelect value={v.vendorId} onChange={(vendorId) => setV((x) => ({ ...x, vendorId }))} required placeholder="Select vendor" error={err.get("vendorId")} />
          </div>
          <Field label="Order no." error={err.get("number")}>{(p) => <Input {...p} value={v.number} onChange={set("number")} placeholder="Auto (PO-…)" />}</Field>
          <Field label="Order date" required error={err.get("date")}>{(p) => <Input {...p} type="date" value={v.date} onChange={set("date")} />}</Field>
          <Field label="Deliver by" error={err.get("deliveryDate")}>{(p) => <Input {...p} type="date" min={v.date} value={v.deliveryDate} onChange={set("deliveryDate")} />}</Field>
          <Field label="Deliver to" error={err.get("deliverTo")}>{(p) => <Input {...p} value={v.deliverTo} onChange={set("deliverTo")} placeholder="Site address or gate" />}</Field>
        </section>

        <section className="space-y-2">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-semibold">Materials ({lines.length})</h3>
            <Button variant="secondary" size="sm" onClick={() => setPicking(true)}><PackagePlus className="h-3.5 w-3.5" /> Add material</Button>
          </div>
          {err.get("lines") && <p className="text-xs text-red-600">{err.get("lines")}</p>}
          {!lines.length && <p className="rounded-lg border border-dashed border-line-strong px-4 py-6 text-center text-muted">Add materials here, or start from the approved requests in the Material tab.</p>}
          {lines.map((l, i) => {
            const problem = ["quantity", "rate", "requestLineId", "materialId"].map((f) => err.get(`lines.${i}.${f}`)).find(Boolean);
            return (
              <LineCard key={i} title={l.material.name} subtitle={l.request ? `For ${l.request.number}` : undefined} right={<span className="num font-semibold">{formatINR(totals.lines[i]?.taxable ?? 0, true)}</span>} onRemove={() => setLines((ls) => ls.filter((_, k) => k !== i))}>
                <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                  <Labelled label={`Quantity (${l.material.unit})`}><Input inputMode="decimal" value={l.quantity} aria-invalid={!!err.get(`lines.${i}.quantity`)} onChange={(e) => change(i, { quantity: e.target.value })} /></Labelled>
                  <Labelled label="Rate (₹)"><Input inputMode="decimal" value={l.rate} aria-invalid={!!err.get(`lines.${i}.rate`)} onChange={(e) => change(i, { rate: e.target.value })} placeholder="0" /></Labelled>
                  <Labelled label="Discount %"><Input inputMode="decimal" value={l.discount} onChange={(e) => change(i, { discount: e.target.value })} placeholder="0" /></Labelled>
                  <Labelled label="GST"><GstSelect value={l.gstRate} onChange={(gstRate) => change(i, { gstRate })} /></Labelled>
                </div>
                <Input className="mt-2" aria-label={`Specifications of ${l.material.name}`} value={l.specs} onChange={(e) => change(i, { specs: e.target.value })} placeholder="Brand, grade or size (optional)" />
                {problem && <p className="mt-1 text-xs text-red-600">{problem}</p>}
              </LineCard>
            );
          })}
        </section>

        <section className="grid gap-5 border-t border-line pt-5 md:grid-cols-2">
          <div className="grid grid-cols-2 content-start gap-4">
            <Field label="GST type" className="col-span-2">
              {(p) => (
                <Select {...p} value={v.gst} onChange={set("gst")}>
                  {!order && <option value="auto">From GST numbers ({auto ? "IGST" : "CGST + SGST"})</option>}
                  <option value="split">CGST + SGST (same state)</option>
                  <option value="igst">IGST (another state)</option>
                </Select>
              )}
            </Field>
            <Field label="Freight and other (₹)" error={err.get("charges")}>{(p) => <Input {...p} inputMode="decimal" value={v.charges} onChange={set("charges")} placeholder="0" />}</Field>
            <Field label="Round off (₹)" error={err.get("roundOff")}>{(p) => <Input {...p} inputMode="decimal" value={v.roundOff} onChange={set("roundOff")} placeholder="0" />}</Field>
          </div>
          <OrderTotals totals={{ ...totals, charges: toNum(v.charges), roundOff: toNum(v.roundOff), total }} />
        </section>

        <Field label="Terms" error={err.get("terms")} hint="Printed on the order">{(p) => <Textarea {...p} rows={3} value={v.terms} onChange={set("terms")} />}</Field>
        <Field label="Notes" error={err.get("notes")} hint="For your team; not printed">{(p) => <Textarea {...p} rows={2} value={v.notes} onChange={set("notes")} />}</Field>
        <AttachmentPicker companyId={companyId} projectId={projectId} value={files} onChange={setFiles} label="Attach quotation" />
      </div>
      <MaterialPickerDrawer open={picking} onClose={() => setPicking(false)} mode="library" projectId={projectId} onPick={(picked) => setLines((ls) => [...ls, ...picked.map((p) => newLine(p.material, { specs: p.material.specs ?? "" }))])} />
    </Drawer>
  );
}

export function OrderTotals({ totals: t }: { totals: { subtotal: number; cgst: number; sgst: number; igst: number; charges: number; roundOff: number; total: number } }) {
  return (
    <dl className="h-fit space-y-1 rounded-lg bg-surface px-4 py-3 text-sm">
      <SumRow label="Before GST">{formatINR(t.subtotal, true)}</SumRow>
      {t.igst > 0 && <SumRow label="IGST">{formatINR(t.igst, true)}</SumRow>}
      {t.cgst > 0 && <><SumRow label="CGST">{formatINR(t.cgst, true)}</SumRow><SumRow label="SGST">{formatINR(t.sgst, true)}</SumRow></>}
      {t.charges > 0 && <SumRow label="Freight and other">{formatINR(t.charges, true)}</SumRow>}
      {t.roundOff !== 0 && <SumRow label="Round off">{formatINR(t.roundOff, true)}</SumRow>}
      <SumRow label="Total" strong>{formatINR(t.total, true)}</SumRow>
    </dl>
  );
}
