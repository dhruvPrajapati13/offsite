"use client";

import { useState } from "react";
import { toast } from "sonner";
import { PackagePlus } from "lucide-react";
import { computeMaterialBill, GST_RATES } from "@offsite/shared";
import { api } from "@/lib/api";
import { useCompanyId } from "@/lib/company";
import { formatINR } from "@/lib/format";
import { Button } from "@/components/ui/button";
import { Input, Select, Textarea } from "@/components/ui/form";
import { Drawer } from "@/components/ui/overlay";
import { AttachmentPicker, type FileDto } from "@/features/site/attachments";
import { projectBase, todayIso, useInvalidateMaterials, type MaterialView } from "./api";
import { Labelled, OptionalField, toNum, useApiErrors } from "./form-bits";
import { MaterialPickerDrawer } from "./material-picker";
import { PartySelect } from "./party-select";

interface Line {
  material: MaterialView;
  quantity: string;
  rate: string;
}

/** "Material return": goods sent back to the vendor. Lowers stock and what is owed to the vendor. */
export function MaterialReturnDrawer(props: { open: boolean; onClose: () => void; projectId: string }) {
  return props.open ? <ReturnForm {...props} /> : null;
}

function ReturnForm({ open, onClose, projectId }: Parameters<typeof MaterialReturnDrawer>[0]) {
  const companyId = useCompanyId();
  const invalidate = useInvalidateMaterials();
  const err = useApiErrors();
  const [number, setNumber] = useState("");
  const [date, setDate] = useState(todayIso());
  const [partyId, setPartyId] = useState("");
  const [lines, setLines] = useState<Line[]>([]);
  const [discount, setDiscount] = useState<string | null>(null);
  const [charges, setCharges] = useState<string | null>(null);
  const [gstRate, setGstRate] = useState<number | null>(null);
  const [reference, setReference] = useState<string | null>(null);
  const [notes, setNotes] = useState("");
  const [files, setFiles] = useState<FileDto[]>([]);
  const [picking, setPicking] = useState(false);
  const [saving, setSaving] = useState(false);
  const totals = computeMaterialBill({ lines, gstRate: gstRate ?? 0, discount: discount ?? 0, charges: charges ?? 0 });
  const update = (i: number, patch: Partial<Line>) => setLines((ls) => ls.map((l, k) => (k === i ? { ...l, ...patch } : l)));

  async function save() {
    setSaving(true);
    try {
      await api(`${projectBase(companyId, projectId)}/material-bills/returns`, {
        method: "POST",
        body: {
          number: number.trim() || null,
          date,
          partyId,
          lines: lines.map((l) => ({ materialId: l.material.id, quantity: toNum(l.quantity), rate: toNum(l.rate) })),
          gstRate: gstRate ?? 0,
          discount: toNum(discount),
          charges: toNum(charges),
          reference: reference?.trim() || null,
          notes: notes.trim() || null,
          attachmentIds: files.map((f) => f.id),
        },
      });
      await invalidate();
      toast.success("Material return saved");
      onClose();
    } catch (e) {
      err.fail(e);
    } finally {
      setSaving(false);
    }
  }

  return (
    <Drawer
      open={open}
      onClose={onClose}
      title="Material return"
      description="Goods sent back to the vendor."
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button onClick={save} loading={saving} disabled={!lines.length || !partyId}>
            Save
          </Button>
        </>
      }
    >
      <div className="space-y-5">
        <div className="grid grid-cols-2 gap-3">
          <Labelled label="Invoice no.">
            <Input value={number} onChange={(e) => setNumber(e.target.value)} placeholder="Auto (MRET-…)" />
          </Labelled>
          <Labelled label="Date">
            <Input type="date" value={date} onChange={(e) => setDate(e.target.value)} />
          </Labelled>
        </div>
        <Labelled label="Party name">
          <PartySelect value={partyId} onChange={setPartyId} required placeholder="Select vendor" error={err.get("partyId")} />
        </Labelled>

        {!lines.length ? (
          <button
            type="button"
            onClick={() => setPicking(true)}
            className="flex w-full items-center justify-center gap-2 rounded-lg border border-brand-300 py-3 text-sm font-medium text-brand-700 hover:bg-brand-50"
          >
            <PackagePlus className="h-4 w-4" /> Add materials
          </button>
        ) : (
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-semibold">Materials ({lines.length})</h3>
              <button type="button" className="text-[13px] font-medium text-brand-600 hover:underline" onClick={() => setPicking(true)}>
                + Add material
              </button>
            </div>
            {lines.map((l, i) => (
              <div key={l.material.id} className="rounded-lg border border-line p-3">
                <div className="mb-2 flex items-center justify-between">
                  <p className="text-sm font-medium">{l.material.name}</p>
                  <div className="flex items-center gap-3">
                    <span className="text-sm font-semibold">{formatINR(totals.lines[i]?.taxable ?? 0, true)}</span>
                    <button type="button" className="text-xs text-muted hover:text-red-700" onClick={() => setLines((ls) => ls.filter((_, k) => k !== i))}>
                      Remove
                    </button>
                  </div>
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <Labelled label={`Quantity (${l.material.unit})`}>
                    <Input inputMode="decimal" value={l.quantity} onChange={(e) => update(i, { quantity: e.target.value })} aria-invalid={!!err.get(`lines.${i}.quantity`)} />
                  </Labelled>
                  <Labelled label="Unit rate (₹)">
                    <Input inputMode="decimal" value={l.rate} onChange={(e) => update(i, { rate: e.target.value })} placeholder="0" />
                  </Labelled>
                </div>
                {err.get(`lines.${i}.quantity`) && <p className="mt-1 text-xs text-red-600">{err.get(`lines.${i}.quantity`)}</p>}
              </div>
            ))}
          </div>
        )}

        <div className="space-y-3 rounded-lg bg-surface/60 p-4 text-sm">
          <div className="flex justify-between">
            <span className="text-muted">Sub total</span>
            <span>{formatINR(totals.subtotal, true)}</span>
          </div>
          <div className="flex flex-wrap justify-end gap-x-4 gap-y-2">
            <OptionalField label="Add discount" shown={discount !== null} onShow={() => setDiscount("")} onHide={() => setDiscount(null)}>
              <Labelled label="Discount (₹)">
                <Input inputMode="decimal" value={discount ?? ""} onChange={(e) => setDiscount(e.target.value)} />
              </Labelled>
            </OptionalField>
            <OptionalField label="Add additional charges" shown={charges !== null} onShow={() => setCharges("")} onHide={() => setCharges(null)}>
              <Labelled label="Additional charges (₹)">
                <Input inputMode="decimal" value={charges ?? ""} onChange={(e) => setCharges(e.target.value)} />
              </Labelled>
            </OptionalField>
            <OptionalField label="Add GST" shown={gstRate !== null} onShow={() => setGstRate(18)} onHide={() => setGstRate(null)}>
              <Labelled label="GST %">
                <Select value={gstRate ?? 0} onChange={(e) => setGstRate(Number(e.target.value))}>
                  {GST_RATES.map((r) => (
                    <option key={r} value={r}>
                      {r}%
                    </option>
                  ))}
                </Select>
              </Labelled>
            </OptionalField>
          </div>
          <div className="flex justify-between border-t border-line pt-3">
            <span className="font-medium">Total amount</span>
            <span className="text-base font-semibold">{formatINR(totals.total, true)}</span>
          </div>
        </div>
        <div className="flex justify-end">
          <OptionalField label="Reference" shown={reference !== null} onShow={() => setReference("")} onHide={() => setReference(null)}>
            <Input value={reference ?? ""} onChange={(e) => setReference(e.target.value)} placeholder="Vendor's debit note no." aria-label="Reference" />
          </OptionalField>
        </div>
        <Textarea rows={2} value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Note (optional)" aria-label="Note" />
        <AttachmentPicker companyId={companyId} projectId={projectId} value={files} onChange={setFiles} label="Upload files" />
      </div>
      <MaterialPickerDrawer
        open={picking}
        onClose={() => setPicking(false)}
        mode="stock"
        projectId={projectId}
        selectedIds={lines.map((l) => l.material.id)}
        onPick={(picked) => setLines((ls) => [...ls, ...picked.map((p) => ({ material: p.material, quantity: "", rate: "" }))])}
      />
    </Drawer>
  );
}
