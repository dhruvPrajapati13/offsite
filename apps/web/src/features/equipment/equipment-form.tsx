"use client";

import { useState } from "react";
import { toast } from "sonner";
import { EQUIPMENT_MEASURES, EQUIPMENT_MEASURE_LABELS, EQUIPMENT_MEASURE_UNITS, RENT_PERIODS, type EquipmentMeasure } from "@offsite/shared";
import { api } from "@/lib/api";
import { useCompanyId } from "@/lib/company";
import { Button } from "@/components/ui/button";
import { Field, Input, Select, Textarea } from "@/components/ui/form";
import { Drawer } from "@/components/ui/overlay";
import { SearchSelect } from "@/components/ui/search-select";
import { str } from "@/features/boq/bits";
import { useApiErrors } from "@/features/materials/form-bits";
import { useMaterialLibrary } from "@/features/materials/api";
import { PartySelect } from "@/features/materials/party-select";
import { equipmentBase, useEquipment, useInvalidateEquipment, type Equipment } from "./api";

/** Adds a machine to the register, or changes its details. Mount it only while open. */
export function EquipmentFormDrawer({ equipment: e, onClose, onSaved }: { equipment?: Equipment; onClose: () => void; onSaved?: (id: string) => void }) {
  const companyId = useCompanyId();
  const invalidate = useInvalidateEquipment();
  const err = useApiErrors();
  const materials = useMaterialLibrary();
  const known = useEquipment();
  const categories = [...new Set((known.data ?? []).map((x) => x.category).filter((c): c is string => !!c))];
  const [saving, setSaving] = useState(false);
  const [v, setV] = useState({
    name: e?.name ?? "", code: e?.code ?? "", category: e?.category ?? "", make: e?.make ?? "", model: e?.model ?? "", measure: (e?.measure ?? "clock") as EquipmentMeasure, unit: e?.unit ?? EQUIPMENT_MEASURE_UNITS.clock,
    fuelMaterialId: e?.fuel?.id ?? "", expectedMileage: str(e?.expectedMileage), ownership: e?.ownership ?? "owned", vendorId: e?.vendor?.id ?? "", purchaseDate: e?.purchaseDate ?? "", purchaseAmount: str(e?.purchaseAmount),
    rentRate: str(e?.rentRate), rentPer: e?.rentPer ?? "day", serviceReading: str(e?.serviceReading), serviceDate: e?.serviceDate ?? "", notes: e?.notes ?? "",
  });
  const set = (k: keyof typeof v) => (x: { target: { value: string } }) => setV((s) => ({ ...s, [k]: x.target.value }));
  const rented = v.ownership === "rented";
  const fuel = materials.data?.find((m) => m.id === v.fuelMaterialId);

  async function save() {
    setSaving(true);
    try {
      const saved = await api<{ id: string }>(e ? `${equipmentBase(companyId)}/${e.id}` : equipmentBase(companyId), { method: e ? "PATCH" : "POST", version: e?.version, body: v });
      await invalidate();
      toast.success(e ? "Equipment updated" : "Equipment added");
      onClose();
      onSaved?.(saved.id);
    } catch (x) {
      err.fail(x);
    } finally {
      setSaving(false);
    }
  }

  return (
    <Drawer
      open
      onClose={onClose}
      title={e ? "Edit equipment" : "New equipment"}
      headerActions={<><Button variant="ghost" onClick={onClose}>Cancel</Button><Button onClick={save} loading={saving}>Save</Button></>}
    >
      <div className="grid grid-cols-2 gap-4 text-sm">
        <Field label="Equipment name" required error={err.get("name")} className="col-span-2">{(p) => <Input {...p} value={v.name} onChange={set("name")} placeholder="Concrete mixer" />}</Field>
        <Field label="Equipment number" required error={err.get("code")} hint="Registration or serial number">{(p) => <Input {...p} value={v.code} onChange={set("code")} />}</Field>
        <Field label="Category" error={err.get("category")}>{(p) => <><Input {...p} list="equipment-categories" value={v.category} onChange={set("category")} placeholder="Earthmoving" /><datalist id="equipment-categories">{categories.map((c) => <option key={c} value={c} />)}</datalist></>}</Field>
        <Field label="Make" error={err.get("make")}>{(p) => <Input {...p} value={v.make} onChange={set("make")} />}</Field>
        <Field label="Model" error={err.get("model")}>{(p) => <Input {...p} value={v.model} onChange={set("model")} />}</Field>
        <Field label="Work is measured by" error={err.get("measure")}>
          {(p) => (
            <Select {...p} value={v.measure} onChange={(x) => { const measure = x.target.value as EquipmentMeasure; setV((s) => ({ ...s, measure, unit: EQUIPMENT_MEASURE_UNITS[measure] })); }}>
              {EQUIPMENT_MEASURES.map((m) => <option key={m} value={m}>{EQUIPMENT_MEASURE_LABELS[m]}</option>)}
            </Select>
          )}
        </Field>
        <Field label="Unit" required error={err.get("unit")}>{(p) => <Input {...p} value={v.unit} onChange={set("unit")} />}</Field>
        <Field label="Fuel" error={err.get("fuelMaterialId")} hint="A material you keep in stock">
          {(p) => <SearchSelect {...p} value={v.fuelMaterialId} onChange={(fuelMaterialId) => setV((s) => ({ ...s, fuelMaterialId }))} placeholder="None" options={[{ value: "", label: "None" }, ...(materials.data ?? []).map((m) => ({ value: m.id, label: m.name, hint: m.unit }))]} />}
        </Field>
        <Field label={`Expected ${v.unit || "units"} per ${fuel?.unit ?? "unit of fuel"}`} error={err.get("expectedMileage")}>{(p) => <Input {...p} inputMode="decimal" value={v.expectedMileage} onChange={set("expectedMileage")} />}</Field>

        <fieldset className="col-span-2">
          <legend className="mb-1.5 text-[13px] font-medium">Owned or rented</legend>
          <div className="flex gap-5">
            {(["owned", "rented"] as const).map((k) => <label key={k} className="flex items-center gap-2"><input type="radio" name="ownership" className="accent-brand-600" checked={v.ownership === k} onChange={() => setV((s) => ({ ...s, ownership: k }))} />{k === "owned" ? "Owned" : "Rented"}</label>)}
          </div>
        </fieldset>
        {rented ? (
          <>
            <div className="col-span-2 space-y-1.5"><p className="text-[13px] font-medium">Rented from</p><PartySelect value={v.vendorId} onChange={(vendorId) => setV((s) => ({ ...s, vendorId }))} required placeholder="Select vendor" error={err.get("vendorId")} /></div>
            <Field label="Rent (₹)" error={err.get("rentRate")}>{(p) => <Input {...p} inputMode="decimal" value={v.rentRate} onChange={set("rentRate")} />}</Field>
            <Field label="Per" error={err.get("rentPer")}>{(p) => <Select {...p} value={v.rentPer} onChange={set("rentPer")}>{RENT_PERIODS.map((r) => <option key={r} value={r}>{r}</option>)}</Select>}</Field>
          </>
        ) : (
          <>
            <Field label="Bought on" error={err.get("purchaseDate")}>{(p) => <Input {...p} type="date" value={v.purchaseDate} onChange={set("purchaseDate")} />}</Field>
            <Field label="Price (₹)" error={err.get("purchaseAmount")}>{(p) => <Input {...p} inputMode="decimal" value={v.purchaseAmount} onChange={set("purchaseAmount")} />}</Field>
          </>
        )}
        <Field label="Next service on" error={err.get("serviceDate")}>{(p) => <Input {...p} type="date" value={v.serviceDate} onChange={set("serviceDate")} />}</Field>
        {v.measure !== "output" && <Field label={`Or at (${v.unit || "reading"})`} error={err.get("serviceReading")}>{(p) => <Input {...p} inputMode="decimal" value={v.serviceReading} onChange={set("serviceReading")} />}</Field>}
        <Field label="Notes" className="col-span-2" error={err.get("notes")}>{(p) => <Textarea {...p} rows={2} value={v.notes} onChange={set("notes")} />}</Field>
      </div>
    </Drawer>
  );
}
