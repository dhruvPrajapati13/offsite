"use client";

import { useMemo, useState } from "react";
import { toast } from "sonner";
import { CalendarDays, PackagePlus } from "lucide-react";
import { computeMaterialBill, GST_RATES } from "@offsite/shared";
import { api } from "@/lib/api";
import { useCompanyId } from "@/lib/company";
import { formatINR } from "@/lib/format";
import { Button } from "@/components/ui/button";
import { Input, Select, Textarea } from "@/components/ui/form";
import { Drawer } from "@/components/ui/overlay";
import { AttachmentPicker, type FileDto } from "@/features/site/attachments";
import { useMasters } from "@/features/settings/api";
import { useProjectOptions } from "@/features/finance/api";
import { fmtQty, projectBase, todayIso, useInvalidateMaterials, useProjectMaterials, type MaterialView } from "./api";
import { Labelled, OptionalField, QtyInput, toNum, useApiErrors } from "./form-bits";
import { MaterialPickerDrawer } from "./material-picker";

interface Line {
  material: MaterialView;
  quantity: string;
  rate: string;
  gstRate: number;
  discount: string;
}

/** "Material transfer": send material to another project; it waits there under "Pending to receive". */
export function TransferFormDrawer(props: { open: boolean; onClose: () => void; projectId: string; projectName: string; initial?: MaterialView[] }) {
  return props.open ? <TransferForm {...props} /> : null;
}

function TransferForm({ open, onClose, projectId, projectName, initial = [] }: Parameters<typeof TransferFormDrawer>[0]) {
  const companyId = useCompanyId();
  const invalidate = useInvalidateMaterials();
  const err = useApiErrors();
  const projects = useProjectOptions();
  const costCodes = useMasters("cost-codes");
  const stockList = useProjectMaterials(projectId);
  const stock = useMemo(() => new Map((stockList.data?.groups ?? []).flatMap((g) => g.items.map((i) => [i.material.id, i.stock] as const))), [stockList.data]);
  const [number, setNumber] = useState("");
  const [date, setDate] = useState(todayIso());
  const [toProjectId, setTo] = useState("");
  const [lines, setLines] = useState<Line[]>(initial.map((m) => ({ material: m, quantity: "", rate: "", gstRate: 0, discount: "" })));
  const [charges, setCharges] = useState<string | null>(null);
  const [reference, setReference] = useState("");
  const [eWay, setEWay] = useState("");
  const [vehicle, setVehicle] = useState("");
  const [costCodeId, setCostCode] = useState("");
  const [notes, setNotes] = useState("");
  const [files, setFiles] = useState<FileDto[]>([]);
  const [picking, setPicking] = useState(false);
  const [saving, setSaving] = useState(false);
  const totals = computeMaterialBill({ lines, charges: charges ?? 0 });
  const update = (i: number, patch: Partial<Line>) => setLines((ls) => ls.map((l, k) => (k === i ? { ...l, ...patch } : l)));

  async function save() {
    setSaving(true);
    try {
      const r = await api<{ number: string }>(`${projectBase(companyId, projectId)}/material-entries/transfer-out`, {
        method: "POST",
        body: {
          number: number.trim() || null,
          date,
          toProjectId,
          lines: lines.map((l) => ({ materialId: l.material.id, quantity: toNum(l.quantity), rate: toNum(l.rate), gstRate: l.gstRate, discount: toNum(l.discount) })),
          charges: toNum(charges),
          reference: reference.trim() || null,
          eWayBillNo: eWay.trim() || null,
          vehicleNo: vehicle.trim() || null,
          costCodeId: costCodeId || null,
          notes: notes.trim() || null,
          attachmentIds: files.map((f) => f.id),
        },
      });
      await invalidate();
      toast.success(`Material transferred (${r.number})`);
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
      title="Material transfer"
      description="Stock leaves this project now and is added to the other one when they receive it."
      width="max-w-2xl"
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button onClick={save} loading={saving} disabled={!lines.length || !toProjectId}>
            Save
          </Button>
        </>
      }
    >
      <div className="space-y-5">
        <div className="grid grid-cols-2 gap-3">
          <Labelled label="Transfer out no.">
            <Input value={number} onChange={(e) => setNumber(e.target.value)} placeholder="Auto (DC-…)" />
          </Labelled>
          <Labelled label="Date">
            <div className="relative">
              <CalendarDays className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-muted phone:hidden" aria-hidden />
              <Input type="date" className="pl-9 phone:pl-3" value={date} onChange={(e) => setDate(e.target.value)} />
            </div>
          </Labelled>
          <Labelled label="From" className="phone:col-span-2">
            <Input value={projectName} disabled />
          </Labelled>
          <Labelled label="To" className="phone:col-span-2">
            <Select value={toProjectId} onChange={(e) => setTo(e.target.value)} aria-invalid={!!err.get("toProjectId")}>
              <option value="">Select project</option>
              {projects.data
                ?.filter((p) => p.id !== projectId)
                .map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
            </Select>
            {err.get("toProjectId") && <p className="text-xs text-red-600">{err.get("toProjectId")}</p>}
          </Labelled>
        </div>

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
              <h3 className="text-sm font-semibold">Materials ({lines.length})</h3>
              <button type="button" className="text-[13px] font-medium text-brand-600 hover:underline" onClick={() => setPicking(true)}>
                + Add material
              </button>
            </div>
            {lines.map((l, i) => (
              <div key={l.material.id} className="rounded-lg border border-line p-3">
                <div className="mb-2 flex items-center justify-between gap-2">
                  <p className="text-sm font-medium">
                    {l.material.name} <span className="text-xs font-normal text-muted">· {fmtQty(stock.get(l.material.id) ?? 0)} {l.material.unit} in stock</span>
                  </p>
                  <div className="flex items-center gap-3">
                    <span className="text-sm font-semibold">{formatINR(totals.lines[i]?.amount ?? 0, true)}</span>
                    <button type="button" className="text-xs text-muted hover:text-red-700" onClick={() => setLines((ls) => ls.filter((_, k) => k !== i))}>
                      Remove
                    </button>
                  </div>
                </div>
                <div className="grid gap-2 phone:grid-cols-3 md:grid-cols-[1fr_1fr_90px_90px]">
                  <div className="phone:col-span-3">
                    <QtyInput value={l.quantity} onChange={(v) => update(i, { quantity: v })} unit={l.material.unit} error={err.get(`lines.${i}.quantity`)} />
                  </div>
                  <Labelled label="Unit rate (₹)" className="md:-mt-5">
                    <Input inputMode="decimal" value={l.rate} onChange={(e) => update(i, { rate: e.target.value })} placeholder="0" />
                  </Labelled>
                  <Labelled label="Tax %" className="md:-mt-5">
                    <Select value={l.gstRate} onChange={(e) => update(i, { gstRate: Number(e.target.value) })}>
                      {GST_RATES.map((r) => (
                        <option key={r} value={r}>
                          {r}%
                        </option>
                      ))}
                    </Select>
                  </Labelled>
                  <Labelled label="Discount %" className="md:-mt-5">
                    <Input inputMode="decimal" value={l.discount} onChange={(e) => update(i, { discount: e.target.value })} placeholder="0" />
                  </Labelled>
                </div>
              </div>
            ))}
          </div>
        )}

        <div className="space-y-3 rounded-lg bg-surface/60 p-3">
          <OptionalField label="Additional charges" shown={charges !== null} onShow={() => setCharges("")} onHide={() => setCharges(null)}>
            <Labelled label="Additional charges (₹), e.g. freight">
              <Input inputMode="decimal" value={charges ?? ""} onChange={(e) => setCharges(e.target.value)} />
            </Labelled>
          </OptionalField>
          <div className="flex items-center justify-between text-sm">
            <span className="font-medium">Total amount</span>
            <span className="text-base font-semibold">{formatINR(totals.total, true)}</span>
          </div>
        </div>

        <div className="grid grid-cols-3 gap-3 phone:grid-cols-2">
          <Labelled label="Reference no.">
            <Input value={reference} onChange={(e) => setReference(e.target.value)} />
          </Labelled>
          <Labelled label="E-way bill no.">
            <Input value={eWay} onChange={(e) => setEWay(e.target.value)} />
          </Labelled>
          <Labelled label="Vehicle no.">
            <Input value={vehicle} onChange={(e) => setVehicle(e.target.value)} placeholder="UP16 CT 2210" />
          </Labelled>
        </div>
        <Labelled label="Cost code">
          <Select value={costCodeId} onChange={(e) => setCostCode(e.target.value)}>
            <option value="">No cost code</option>
            {costCodes.data?.map((c) => (
              <option key={c.id} value={c.id}>
                {c.code} {c.name}
              </option>
            ))}
          </Select>
        </Labelled>
        <Textarea rows={2} value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Note (optional)" aria-label="Note" />
        <AttachmentPicker companyId={companyId} projectId={projectId} value={files} onChange={setFiles} label="Upload files" />
      </div>
      <MaterialPickerDrawer
        open={picking}
        onClose={() => setPicking(false)}
        mode="stock"
        projectId={projectId}
        selectedIds={lines.map((l) => l.material.id)}
        onPick={(picked) => setLines((ls) => [...ls, ...picked.map((p) => ({ material: p.material, quantity: "", rate: "", gstRate: 0, discount: "" }))])}
      />
    </Drawer>
  );
}

/** "Transfer in": receive a transfer sent from another project, noting any defective quantity. */
export function TransferInDrawer(props: {
  open: boolean;
  onClose: () => void;
  projectId: string;
  transfer: { entryId: string; number: string | null; fromProject: { name: string }; lines: { material: { id: string; name: string; unit: string }; quantity: number }[] } | null;
}) {
  return props.open && props.transfer ? <TransferIn {...props} transfer={props.transfer} /> : null;
}

function TransferIn({ open, onClose, projectId, transfer }: Parameters<typeof TransferInDrawer>[0] & { transfer: NonNullable<Parameters<typeof TransferInDrawer>[0]["transfer"]> }) {
  const companyId = useCompanyId();
  const invalidate = useInvalidateMaterials();
  const err = useApiErrors();
  const costCodes = useMasters("cost-codes");
  const [date, setDate] = useState(todayIso());
  const [defect, setDefect] = useState<Record<string, string | null>>({});
  const [costCodeId, setCostCode] = useState("");
  const [notes, setNotes] = useState<string | null>(null);
  const [files, setFiles] = useState<FileDto[]>([]);
  const [saving, setSaving] = useState(false);

  async function save() {
    setSaving(true);
    try {
      await api(`${projectBase(companyId, projectId)}/material-entries/${transfer.entryId}/transfer-in`, {
        method: "POST",
        body: {
          date,
          lines: transfer.lines.map((l) => ({ materialId: l.material.id, defectQty: toNum(defect[l.material.id]) })),
          costCodeId: costCodeId || null,
          notes: notes?.trim() || null,
          attachmentIds: files.map((f) => f.id),
        },
      });
      await invalidate();
      toast.success("Transfer received");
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
      title="Transfer in"
      description={transfer.number ? `Transfer ${transfer.number}` : undefined}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button onClick={save} loading={saving}>
            Save
          </Button>
        </>
      }
    >
      <div className="space-y-5">
        <div className="grid grid-cols-2 gap-3">
          <Labelled label="From project">
            <Input value={transfer.fromProject.name} disabled />
          </Labelled>
          <Labelled label="Date">
            <Input type="date" value={date} onChange={(e) => setDate(e.target.value)} />
          </Labelled>
        </div>
        {transfer.lines.map((l, i) => {
          const d = defect[l.material.id] ?? null;
          return (
            <div key={l.material.id} className="space-y-2 border-b border-line pb-4">
              <div className="flex items-center justify-between gap-3">
                <p className="text-sm font-medium">{l.material.name}</p>
                <div className="text-right">
                  <p className="text-xs text-muted">Total qty</p>
                  <p className="text-sm font-semibold">
                    {fmtQty(l.quantity)} {l.material.unit}
                  </p>
                </div>
              </div>
              <div className="flex justify-end">
                <OptionalField label="Add defected qty" shown={d !== null} onShow={() => setDefect((x) => ({ ...x, [l.material.id]: "" }))} onHide={() => setDefect((x) => ({ ...x, [l.material.id]: null }))}>
                  <QtyInput label="Defected quantity" value={d ?? ""} onChange={(v) => setDefect((x) => ({ ...x, [l.material.id]: v }))} unit={l.material.unit} error={err.get(`lines.${i}.defectQty`)} />
                </OptionalField>
              </div>
            </div>
          );
        })}
        <Labelled label="Cost code">
          <Select value={costCodeId} onChange={(e) => setCostCode(e.target.value)}>
            <option value="">No cost code</option>
            {costCodes.data?.map((c) => (
              <option key={c.id} value={c.id}>
                {c.code} {c.name}
              </option>
            ))}
          </Select>
        </Labelled>
        <OptionalField label="Add note" shown={notes !== null} onShow={() => setNotes("")} onHide={() => setNotes(null)}>
          <Textarea rows={2} value={notes ?? ""} onChange={(e) => setNotes(e.target.value)} placeholder="Note (optional)" aria-label="Note" />
        </OptionalField>
        <AttachmentPicker companyId={companyId} projectId={projectId} value={files} onChange={setFiles} label="Upload files" />
      </div>
    </Drawer>
  );
}
