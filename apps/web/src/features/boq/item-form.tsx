"use client";

import { useState } from "react";
import { Plus, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { BOQ_COMPONENT_KINDS, BOQ_COMPONENT_LABELS, computeBoqItem, type BoqComponentKind, type BoqDetail, type BoqItemView } from "@offsite/shared";
import { api } from "@/lib/api";
import { useCompanyId } from "@/lib/company";
import { formatINR } from "@/lib/format";
import { Button } from "@/components/ui/button";
import { Field, Input, Select, Textarea } from "@/components/ui/form";
import { Drawer } from "@/components/ui/overlay";
import { useApiErrors } from "@/features/materials/form-bits";
import { useMasters } from "@/features/settings/api";
import { boqBase, useInvalidateBoq } from "./api";
import { fmtQty, GstSelect, str, SumRow } from "./bits";

type Component = { kind: BoqComponentKind; name: string; unit: string; quantity: string; rate: string };
const DIMENSIONS = [["nos", "Nos"], ["length", "Length"], ["width", "Width"], ["height", "Height"]] as const;

/** Add or edit a BOQ item: measurements give the quantity, cost and markup give the sale rate. Mount it only while open. */
export function BoqItemDrawer({ projectId, boq, item, onClose }: { projectId: string; boq: BoqDetail; item?: BoqItemView; onClose: () => void }) {
  const companyId = useCompanyId();
  const invalidate = useInvalidateBoq();
  const err = useApiErrors();
  const units = useMasters("units");
  const costCodes = useMasters("cost-codes");
  const [saving, setSaving] = useState(false);
  const blank = (sectionId: string, gstRate: string) => ({
    sectionId, gstRate, code: "", name: "", description: "", unit: "", nos: "", length: "", width: "", height: "", quantity: "", unitCost: "", markupPct: "", saleRate: "", hsn: "", costCodeId: "",
  });
  const [v, setV] = useState(() => {
    if (!item) return blank(boq.sections.at(-1)?.id ?? "", str(boq.items.at(-1)?.gstRate ?? 18));
    // A rate that isn't simply cost + markup was typed in, and stays typed.
    const computed = computeBoqItem({ ...item, saleRate: null }).saleRate;
    return {
      sectionId: item.sectionId ?? "", code: str(item.code), name: item.name, description: str(item.description), unit: item.unit, nos: str(item.nos), length: str(item.length), width: str(item.width), height: str(item.height),
      quantity: str(item.quantity), unitCost: str(item.unitCost), markupPct: str(item.markupPct || ""), saleRate: computed === item.saleRate ? "" : str(item.saleRate), gstRate: str(item.gstRate), hsn: str(item.hsn), costCodeId: str(item.costCodeId),
    };
  });
  const [components, setComponents] = useState<Component[]>(item?.components.map((c) => ({ ...c, unit: str(c.unit), quantity: str(c.quantity), rate: str(c.rate) })) ?? []);
  const set = (k: keyof typeof v) => (e: { target: { value: string } }) => setV((x) => ({ ...x, [k]: e.target.value }));
  const setComponent = (i: number, patch: Partial<Component>) => setComponents((cs) => cs.map((c, k) => (k === i ? { ...c, ...patch } : c)));
  const measured = DIMENSIONS.some(([k]) => v[k].trim() !== "");
  const f = computeBoqItem({ ...v, components });
  const billed = (item?.billedQty ?? 0) > 0;

  async function save(another: boolean) {
    setSaving(true);
    try {
      const base = `${boqBase(companyId, projectId)}/${boq.id}/items`;
      await api(item ? `${base}/${item.id}` : base, { method: item ? "PATCH" : "POST", version: item?.version, body: { ...v, components } });
      await invalidate();
      toast.success(item ? "Item updated" : "Item added");
      err.clear();
      if (!another) return onClose();
      setV(blank(v.sectionId, v.gstRate));
      setComponents([]);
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
      title={item ? "Edit item" : "Add item"}
      description={`${boq.number} · ${boq.title}`}
      width="max-w-2xl"
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>Cancel</Button>
          {!item && <Button variant="secondary" onClick={() => save(true)} disabled={saving}>Save and add another</Button>}
          <Button onClick={() => save(false)} loading={saving}>Save item</Button>
        </>
      }
    >
      <div className="space-y-6">
        <section className="grid grid-cols-6 gap-4">
          <Field label="Item" required error={err.get("name")} className="col-span-6">{(p) => <Input {...p} value={v.name} onChange={set("name")} placeholder="Brickwork in cement mortar 1:6" />}</Field>
          <Field label="Description" error={err.get("description")} className="col-span-6">{(p) => <Textarea {...p} rows={2} value={v.description} onChange={set("description")} />}</Field>
          <Field label="Section" error={err.get("sectionId")} className="col-span-3">
            {(p) => (
              <Select {...p} value={v.sectionId} onChange={set("sectionId")}>
                <option value="">No section</option>
                {boq.sections.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
              </Select>
            )}
          </Field>
          <Field label="Code" error={err.get("code")} className="col-span-3">{(p) => <Input {...p} value={v.code} onChange={set("code")} placeholder="C1.2" />}</Field>
        </section>

        <section className="space-y-3 border-t border-line pt-5">
          <h3 className="text-sm font-semibold">Quantity</h3>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            {DIMENSIONS.map(([k, label]) => (
              <Field key={k} label={label} error={err.get(k)}>{(p) => <Input {...p} inputMode="decimal" value={v[k]} onChange={set(k)} placeholder="—" />}</Field>
            ))}
          </div>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Quantity" required error={err.get("quantity")} hint={measured ? "Nos × length × width × height" : "Type it, or fill the measurements above"}>
              {(p) => <Input {...p} inputMode="decimal" value={measured ? str(f.quantity) : v.quantity} readOnly={measured} onChange={set("quantity")} className={measured ? "bg-ink-50" : ""} />}
            </Field>
            <Field label="Unit" required error={err.get("unit")} hint={billed ? "Already billed in this unit" : undefined}>
              {(p) => (
                <>
                  <Input {...p} list="boq-units" value={v.unit} onChange={set("unit")} readOnly={billed} placeholder="cum" />
                  <datalist id="boq-units">{units.data?.map((u) => <option key={u.id} value={u.symbol ?? u.name}>{u.name}</option>)}</datalist>
                </>
              )}
            </Field>
          </div>
        </section>

        <section className="space-y-3 border-t border-line pt-5">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-semibold">Rate per unit</h3>
            <Button variant="secondary" size="sm" onClick={() => setComponents((c) => [...c, { kind: "material", name: "", unit: "", quantity: "", rate: "" }])}>
              <Plus className="h-3.5 w-3.5" /> Break down the cost
            </Button>
          </div>
          {components.length > 0 && (
            <div className="space-y-2 rounded-lg bg-surface/60 p-3">
              <p className="text-xs text-muted">What one {v.unit || "unit"} needs. The unit cost is their total.</p>
              {components.map((c, i) => (
                <div key={i} className="grid grid-cols-[1fr_auto] gap-2 border-b border-line pb-2 last:border-0 sm:grid-cols-[120px_1fr_70px_80px_90px_auto] sm:border-0 sm:pb-0">
                  <Select aria-label="Kind" value={c.kind} onChange={(e) => setComponent(i, { kind: e.target.value as BoqComponentKind })}>
                    {BOQ_COMPONENT_KINDS.map((k) => <option key={k} value={k}>{BOQ_COMPONENT_LABELS[k]}</option>)}
                  </Select>
                  <Input aria-label="What" placeholder="Cement" value={c.name} onChange={(e) => setComponent(i, { name: e.target.value })} aria-invalid={!!err.get(`components.${i}.name`)} />
                  <Input aria-label="Component unit" placeholder="Unit" value={c.unit} onChange={(e) => setComponent(i, { unit: e.target.value })} />
                  <Input aria-label="Component quantity" placeholder="Qty" inputMode="decimal" value={c.quantity} onChange={(e) => setComponent(i, { quantity: e.target.value })} aria-invalid={!!err.get(`components.${i}.quantity`)} />
                  <Input aria-label="Component rate" placeholder="Rate" inputMode="decimal" value={c.rate} onChange={(e) => setComponent(i, { rate: e.target.value })} aria-invalid={!!err.get(`components.${i}.rate`)} />
                  <Button variant="ghost" size="icon" className="mt-1" aria-label="Remove component" onClick={() => setComponents((cs) => cs.filter((_, k) => k !== i))}><Trash2 className="h-4 w-4" /></Button>
                </div>
              ))}
            </div>
          )}
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
            <Field label="Unit cost (₹)" error={err.get("unitCost")}>
              {(p) => <Input {...p} inputMode="decimal" value={components.length ? str(f.unitCost) : v.unitCost} readOnly={!!components.length} onChange={set("unitCost")} className={components.length ? "bg-ink-50" : ""} placeholder="0" />}
            </Field>
            <Field label="Markup %" error={err.get("markupPct")}>
              {(p) => <Input {...p} inputMode="decimal" value={v.saleRate ? str(f.markupPct) : v.markupPct} readOnly={!!v.saleRate} onChange={set("markupPct")} className={v.saleRate ? "bg-ink-50" : ""} placeholder="0" />}
            </Field>
            <Field label="Sale rate (₹)" error={err.get("saleRate")} hint={billed ? "Already billed at this rate" : v.saleRate ? "Clear it to use cost + markup" : "Cost + markup, or type a rate"}>
              {(p) => <Input {...p} inputMode="decimal" value={v.saleRate} readOnly={billed} onChange={set("saleRate")} placeholder={str(f.saleRate)} />}
            </Field>
            <Field label="GST" error={err.get("gstRate")}>{(p) => <GstSelect id={p.id} value={v.gstRate} onChange={(gstRate) => setV((x) => ({ ...x, gstRate }))} />}</Field>
            <Field label="HSN/SAC" error={err.get("hsn")}>{(p) => <Input {...p} value={v.hsn} onChange={set("hsn")} placeholder="9954" />}</Field>
            <Field label="Cost code" error={err.get("costCodeId")}>
              {(p) => (
                <Select {...p} value={v.costCodeId} onChange={set("costCodeId")}>
                  <option value="">None</option>
                  {costCodes.data?.map((c) => <option key={c.id} value={c.id}>{c.code} {c.name}</option>)}
                </Select>
              )}
            </Field>
          </div>
          <dl className="space-y-1 rounded-lg bg-surface px-4 py-3 text-sm">
            <SumRow label={`Cost (${fmtQty(f.quantity)} ${v.unit} × ${formatINR(f.unitCost, true)})`}>{formatINR(f.cost, true)}</SumRow>
            <SumRow label="Margin">{formatINR(f.amount - f.cost, true)}</SumRow>
            <SumRow label="Amount before GST" strong>{formatINR(f.amount, true)}</SumRow>
          </dl>
        </section>
      </div>
    </Drawer>
  );
}
