"use client";

import { useMemo, useState } from "react";
import { toast } from "sonner";
import { PackagePlus } from "lucide-react";
import { computeMaterialBill, isInterState } from "@offsite/shared";
import { api } from "@/lib/api";
import { useCompanyId } from "@/lib/company";
import { formatINR } from "@/lib/format";
import { Button } from "@/components/ui/button";
import { Field, Input, Select, Textarea } from "@/components/ui/form";
import { Drawer } from "@/components/ui/overlay";
import { GstSelect, SumRow } from "@/features/boq/bits";
import { useParties } from "@/features/parties/api";
import { useCompanyProfile } from "@/features/settings/api";
import { AttachmentPicker, type FileDto } from "@/features/site/attachments";
import { fmtQty, projectBase, todayIso, useInvalidateMaterials, useProjectMaterials, type MaterialView } from "./api";
import { LineCard, OptionalField, QtyInput, toNum, useApiErrors } from "./form-bits";
import { MaterialPickerDrawer } from "./material-picker";
import { PartySelect } from "./party-select";

interface Line {
  material: MaterialView;
  quantity: string;
  rate: string;
  gstRate: string;
  discount: string;
}

/** Material sold from site stock: an invoice to the buyer that also takes the stock out. Mount it only while open. */
export function MaterialSaleDrawer({ projectId, onClose }: { projectId: string; onClose: () => void }) {
  const companyId = useCompanyId();
  const invalidate = useInvalidateMaterials();
  const err = useApiErrors();
  const company = useCompanyProfile();
  const parties = useParties();
  const stockList = useProjectMaterials(projectId);
  const stock = useMemo(() => new Map((stockList.data?.groups ?? []).flatMap((g) => g.items.map((i) => [i.material.id, i.stock] as const))), [stockList.data]);
  const [v, setV] = useState({ number: "", date: todayIso(), dueDate: "", partyId: "", gst: "auto", vehicleNo: "", eWayBillNo: "", notes: "" });
  const [lines, setLines] = useState<Line[]>([]);
  const [discount, setDiscount] = useState<string | null>(null);
  const [charges, setCharges] = useState<string | null>(null);
  const [roundOff, setRoundOff] = useState<string | null>(null);
  const [files, setFiles] = useState<FileDto[]>([]);
  const [picking, setPicking] = useState(false);
  const [saving, setSaving] = useState(false);
  const set = (k: keyof typeof v) => (e: { target: { value: string } }) => setV((x) => ({ ...x, [k]: e.target.value }));
  const update = (i: number, patch: Partial<Line>) => {
    err.clear();
    setLines((ls) => ls.map((l, k) => (k === i ? { ...l, ...patch } : l)));
  };
  const auto = isInterState(company.data?.gstin, parties.data?.find((p) => p.id === v.partyId)?.gstin);
  const interState = v.gst === "auto" ? auto : v.gst === "igst";
  const totals = computeMaterialBill({ lines, interState, discount, charges, roundOff });

  async function save() {
    setSaving(true);
    try {
      const { gst, ...rest } = v;
      await api(`${projectBase(companyId, projectId)}/material-bills/sales`, {
        method: "POST",
        body: {
          ...rest,
          interState: gst === "auto" ? null : interState,
          lines: lines.map((l) => ({ materialId: l.material.id, quantity: toNum(l.quantity), rate: toNum(l.rate), gstRate: Number(l.gstRate), discount: toNum(l.discount) })),
          discount, charges, roundOff,
          attachmentIds: files.map((f) => f.id),
        },
      });
      await invalidate();
      toast.success("Material sale saved");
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
      title="Material sale"
      description="An invoice for material sold from site. The stock goes out when you save."
      width="max-w-2xl"
      headerActions={
        <>
          <Button variant="ghost" onClick={onClose}>Cancel</Button>
          <Button onClick={save} loading={saving} disabled={!lines.length || !v.partyId}>Save</Button>
        </>
      }
    >
      <div className="space-y-5">
        <div className="grid grid-cols-2 gap-4 sm:grid-cols-3">
          <Field label="Invoice no." error={err.get("number")}>{(p) => <Input {...p} value={v.number} onChange={set("number")} placeholder="Auto (INV-…)" />}</Field>
          <Field label="Date" required error={err.get("date")}>{(p) => <Input {...p} type="date" max={todayIso()} value={v.date} onChange={set("date")} />}</Field>
          <Field label="Due date" error={err.get("dueDate")}>{(p) => <Input {...p} type="date" min={v.date} value={v.dueDate} onChange={set("dueDate")} />}</Field>
          <Field label="Sold to" required className="col-span-2 sm:col-span-3">
            {() => <PartySelect label="Sold to" first="client" required placeholder="Pick the buyer" value={v.partyId} error={err.get("partyId")} onChange={(partyId) => setV((x) => ({ ...x, partyId }))} />}
          </Field>
        </div>

        {!lines.length ? (
          <button type="button" onClick={() => setPicking(true)} className="flex w-full items-center justify-center gap-2 rounded-lg border border-brand-300 py-3 text-sm font-medium text-brand-700 hover:bg-brand-50">
            <PackagePlus className="h-4 w-4" /> Add materials from stock
          </button>
        ) : (
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-semibold">Materials ({lines.length})</h3>
              <button type="button" className="text-[13px] font-medium text-brand-600 hover:underline" onClick={() => setPicking(true)}>+ Add material</button>
            </div>
            {lines.map((l, i) => {
              const left = stock.get(l.material.id);
              const over = left !== undefined && toNum(l.quantity) > left;
              return (
                <LineCard
                  key={l.material.id}
                  title={l.material.name}
                  subtitle={left === undefined ? undefined : `${fmtQty(left)} ${l.material.unit} in stock`}
                  right={<span className="num text-sm font-semibold">{formatINR(totals.lines[i]?.taxable ?? 0, true)}</span>}
                  onRemove={() => setLines((ls) => ls.filter((_, k) => k !== i))}
                >
                  <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                    <QtyInput label={`Quantity of ${l.material.name}`} value={l.quantity} unit={l.material.unit} error={err.get(`lines.${i}.quantity`) ?? (over ? "More than in stock" : undefined)} onChange={(quantity) => update(i, { quantity })} />
                    <Input aria-label={`Rate of ${l.material.name}`} inputMode="decimal" placeholder="Rate (₹)" value={l.rate} aria-invalid={!!err.get(`lines.${i}.rate`)} onChange={(e) => update(i, { rate: e.target.value })} />
                    <GstSelect aria-label={`GST on ${l.material.name}`} value={l.gstRate} onChange={(gstRate) => update(i, { gstRate })} />
                    <Input aria-label={`Discount % on ${l.material.name}`} inputMode="decimal" placeholder="Discount %" value={l.discount} aria-invalid={!!err.get(`lines.${i}.discount`)} onChange={(e) => update(i, { discount: e.target.value })} />
                  </div>
                </LineCard>
              );
            })}
          </div>
        )}
        {err.get("lines") && <p className="text-xs text-red-600">{err.get("lines")}</p>}

        <div className="grid gap-4 sm:grid-cols-2">
          <div className="space-y-3">
            <Field label="GST type">
              {(p) => (
                <Select {...p} value={v.gst} onChange={set("gst")}>
                  <option value="auto">From GST numbers ({auto ? "IGST" : "CGST + SGST"})</option>
                  <option value="split">CGST + SGST (same state)</option>
                  <option value="igst">IGST (another state)</option>
                </Select>
              )}
            </Field>
            <div className="flex flex-wrap items-start gap-x-5 gap-y-3">
              <Extra label="Additional charges" value={charges} error={err.get("charges")} onChange={setCharges} />
              <Extra label="Discount" value={discount} error={err.get("discount")} onChange={setDiscount} />
              <Extra label="Round off" value={roundOff} error={err.get("roundOff")} onChange={setRoundOff} />
            </div>
          </div>
          <dl className="h-fit space-y-1.5 rounded-lg bg-surface px-4 py-3 text-sm">
            <SumRow label="Subtotal">{formatINR(totals.subtotal, true)}</SumRow>
            {interState ? <SumRow label="IGST">{formatINR(totals.igst, true)}</SumRow> : <><SumRow label="CGST">{formatINR(totals.cgst, true)}</SumRow><SumRow label="SGST">{formatINR(totals.sgst, true)}</SumRow></>}
            {totals.charges > 0 && <SumRow label="Additional charges">{formatINR(totals.charges, true)}</SumRow>}
            {totals.discount > 0 && <SumRow label="Discount">−{formatINR(totals.discount, true)}</SumRow>}
            {totals.roundOff !== 0 && <SumRow label="Round off">{formatINR(totals.roundOff, true)}</SumRow>}
            <SumRow label="Total" strong>{formatINR(totals.total, true)}</SumRow>
          </dl>
        </div>

        <div className="grid grid-cols-2 gap-4">
          <Field label="Vehicle no." error={err.get("vehicleNo")}>{(p) => <Input {...p} value={v.vehicleNo} onChange={set("vehicleNo")} />}</Field>
          <Field label="E-way bill no." error={err.get("eWayBillNo")}>{(p) => <Input {...p} value={v.eWayBillNo} onChange={set("eWayBillNo")} />}</Field>
        </div>
        <Field label="Notes" error={err.get("notes")}>{(p) => <Textarea {...p} rows={2} value={v.notes} onChange={set("notes")} />}</Field>
        <AttachmentPicker companyId={companyId} projectId={projectId} value={files} onChange={setFiles} label="Attach a photo or delivery slip" />
      </div>
      <MaterialPickerDrawer
        open={picking}
        onClose={() => setPicking(false)}
        mode="stock"
        projectId={projectId}
        selectedIds={lines.map((l) => l.material.id)}
        onPick={(picked) => setLines((ls) => [...ls, ...picked.map((p) => ({ material: p.material, quantity: "", rate: "", gstRate: "18", discount: "" }))])}
      />
    </Drawer>
  );
}

function Extra({ label, value, error, onChange }: { label: string; value: string | null; error?: string; onChange: (v: string | null) => void }) {
  return (
    <OptionalField label={`Add ${label.toLowerCase()}`} shown={value !== null} onShow={() => onChange("")} onHide={() => onChange(null)}>
      <Field label={`${label} (₹)`} error={error}>{(p) => <Input {...p} inputMode="decimal" placeholder="0" value={value ?? ""} onChange={(e) => onChange(e.target.value)} />}</Field>
    </OptionalField>
  );
}
