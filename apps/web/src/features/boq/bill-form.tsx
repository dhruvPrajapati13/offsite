"use client";

import { useState } from "react";
import { Plus, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { boqAmount, computeInvoice, INVOICE_KIND_LABELS, round3, type BoqDetail, type BoqInvoiceDetail, type InvoiceKind } from "@offsite/shared";
import { api } from "@/lib/api";
import { useCompanyId } from "@/lib/company";
import { formatINR } from "@/lib/format";
import { Button } from "@/components/ui/button";
import { Field, Input, Select, Textarea } from "@/components/ui/form";
import { Drawer } from "@/components/ui/overlay";
import { toNum, useApiErrors } from "@/features/materials/form-bits";
import { AttachmentPicker, type FileDto } from "@/features/site/attachments";
import { boqBase, useInvalidateBoq } from "./api";
import { fmtQty, GstSelect, str, SumRow, today } from "./bits";

type Extra = { description: string; quantity: string; unit: string; rate: string; gstRate: string; hsn: string };

/**
 * An RA bill (quantities done) or a milestone bill, as an invoice or as a proforma to show the client first.
 * Mount it only while open.
 */
export function BillFormDrawer({ projectId, boq, kind, proforma, bill, files: initialFiles = [], onClose, onSaved }: {
  projectId: string;
  boq: BoqDetail;
  kind: InvoiceKind;
  proforma?: boolean;
  bill?: BoqInvoiceDetail;
  files?: FileDto[];
  onClose: () => void;
  onSaved?: (id: string) => void;
}) {
  const companyId = useCompanyId();
  const invalidate = useInvalidateBoq();
  const err = useApiErrors();
  const [saving, setSaving] = useState(false);
  const [files, setFiles] = useState<FileDto[]>(initialFiles);
  // While a bill is edited, what it already holds is free to bill again.
  const own = new Map(bill?.lines.filter((l) => l.boqItemId).map((l) => [l.boqItemId!, l.quantity]) ?? []);
  const rows = boq.items.map((item) => {
    const previous = round3(item.billedQty - (own.get(item.id) ?? 0));
    return { item, previous, left: Math.max(0, round3(Math.min(item.doneQty, item.quantity) - previous)) };
  });
  const [qty, setQty] = useState<Record<string, string>>(() => Object.fromEntries(rows.map((r) => [r.item.id, bill ? str(own.get(r.item.id)) : kind === "ra" && r.left > 0 ? str(r.left) : ""])));
  const [milestoneIds, setMilestones] = useState<string[]>(bill?.lines.flatMap((l) => (l.milestoneId ? [l.milestoneId] : [])) ?? []);
  const [extras, setExtras] = useState<Extra[]>(bill?.lines.filter((l) => !l.boqItemId && !l.milestoneId).map((l) => ({ description: l.description, quantity: str(l.quantity), unit: str(l.unit), rate: str(l.rate), gstRate: str(l.gstRate), hsn: str(l.hsn) })) ?? []);
  const [v, setV] = useState({
    number: bill?.number ?? "", date: bill?.date ?? today(), gst: bill ? (bill.interState ? "igst" : "split") : "auto",
    retentionPct: str((bill?.retentionPct ?? boq.retentionPct) || ""), deduction: str(bill?.totals.deduction || ""), deductionNote: bill?.deductionNote ?? "", roundOff: str(bill?.totals.roundOff || ""), notes: bill?.notes ?? "",
  });
  const set = (k: keyof typeof v) => (e: { target: { value: string } }) => setV((x) => ({ ...x, [k]: e.target.value }));
  const interState = v.gst === "auto" ? boq.interState : v.gst === "igst";
  const lines = rows.map((r) => ({ boqItemId: r.item.id, quantity: qty[r.item.id]?.trim() ?? "" })).filter((l) => toNum(l.quantity) !== 0);
  const picked = boq.milestones.filter((m) => milestoneIds.includes(m.id));
  const totals = computeInvoice({
    lines: [
      ...(kind === "ra" ? rows.map((r) => ({ amount: boqAmount(toNum(qty[r.item.id]), r.item.saleRate, boq.discountPct), gstRate: r.item.gstRate })) : picked.map((m) => ({ amount: m.amount, gstRate: m.gstRate }))),
      ...extras.map((e) => ({ amount: toNum(e.quantity) * toNum(e.rate), gstRate: e.gstRate })),
    ],
    interState, retentionPct: v.retentionPct, deduction: v.deduction, roundOff: v.roundOff,
  });
  const name = proforma ? "proforma invoice" : INVOICE_KIND_LABELS[kind];

  async function save() {
    setSaving(true);
    try {
      const base = `${boqBase(companyId, projectId)}/${boq.id}/${proforma ? "proformas" : "invoices"}`;
      const saved = await api<{ id: string }>(bill ? `${base}/${bill.id}` : base, {
        method: bill ? "PATCH" : "POST",
        version: bill?.version,
        body: {
          kind, number: v.number, date: v.date, clientId: boq.client?.id, lines: kind === "ra" ? lines : [], milestoneIds: kind === "milestone" ? milestoneIds : [], extras,
          interState: v.gst === "auto" ? null : interState, retentionPct: v.retentionPct, deduction: v.deduction, deductionNote: v.deductionNote, roundOff: v.roundOff, notes: v.notes, attachmentIds: files.map((f) => f.id),
        },
      });
      await invalidate();
      toast.success(bill ? "Bill updated" : proforma ? "Proforma invoice saved" : `${name} raised`);
      onClose();
      onSaved?.(saved.id);
    } catch (e) {
      err.fail(e);
    } finally {
      setSaving(false);
    }
  }

  const visible = rows.filter((r) => r.left > 0 || own.has(r.item.id) || toNum(qty[r.item.id]) > 0);
  return (
    <Drawer
      open
      onClose={onClose}
      title={bill ? `Edit ${name}` : `New ${name}`}
      description={`${boq.client?.name ?? ""} · ${boq.number}`}
      width="max-w-4xl"
      headerActions={
        <>
          <Button variant="ghost" onClick={onClose}>Cancel</Button>
          <Button onClick={save} loading={saving} disabled={kind === "ra" ? !lines.length : !milestoneIds.length}>{proforma ? "Save proforma" : bill ? "Save" : "Raise bill"}</Button>
        </>
      }
    >
      <div className="space-y-6 text-sm">
        {proforma && <p className="rounded-lg bg-surface px-3 py-2 text-xs text-muted">A proforma shows the client what will be billed. It isn’t in any balance or GST figure until you convert it into an invoice.</p>}
        <section className="grid grid-cols-2 gap-4">
          <Field label={proforma ? "Proforma no." : "Invoice no."} error={err.get("number")}>{(p) => <Input {...p} value={v.number} onChange={set("number")} placeholder={proforma ? "Auto (PI-…)" : "Auto (INV-…)"} />}</Field>
          <Field label="Date" required error={err.get("date")}>{(p) => <Input {...p} type="date" value={v.date} onChange={set("date")} />}</Field>
        </section>

        {kind === "ra" ? (
          <section className="space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-sm font-semibold">Quantities to bill</h3>
              <p className="text-xs text-muted">Filled with everything done and not yet billed. Change what you need.</p>
            </div>
            {!visible.length ? (
              <p className="rounded-lg border border-dashed border-line-strong px-4 py-6 text-center text-muted">No work is done and unbilled yet. Record progress on the linked tasks, or measure the items.</p>
            ) : (
              <div className="overflow-x-auto rounded-lg border border-line">
                <table className="card-table w-full min-w-[680px]">
                  <thead>
                    <tr className="border-b border-line text-left text-xs text-muted">
                      <th className="px-3 py-2 font-medium">Item</th>
                      <th className="w-32 px-3 py-2 font-medium">This bill</th>
                      <th className="px-3 py-2 text-right font-medium">BOQ</th>
                      <th className="px-3 py-2 text-right font-medium">Previous</th>
                      <th className="px-3 py-2 text-right font-medium">Cumulative</th>
                      <th className="px-3 py-2 text-right font-medium">Amount</th>
                    </tr>
                  </thead>
                  <tbody>
                    {visible.map(({ item, previous, left }) => {
                      const q = toNum(qty[item.id]);
                      const index = lines.findIndex((l) => l.boqItemId === item.id);
                      const problem = err.get(`lines.${index}.quantity`);
                      return (
                        <tr key={item.id} className="border-b border-line align-top last:border-0">
                          <td data-cell="title" className="px-3 py-2.5">{item.name}<span className="block text-xs text-muted">{formatINR(item.saleRate, true)} per {item.unit} · {item.gstRate}% GST</span></td>
                          <td data-label="This bill" className="px-3 py-2">
                            <div>
                              <Input aria-label={`Quantity of ${item.name}`} inputMode="decimal" className="h-9 text-right phone:h-10 phone:w-32" value={qty[item.id] ?? ""} aria-invalid={!!problem || q > left} onChange={(e) => { err.clear(); setQty((x) => ({ ...x, [item.id]: e.target.value })); }} />
                              <span className={`mt-0.5 block text-xs ${q > left ? "text-red-600" : "text-muted"}`}>{fmtQty(left)} {item.unit} can be billed</span>
                            </div>
                          </td>
                          <td data-cell="meta" data-before="BOQ" className="num px-3 py-2.5 text-right">{fmtQty(item.quantity)}</td>
                          <td data-cell={previous ? "status" : undefined} data-after="billed before" className="num px-3 py-2.5 text-right">{fmtQty(previous)}</td>
                          <td className="num px-3 py-2.5 text-right">{fmtQty(round3(previous + q))}</td>
                          <td data-cell="amount" className="num px-3 py-2.5 text-right">{formatINR(boqAmount(q, item.saleRate, boq.discountPct), true)}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
            {boq.discountPct > 0 && <p className="text-xs text-muted">Amounts are after the BOQ discount of {boq.discountPct}%.</p>}
          </section>
        ) : (
          <section className="space-y-2">
            <h3 className="text-sm font-semibold">Milestones to bill</h3>
            <ul className="divide-y divide-line rounded-lg border border-line">
              {boq.milestones.map((m) => {
                const taken = !!m.invoice && m.invoice.id !== bill?.id;
                return (
                  <li key={m.id}>
                    <label className={`flex items-center gap-3 px-3 py-2.5 ${taken ? "opacity-60" : "cursor-pointer hover:bg-surface/70"}`}>
                      <input type="checkbox" className="accent-brand-600" disabled={taken} checked={milestoneIds.includes(m.id)} onChange={() => setMilestones((ids) => (ids.includes(m.id) ? ids.filter((x) => x !== m.id) : [...ids, m.id]))} />
                      <span className="min-w-0 flex-1">{m.name}<span className="block text-xs text-muted">{taken ? `Billed on ${m.invoice!.number ?? "an invoice"}` : `${m.gstRate}% GST`}</span></span>
                      <span className="num font-medium">{formatINR(m.amount, true)}</span>
                    </label>
                  </li>
                );
              })}
              {!boq.milestones.length && <li className="px-3 py-5 text-center text-muted">Add milestones to the BOQ first.</li>}
            </ul>
          </section>
        )}
        {(err.get("lines") || err.get("milestoneIds")) && <p className="text-xs text-red-600">{err.get("lines") ?? err.get("milestoneIds")}</p>}

        <section className="space-y-2">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-semibold">Work outside the BOQ</h3>
            <Button variant="secondary" size="sm" onClick={() => setExtras((x) => [...x, { description: "", quantity: "1", unit: "", rate: "", gstRate: "18", hsn: "" }])}><Plus className="h-3.5 w-3.5" /> Add line</Button>
          </div>
          {extras.map((e, i) => {
            const change = (patch: Partial<Extra>) => setExtras((xs) => xs.map((x, k) => (k === i ? { ...x, ...patch } : x)));
            return (
              <div key={i} className="grid grid-cols-6 gap-2 rounded-lg border border-line p-3 md:grid-cols-[1fr_80px_80px_110px_100px_auto] md:border-0 md:p-0">
                <Input className="phone:col-span-6" aria-label="Extra work" placeholder="Describe it" value={e.description} aria-invalid={!!err.get(`extras.${i}.description`)} onChange={(x) => change({ description: x.target.value })} />
                <Input className="phone:col-span-2" aria-label="Extra quantity" inputMode="decimal" placeholder="Qty" value={e.quantity} onChange={(x) => change({ quantity: x.target.value })} />
                <Input className="phone:col-span-2" aria-label="Extra unit" placeholder="Unit" value={e.unit} onChange={(x) => change({ unit: x.target.value })} />
                <Input className="phone:col-span-2" aria-label="Extra rate" inputMode="decimal" placeholder="Rate" value={e.rate} aria-invalid={!!err.get(`extras.${i}.rate`)} onChange={(x) => change({ rate: x.target.value })} />
                <GstSelect className="phone:col-span-5" aria-label="Extra GST" value={e.gstRate} onChange={(gstRate) => change({ gstRate })} />
                <Button variant="ghost" size="icon" className="mt-1 phone:mt-0 phone:justify-self-end" aria-label="Remove line" onClick={() => setExtras((xs) => xs.filter((_, k) => k !== i))}><Trash2 className="h-4 w-4" /></Button>
              </div>
            );
          })}
        </section>

        <section className="grid gap-5 border-t border-line pt-5 md:grid-cols-2">
          <div className="grid grid-cols-2 content-start gap-4">
            <Field label="GST type" className="col-span-2">
              {(p) => (
                <Select {...p} value={v.gst} onChange={set("gst")}>
                  {!bill && <option value="auto">From GST numbers ({boq.interState ? "IGST" : "CGST + SGST"})</option>}
                  <option value="split">CGST + SGST (same state)</option>
                  <option value="igst">IGST (another state)</option>
                </Select>
              )}
            </Field>
            <Field label="Retention %" error={err.get("retentionPct")}>{(p) => <Input {...p} inputMode="decimal" value={v.retentionPct} onChange={set("retentionPct")} placeholder="0" />}</Field>
            <Field label="Round off (₹)" error={err.get("roundOff")}>{(p) => <Input {...p} inputMode="decimal" value={v.roundOff} onChange={set("roundOff")} placeholder="0" />}</Field>
            <Field label="Deduction (₹)" error={err.get("deduction")}>{(p) => <Input {...p} inputMode="decimal" value={v.deduction} onChange={set("deduction")} placeholder="0" />}</Field>
            <Field label="Deduction for" error={err.get("deductionNote")}>{(p) => <Input {...p} value={v.deductionNote} onChange={set("deductionNote")} placeholder="Material supplied" />}</Field>
          </div>
          <BillTotals totals={totals} deductionNote={v.deductionNote} retentionPct={toNum(v.retentionPct)} />
        </section>

        <Field label="Notes" error={err.get("notes")}>{(p) => <Textarea {...p} rows={2} value={v.notes} onChange={set("notes")} />}</Field>
        {!proforma && <AttachmentPicker companyId={companyId} projectId={projectId} value={files} onChange={setFiles} label="Attach measurement sheet or certificate" />}
      </div>
    </Drawer>
  );
}

export function BillTotals({ totals: t, deductionNote, retentionPct }: { totals: Omit<ReturnType<typeof computeInvoice>, "lines">; deductionNote?: string | null; retentionPct: number }) {
  return (
    <dl className="h-fit space-y-1 rounded-lg bg-surface px-4 py-3 text-sm">
      <SumRow label="Before GST">{formatINR(t.subtotal, true)}</SumRow>
      {t.igst > 0 ? <SumRow label="IGST">{formatINR(t.igst, true)}</SumRow> : (t.cgst > 0 || t.sgst > 0) && (
        <>
          <SumRow label="CGST">{formatINR(t.cgst, true)}</SumRow>
          <SumRow label="SGST">{formatINR(t.sgst, true)}</SumRow>
        </>
      )}
      {t.deduction > 0 && <SumRow label={`Deduction${deductionNote ? ` (${deductionNote})` : ""}`}>−{formatINR(t.deduction, true)}</SumRow>}
      {t.roundOff !== 0 && <SumRow label="Round off">{formatINR(t.roundOff, true)}</SumRow>}
      <SumRow label="Total" strong>{formatINR(t.total, true)}</SumRow>
      {t.retention > 0 && (
        <>
          <SumRow label={`Retention held (${retentionPct}%)`}>−{formatINR(t.retention, true)}</SumRow>
          <SumRow label="Payable now" strong>{formatINR(t.dueNow, true)}</SumRow>
        </>
      )}
    </dl>
  );
}
