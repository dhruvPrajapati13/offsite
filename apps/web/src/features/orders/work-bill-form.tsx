"use client";

import { useState } from "react";
import { toast } from "sonner";
import { boqAmount, computeInvoice, isInterState, round3 } from "@offsite/shared";
import { api } from "@/lib/api";
import { useCompanyId } from "@/lib/company";
import { formatINR } from "@/lib/format";
import { Button } from "@/components/ui/button";
import { Field, Input, Select, Textarea } from "@/components/ui/form";
import { Drawer } from "@/components/ui/overlay";
import { BillTotals } from "@/features/boq/bill-form";
import { fmtQty, str, today } from "@/features/boq/bits";
import { toNum, useApiErrors } from "@/features/materials/form-bits";
import { useParties } from "@/features/parties/api";
import { useCompanyProfile } from "@/features/settings/api";
import { AttachmentPicker, type FileDto } from "@/features/site/attachments";
import { ordersBase, useInvalidateOrders, type WorkBill, type WorkOrder } from "./api";

/** The subcontractor's bill for measured work. Mount it only while open. */
export function WorkBillFormDrawer({ projectId, order, bill, onClose }: { projectId: string; order: WorkOrder; bill?: WorkBill; onClose: () => void }) {
  const companyId = useCompanyId();
  const invalidate = useInvalidateOrders();
  const err = useApiErrors();
  const company = useCompanyProfile();
  const parties = useParties();
  const [saving, setSaving] = useState(false);
  const [files, setFiles] = useState<FileDto[]>(bill?.attachments ?? []);
  // While a bill is edited, what it already holds is free to bill again.
  const own = new Map(bill?.lines.map((l) => [l.itemId, l.quantity]) ?? []);
  const rows = order.items.map((item) => {
    const previous = round3(item.billedQty - (own.get(item.id) ?? 0));
    return { item, previous, left: Math.max(0, round3(item.doneQty - previous)) };
  });
  const [qty, setQty] = useState<Record<string, string>>(() => Object.fromEntries(rows.map((r) => [r.item.id, bill ? str(own.get(r.item.id)) : r.left > 0 ? str(r.left) : ""])));
  const [v, setV] = useState({
    reference: bill?.reference ?? "", date: bill?.date ?? today(), gst: bill ? (bill.interState ? "igst" : "split") : "auto", retentionPct: str((bill?.retentionPct ?? order.retentionPct) || ""),
    deduction: str(bill?.deduction || ""), deductionNote: bill?.deductionNote ?? "", roundOff: str(bill?.roundOff || ""), notes: bill?.notes ?? "",
  });
  const set = (k: keyof typeof v) => (e: { target: { value: string } }) => setV((x) => ({ ...x, [k]: e.target.value }));
  const auto = isInterState(company.data?.gstin, parties.data?.find((p) => p.id === order.party.id)?.gstin);
  const interState = v.gst === "auto" ? auto : v.gst === "igst";
  const lines = rows.map((r) => ({ itemId: r.item.id, quantity: qty[r.item.id]?.trim() ?? "" })).filter((l) => toNum(l.quantity) !== 0);
  const totals = computeInvoice({ lines: rows.map((r) => ({ amount: boqAmount(toNum(qty[r.item.id]), r.item.rate ?? 0, 0), gstRate: r.item.gstRate })), interState, retentionPct: v.retentionPct, deduction: v.deduction, roundOff: v.roundOff });

  async function save() {
    setSaving(true);
    try {
      const { gst, ...rest } = v;
      const base = `${ordersBase(companyId, projectId, "work-orders")}/${order.id}/bills`;
      await api(bill ? `${base}/${bill.id}` : base, { method: bill ? "PATCH" : "POST", version: bill?.version, body: { ...rest, interState: gst === "auto" ? null : interState, lines, attachmentIds: files.map((f) => f.id) } });
      await invalidate();
      toast.success(bill ? "Bill updated" : "Bill recorded");
      onClose();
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
      title={bill ? "Edit bill" : "New subcontractor bill"}
      description={`${order.party.name} · ${order.number}`}
      width="max-w-4xl"
      headerActions={
        <>
          <Button variant="ghost" onClick={onClose}>Cancel</Button>
          <Button onClick={save} loading={saving} disabled={!lines.length}>Save bill</Button>
        </>
      }
    >
      <div className="space-y-6 text-sm">
        <section className="grid grid-cols-2 gap-4">
          <Field label="Their bill no." error={err.get("reference")}>{(p) => <Input {...p} value={v.reference} onChange={set("reference")} />}</Field>
          <Field label="Bill date" required error={err.get("date")}>{(p) => <Input {...p} type="date" value={v.date} onChange={set("date")} />}</Field>
        </section>
        <section className="space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-sm font-semibold">Quantities to bill</h3>
            <p className="text-xs text-muted">Filled with everything measured and not yet billed. Change what you need.</p>
          </div>
          {err.get("lines") && <p className="text-xs text-red-600">{err.get("lines")}</p>}
          <div className="overflow-x-auto rounded-lg border border-line">
            <table className="card-table w-full min-w-[680px]">
              <thead>
                <tr className="border-b border-line text-left text-xs text-muted">
                  <th className="px-3 py-2 font-medium">Item</th>
                  <th className="w-32 px-3 py-2 font-medium">This bill</th>
                  <th className="px-3 py-2 text-right font-medium">Order</th>
                  <th className="px-3 py-2 text-right font-medium">Measured</th>
                  <th className="px-3 py-2 text-right font-medium">Previous</th>
                  <th className="px-3 py-2 text-right font-medium">Amount</th>
                </tr>
              </thead>
              <tbody>
                {rows.map(({ item, previous, left }) => {
                  const q = toNum(qty[item.id]);
                  const problem = err.get(`lines.${lines.findIndex((l) => l.itemId === item.id)}.quantity`);
                  return (
                    <tr key={item.id} className="border-b border-line align-top last:border-0">
                      <td data-cell="title" className="px-3 py-2.5">{item.description}<span className="block text-xs text-muted">{formatINR(item.rate, true)} per {item.unit} · {item.gstRate}% GST</span></td>
                      <td data-label="This bill" className="px-3 py-2">
                        <div>
                          <Input aria-label={`Quantity of ${item.description}`} inputMode="decimal" className="h-9 text-right phone:h-10 phone:w-32" value={qty[item.id] ?? ""} aria-invalid={!!problem || q > left} onChange={(e) => { err.clear(); setQty((x) => ({ ...x, [item.id]: e.target.value })); }} />
                          <span className={`mt-0.5 block text-xs ${q > left || problem ? "text-red-600" : "text-muted"}`}>{problem ?? `${fmtQty(left)} ${item.unit} measured, not billed`}</span>
                        </div>
                      </td>
                      <td className="num px-3 py-2.5 text-right">{fmtQty(item.quantity)}</td>
                      <td data-cell="meta" data-before="Measured" className="num px-3 py-2.5 text-right">{fmtQty(item.doneQty)}</td>
                      <td data-cell={previous ? "status" : undefined} data-after="billed before" className="num px-3 py-2.5 text-right">{fmtQty(previous)}</td>
                      <td data-cell="amount" className="num px-3 py-2.5 text-right">{formatINR(boqAmount(q, item.rate ?? 0, 0), true)}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </section>
        <section className="grid gap-5 border-t border-line pt-5 md:grid-cols-2">
          <div className="grid grid-cols-2 content-start gap-4">
            <Field label="GST type" className="col-span-2">
              {(p) => (
                <Select {...p} value={v.gst} onChange={set("gst")}>
                  {!bill && <option value="auto">From GST numbers ({auto ? "IGST" : "CGST + SGST"})</option>}
                  <option value="split">CGST + SGST (same state)</option>
                  <option value="igst">IGST (another state)</option>
                </Select>
              )}
            </Field>
            <Field label="Retention %" error={err.get("retentionPct")}>{(p) => <Input {...p} inputMode="decimal" value={v.retentionPct} onChange={set("retentionPct")} placeholder="0" />}</Field>
            <Field label="Round off (₹)" error={err.get("roundOff")}>{(p) => <Input {...p} inputMode="decimal" value={v.roundOff} onChange={set("roundOff")} placeholder="0" />}</Field>
            <Field label="Deduction (₹)" error={err.get("deduction")}>{(p) => <Input {...p} inputMode="decimal" value={v.deduction} onChange={set("deduction")} placeholder="0" />}</Field>
            <Field label="Deduction for" error={err.get("deductionNote")}>{(p) => <Input {...p} value={v.deductionNote} onChange={set("deductionNote")} placeholder="Material issued" />}</Field>
          </div>
          <BillTotals totals={totals} deductionNote={v.deductionNote} retentionPct={toNum(v.retentionPct)} />
        </section>
        <Field label="Notes" error={err.get("notes")}>{(p) => <Textarea {...p} rows={2} value={v.notes} onChange={set("notes")} />}</Field>
        <AttachmentPicker companyId={companyId} projectId={projectId} value={files} onChange={setFiles} label="Attach their bill or measurement sheet" />
      </div>
    </Drawer>
  );
}
