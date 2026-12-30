"use client";

import { useState } from "react";
import { toast } from "sonner";
import { PackagePlus } from "lucide-react";
import { computeMaterialBill, GST_RATES, isInterState, PAYMENT_MODE_LABELS, PAYMENT_MODES, round2 } from "@offsite/shared";
import { api } from "@/lib/api";
import { useCompanyId } from "@/lib/company";
import { formatINR } from "@/lib/format";
import { Button } from "@/components/ui/button";
import { Checkbox, Input, Select, Textarea } from "@/components/ui/form";
import { Drawer } from "@/components/ui/overlay";
import { AttachmentPicker, type FileDto } from "@/features/site/attachments";
import { useCompanyProfile, useMasters } from "@/features/settings/api";
import { useParties } from "@/features/parties/api";
import { useAccountOptions } from "@/features/finance/api";
import { projectBase, todayIso, useInvalidateMaterials, useUnbilledItems, type MaterialView, type ReceiptInfo, type UnbilledItem } from "./api";
import { ReceiptDocuments, receiptsOf } from "./receipt-docs";
import { Labelled, OptionalField, toNum, useApiErrors } from "./form-bits";
import { MaterialPickerDrawer } from "./material-picker";
import { PartySelect } from "./party-select";
import { UnbilledItemsDrawer } from "./unbilled-drawer";

interface Line {
  material: { id: string; name: string; unit: string };
  quantity: string;
  rate: string;
  gstRate: number;
  discount: string;
  specs: string;
  /** Picked from received (GRN) items: the received line and its GRN number. */
  received?: { lineId: string; grn: string | null; requestNumber: string | null; entryId: string; date: string; receipt: ReceiptInfo; order: UnbilledItem["order"] } | null;
}

const fromUnbilled = (i: UnbilledItem): Line => ({
  material: i.material,
  quantity: String(i.quantity),
  // Rates come from the purchase order it was received against.
  rate: i.order?.rate != null ? String(i.order.rate) : "",
  gstRate: i.order?.gstRate ?? 0,
  discount: i.order?.discount ? String(i.order.discount) : "",
  specs: i.specs ?? "",
  received: { lineId: i.lineId, grn: i.grn, requestNumber: i.requestNumber, entryId: i.entryId, date: i.date, receipt: i.receipt, order: i.order },
});

/**
 * "Material purchase": a vendor bill for material. Items picked from received (GRN) items are billed;
 * items added directly are also received into stock.
 */
export function MaterialBillDrawer(props: { open: boolean; onClose: () => void; projectId: string; partyId?: string; items?: UnbilledItem[]; onSaved?: (id: string) => void }) {
  return props.open ? <BillForm {...props} /> : null;
}

function BillForm({ open, onClose, projectId, partyId: initialParty, items = [], onSaved }: Parameters<typeof MaterialBillDrawer>[0]) {
  const companyId = useCompanyId();
  const invalidate = useInvalidateMaterials();
  const err = useApiErrors();
  const costCodes = useMasters("cost-codes");
  const accounts = useAccountOptions();
  const [date, setDate] = useState(todayIso());
  const [partyId, setPartyId] = useState(initialParty ?? "");
  const [lines, setLines] = useState<Line[]>(items.map(fromUnbilled));
  const [charges, setCharges] = useState<string | null>(null);
  const [discount, setDiscount] = useState("");
  const [deduction, setDeduction] = useState<string | null>(null);
  const [roundOff, setRoundOff] = useState(false);
  const [paid, setPaid] = useState("");
  const [accountId, setAccountId] = useState("");
  const [mode, setMode] = useState("");
  const [costCodeId, setCostCode] = useState("");
  const [reference, setReference] = useState("");
  const [notes, setNotes] = useState("");
  const [files, setFiles] = useState<FileDto[]>([]);
  const [picking, setPicking] = useState<"library" | "received" | null>(null);
  const unbilled = useUnbilledItems(projectId, partyId || null);
  const [saving, setSaving] = useState(false);

  const company = useCompanyProfile();
  const parties = useParties();
  const interState = isInterState(company.data?.gstin, parties.data?.find((p) => p.id === partyId)?.gstin);
  const base = computeMaterialBill({ interState, lines, charges: charges ?? 0, discount, deduction: deduction ?? 0 });
  const roundOffAmount = roundOff ? round2(Math.round(base.total) - base.total) : 0;
  const net = round2(base.total + roundOffAmount);
  const update = (i: number, patch: Partial<Line>) => setLines((ls) => ls.map((l, k) => (k === i ? { ...l, ...patch } : l)));

  async function save() {
    setSaving(true);
    try {
      const t = await api<{ id: string }>(`${projectBase(companyId, projectId)}/material-bills`, {
        method: "POST",
        body: {
          date,
          partyId,
          reference: reference.trim() || null,
          lines: lines.map((l) => ({
            materialId: l.material.id,
            quantity: toNum(l.quantity),
            rate: toNum(l.rate),
            gstRate: l.gstRate,
            discount: toNum(l.discount),
            specs: l.specs.trim() || null,
            receivedLineId: l.received?.lineId ?? null,
          })),
          charges: toNum(charges),
          discount: toNum(discount),
          deduction: toNum(deduction),
          roundOff: roundOffAmount,
          paidAmount: toNum(paid),
          accountId: accountId || null,
          paymentMode: mode || null,
          costCodeId: costCodeId || null,
          notes: notes.trim() || null,
          attachmentIds: files.map((f) => f.id),
        },
      });
      await invalidate();
      toast.success("Material purchase added");
      onSaved?.(t.id);
      onClose();
    } catch (e) {
      err.fail(e);
    } finally {
      setSaving(false);
    }
  }

  // Received (GRN) items of the party not yet billed, and not already on this bill.
  const picked = new Set(lines.map((l) => l.received?.lineId).filter(Boolean));
  const receivable = (unbilled.data ?? []).filter((i) => !picked.has(i.lineId)).length;
  // Challans and photos from when the picked items were received.
  const receipts = receiptsOf(lines.flatMap((l) => (l.received ? [l.received] : [])));

  return (
    <Drawer
      open={open}
      onClose={onClose}
      title="Material purchase"
      description="Vendor bill for material. Items added here directly are also received into stock."
      width="max-w-2xl"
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
          <Labelled label="Purchase invoice date">
            <Input type="date" value={date} onChange={(e) => setDate(e.target.value)} />
          </Labelled>
          <Labelled label="Party name" className="phone:order-first phone:col-span-2">
            <PartySelect value={partyId} onChange={setPartyId} required placeholder="Select vendor" error={err.get("partyId")} />
          </Labelled>
        </div>

        <div className="flex items-center justify-between">
          <button
            type="button"
            className="text-[13px] font-medium text-brand-600 hover:underline disabled:text-muted disabled:no-underline"
            disabled={!partyId || !receivable}
            onClick={() => setPicking("received")}
          >
            Select received items ({receivable})
          </button>
        </div>
        {err.get("lines") && <p className="text-xs text-red-600">{err.get("lines")}</p>}

        {lines.length > 0 && (
          <div className="space-y-2">
            {lines.map((l, i) => (
              <div key={`${l.material.id}-${l.received?.lineId ?? i}`} className="rounded-lg border border-line p-3">
                <div className="mb-2 flex items-start justify-between gap-2">
                  <div>
                    <p className="text-sm font-medium">{l.material.name}</p>
                    <p className="text-xs text-muted">
                      {l.received ? [l.received.grn && `GRN ${l.received.grn}`, l.received.order?.number ?? l.received.requestNumber].filter(Boolean).join(" · ") : "Received with this bill"}
                    </p>
                  </div>
                  <div className="flex items-center gap-3">
                    <span className="text-sm font-semibold">{formatINR(base.lines[i]?.amount ?? 0, true)}</span>
                    <button type="button" className="text-xs text-muted hover:text-red-700 phone:py-2" onClick={() => setLines((ls) => ls.filter((_, k) => k !== i))}>
                      Remove
                    </button>
                  </div>
                </div>
                <div className="grid grid-cols-2 gap-2 md:grid-cols-[1fr_1fr_90px_90px]">
                  <Labelled label={`Quantity (${l.material.unit})`}>
                    <Input inputMode="decimal" value={l.quantity} onChange={(e) => update(i, { quantity: e.target.value })} aria-invalid={!!err.get(`lines.${i}.quantity`)} />
                  </Labelled>
                  <Labelled label="Unit rate (₹)">
                    <Input inputMode="decimal" value={l.rate} onChange={(e) => update(i, { rate: e.target.value })} placeholder="0" aria-invalid={!!err.get(`lines.${i}.rate`)} />
                  </Labelled>
                  <Labelled label="Tax %">
                    <Select value={l.gstRate} onChange={(e) => update(i, { gstRate: Number(e.target.value) })}>
                      {GST_RATES.map((r) => (
                        <option key={r} value={r}>
                          {r}%
                        </option>
                      ))}
                    </Select>
                  </Labelled>
                  <Labelled label="Discount %">
                    <Input inputMode="decimal" value={l.discount} onChange={(e) => update(i, { discount: e.target.value })} placeholder="0" />
                  </Labelled>
                </div>
                <Input className="mt-2" value={l.specs} onChange={(e) => update(i, { specs: e.target.value })} placeholder="Specifications (optional)" aria-label="Specifications" />
                {["receivedLineId", "quantity", "rate"].map((f) => {
                  const message = err.get(`lines.${i}.${f}`);
                  return message && <p key={f} className="mt-1 text-xs text-red-600">{message}</p>;
                })}
              </div>
            ))}
          </div>
        )}
        <ReceiptDocuments receipts={receipts} />
        <button
          type="button"
          onClick={() => setPicking("library")}
          className="flex w-full items-center justify-center gap-2 rounded-lg bg-brand-50 py-4 text-sm font-medium text-brand-700 hover:bg-brand-100"
        >
          <PackagePlus className="h-4 w-4" /> Add materials
        </button>

        <div className="space-y-3 rounded-lg bg-surface/60 p-4 text-sm">
          <Row label="Sub total" value={formatINR(base.subtotal, true)} />
          {base.igst > 0 && <Row label="IGST" value={formatINR(base.igst, true)} />}
          {base.cgst > 0 && <Row label="CGST + SGST" value={formatINR(base.cgst + base.sgst, true)} />}
          <OptionalField label="Additional charges" shown={charges !== null} onShow={() => setCharges("")} onHide={() => setCharges(null)}>
            <Labelled label="Additional charges (₹)">
              <Input inputMode="decimal" value={charges ?? ""} onChange={(e) => setCharges(e.target.value)} />
            </Labelled>
          </OptionalField>
          <Labelled label="Discount (₹)">
            <Input inputMode="decimal" value={discount} onChange={(e) => setDiscount(e.target.value)} placeholder="0" />
          </Labelled>
          <Row label="Total amount" value={formatINR(round2(base.total + toNum(deduction)), true)} strong />
          <OptionalField label="Deduction" shown={deduction !== null} onShow={() => setDeduction("")} onHide={() => setDeduction(null)}>
            <Labelled label="Deduction (₹), e.g. retention or TDS">
              <Input inputMode="decimal" value={deduction ?? ""} onChange={(e) => setDeduction(e.target.value)} />
            </Labelled>
          </OptionalField>
          <div className="flex items-center justify-between">
            <div>
              <p className="font-medium">Net amount</p>
              <Checkbox label="Round off" checked={roundOff} onChange={(e) => setRoundOff(e.target.checked)} />
            </div>
            <p className="text-lg font-semibold">{formatINR(net, true)}</p>
          </div>
          <div className="grid grid-cols-3 gap-2 phone:grid-cols-2">
            <Labelled label="Paid amount (₹)">
              <Input inputMode="decimal" value={paid} onChange={(e) => setPaid(e.target.value)} placeholder="0" />
            </Labelled>
            {toNum(paid) > 0 && (
              <>
                <Labelled label="Paid from">
                  <Select value={accountId} onChange={(e) => setAccountId(e.target.value)} aria-invalid={!!err.get("accountId")}>
                    <option value="">Select account</option>
                    {accounts.data?.map((a) => (
                      <option key={a.id} value={a.id}>
                        {a.name}
                      </option>
                    ))}
                  </Select>
                </Labelled>
                <Labelled label="Mode">
                  <Select value={mode} onChange={(e) => setMode(e.target.value)}>
                    <option value="">—</option>
                    {PAYMENT_MODES.map((m) => (
                      <option key={m} value={m}>
                        {PAYMENT_MODE_LABELS[m]}
                      </option>
                    ))}
                  </Select>
                </Labelled>
              </>
            )}
          </div>
          {err.get("accountId") && <p className="text-xs text-red-600">{err.get("accountId")}</p>}
        </div>

        <div className="grid grid-cols-2 gap-3">
          <Labelled label="Cost code" className="phone:col-span-2">
            <Select value={costCodeId} onChange={(e) => setCostCode(e.target.value)}>
              <option value="">Select cost code</option>
              {costCodes.data?.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.code} {c.name}
                </option>
              ))}
            </Select>
          </Labelled>
          <Labelled label="Purchase invoice no.">
            <Input value={reference} onChange={(e) => setReference(e.target.value)} placeholder="SGH/1187" />
          </Labelled>
        </div>
        <Textarea rows={2} value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Note (optional)" aria-label="Note" />
        <AttachmentPicker companyId={companyId} projectId={projectId} value={files} onChange={setFiles} label="Upload files" />
      </div>

      <MaterialPickerDrawer
        open={picking === "library"}
        onClose={() => setPicking(null)}
        mode="library"
        projectId={projectId}
        onPick={(picked) =>
          setLines((ls) => [...ls, ...picked.map((p) => ({ material: p.material as MaterialView, quantity: "", rate: "", gstRate: 0, discount: "", specs: "", received: null }))])
        }
      />
      <UnbilledItemsDrawer
        open={picking === "received"}
        onClose={() => setPicking(null)}
        projectId={projectId}
        partyId={partyId}
        exclude={lines.map((l) => l.received?.lineId).filter(Boolean) as string[]}
        onNext={(_, picked) => {
          setLines((ls) => [...ls, ...picked.map(fromUnbilled)]);
          setPicking(null);
        }}
      />
    </Drawer>
  );
}

function Row({ label, value, strong }: { label: string; value: string; strong?: boolean }) {
  return (
    <div className="flex items-center justify-between">
      <span className={strong ? "font-medium" : "text-muted"}>{label}</span>
      <span className={strong ? "font-semibold" : ""}>{value}</span>
    </div>
  );
}

