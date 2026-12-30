"use client";

import { useState } from "react";
import { toast } from "sonner";
import { CalendarDays, PackagePlus, XCircle } from "lucide-react";
import { api } from "@/lib/api";
import { useCompanyId } from "@/lib/company";
import { Button } from "@/components/ui/button";
import { Input, Textarea } from "@/components/ui/form";
import { Drawer } from "@/components/ui/overlay";
import { AttachmentPicker, type FileDto } from "@/features/site/attachments";
import { useWorkflowControls } from "@/features/settings/api";
import { fmtQty, projectBase, todayIso, useInvalidateMaterials } from "./api";
import { Labelled, LineCard, OptionalField, QtyInput, toNum, useApiErrors } from "./form-bits";
import { MaterialPickerDrawer } from "./material-picker";
import { PartySelect } from "./party-select";

export interface ReceiveLine {
  material: { id: string; name: string; unit: string; specs?: string | null };
  quantity: string;
  specs?: string | null;
  /** The approved request line this receives against. */
  requestLine?: { lineId: string; number: string; remaining: number } | null;
  /** The purchase order line this receives against. */
  orderLine?: { lineId: string; number: string; remaining: number } | null;
}

/** "Material received" (GRN): material arriving at site, against approved requests or freely. */
export function ReceivedFormDrawer(props: { open: boolean; onClose: () => void; projectId: string; initial?: ReceiveLine[]; partyId?: string }) {
  return props.open ? <ReceivedForm {...props} /> : null;
}

function ReceivedForm({ open, onClose, projectId, initial = [], partyId: initialParty }: Parameters<typeof ReceivedFormDrawer>[0]) {
  const companyId = useCompanyId();
  const invalidate = useInvalidateMaterials();
  const err = useApiErrors();
  const [number, setNumber] = useState("");
  const [date, setDate] = useState(todayIso());
  const [partyId, setPartyId] = useState(initialParty ?? "");
  const [lines, setLines] = useState<ReceiveLine[]>(initial.map((l) => ({ ...l, specs: l.specs ?? null })));
  const [challan, setChallan] = useState<string | null>(null);
  const [vehicle, setVehicle] = useState<string | null>(null);
  const [notes, setNotes] = useState<string | null>(null);
  const [files, setFiles] = useState<FileDto[]>([]);
  const [picking, setPicking] = useState(false);
  const [saving, setSaving] = useState(false);
  const controls = useWorkflowControls().data;
  const fromRequests = lines.filter((l) => l.requestLine).length;

  const update = (i: number, patch: Partial<ReceiveLine>) => setLines((ls) => ls.map((l, k) => (k === i ? { ...l, ...patch } : l)));

  async function save() {
    setSaving(true);
    try {
      const r = await api<{ number: string }>(`${projectBase(companyId, projectId)}/material-entries/received`, {
        method: "POST",
        body: {
          number: number.trim() || null,
          date,
          partyId: partyId || null,
          deliveryChallan: challan?.trim() || null,
          vehicleNo: vehicle?.trim() || null,
          notes: notes?.trim() || null,
          lines: lines.map((l) => ({ materialId: l.material.id, quantity: toNum(l.quantity), specs: l.specs?.trim() || null, requestLineId: l.requestLine?.lineId ?? null, orderLineId: l.orderLine?.lineId ?? null })),
          attachmentIds: files.map((f) => f.id),
        },
      });
      await invalidate();
      toast.success(`${r.number} saved: material received`);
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
      title="Material received"
      description="Goods received note (GRN). Stock goes up as soon as you save."
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button onClick={save} loading={saving} disabled={!lines.length}>
            Save
          </Button>
        </>
      }
    >
      <div className="space-y-5">
        <div className="grid grid-cols-2 gap-3">
          <Labelled label="GRN no.">
            <Input value={number} onChange={(e) => setNumber(e.target.value)} placeholder="Auto (GRN-…)" />
          </Labelled>
          <Labelled label="Date">
            <div className="relative">
              <CalendarDays className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-muted phone:hidden" aria-hidden />
              <Input type="date" className="pl-9 phone:pl-3" value={date} onChange={(e) => setDate(e.target.value)} />
            </div>
          </Labelled>
        </div>
        <Labelled label="Party name">
          <PartySelect value={partyId} onChange={setPartyId} error={err.get("partyId")} />
        </Labelled>

        {!lines.length ? (
          <button
            type="button"
            onClick={() => setPicking(true)}
            className="flex w-full items-center justify-center gap-2 rounded-lg bg-brand-50 py-4 text-sm font-medium text-brand-700 hover:bg-brand-100"
          >
            <PackagePlus className="h-4 w-4" /> Add material
          </button>
        ) : (
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <div>
                {fromRequests > 0 && <p className="text-[13px] font-medium text-brand-700">Request items ({fromRequests})</p>}
                <h3 className="text-sm font-semibold">Material ({lines.length})</h3>
              </div>
              <button type="button" className="text-[13px] font-medium text-brand-600 hover:underline" onClick={() => setPicking(true)}>
                + Add material
              </button>
            </div>
            {lines.map((l, i) => (
              <LineCard
                key={`${l.material.id}-${l.orderLine?.lineId ?? l.requestLine?.lineId ?? i}`}
                title={l.material.name}
                subtitle={
                  l.orderLine ? (
                    <span className="inline-flex items-center gap-1">
                      {l.orderLine.number} · {fmtQty(l.orderLine.remaining)} {l.material.unit} to receive
                      <button type="button" aria-label="Receive without the order" title="Receive without the order" onClick={() => update(i, { orderLine: null })}>
                        <XCircle className="h-3.5 w-3.5 text-muted hover:text-red-700" />
                      </button>
                    </span>
                  ) : l.requestLine ? (
                    <span className="inline-flex items-center gap-1">
                      #{l.requestLine.number} · {fmtQty(l.requestLine.remaining)} {l.material.unit} to receive
                      <button type="button" aria-label="Receive without the request" title="Receive without the request" onClick={() => update(i, { requestLine: null })}>
                        <XCircle className="h-3.5 w-3.5 text-muted hover:text-red-700" />
                      </button>
                    </span>
                  ) : undefined
                }
                onRemove={() => setLines((ls) => ls.filter((_, k) => k !== i))}
              >
                <QtyInput value={l.quantity} onChange={(v) => update(i, { quantity: v })} unit={l.material.unit} error={err.get(`lines.${i}.quantity`) ?? err.get(`lines.${i}.requestLineId`) ?? err.get(`lines.${i}.orderLineId`)} />
                <div className="mt-2 flex justify-end">
                  <OptionalField label="Add specifications" shown={l.specs !== null && l.specs !== undefined} onShow={() => update(i, { specs: l.material.specs ?? "" })} onHide={() => update(i, { specs: null })}>
                    <Input value={l.specs ?? ""} onChange={(e) => update(i, { specs: e.target.value })} placeholder="Brand, grade, size…" aria-label="Specifications" />
                  </OptionalField>
                </div>
              </LineCard>
            ))}
          </div>
        )}

        <div className="space-y-3">
          <OptionalField label="Add delivery challan" shown={challan !== null || !!controls?.receiptChallanRequired} onShow={() => setChallan("")} onHide={() => setChallan(null)}>
            <Labelled label={controls?.receiptChallanRequired ? "Delivery challan (required)" : "Delivery challan"}>
              <Input value={challan ?? ""} onChange={(e) => setChallan(e.target.value)} placeholder="DC-7781" aria-invalid={!!err.get("deliveryChallan")} />
              {err.get("deliveryChallan") && <span className="block text-xs text-red-600">{err.get("deliveryChallan")}</span>}
            </Labelled>
          </OptionalField>
          <OptionalField label="Add vehicle number" shown={vehicle !== null || !!controls?.receiptVehicleRequired} onShow={() => setVehicle("")} onHide={() => setVehicle(null)}>
            <Labelled label={controls?.receiptVehicleRequired ? "Vehicle number (required)" : "Vehicle number"}>
              <Input value={vehicle ?? ""} onChange={(e) => setVehicle(e.target.value)} placeholder="UP16 BT 4412" aria-invalid={!!err.get("vehicleNo")} />
              {err.get("vehicleNo") && <span className="block text-xs text-red-600">{err.get("vehicleNo")}</span>}
            </Labelled>
          </OptionalField>
          <OptionalField label="Add note" shown={notes !== null} onShow={() => setNotes("")} onHide={() => setNotes(null)}>
            <Textarea rows={2} value={notes ?? ""} onChange={(e) => setNotes(e.target.value)} placeholder="Note (optional)" aria-label="Note" />
          </OptionalField>
        </div>
        <AttachmentPicker companyId={companyId} projectId={projectId} value={files} onChange={setFiles} label="Upload media" />
      </div>
      <MaterialPickerDrawer
        open={picking}
        onClose={() => setPicking(false)}
        mode="library"
        projectId={projectId}
        selectedIds={lines.filter((l) => !l.requestLine && !l.orderLine).map((l) => l.material.id)}
        onPick={(picked) => setLines((ls) => [...ls, ...picked.map((p) => ({ material: p.material, quantity: "", specs: null, requestLine: null }))])}
      />
    </Drawer>
  );
}
