"use client";

import { useState } from "react";
import { ListPlus, Plus } from "lucide-react";
import { toast } from "sonner";
import { boqAmount, type BoqItemView } from "@offsite/shared";
import { api } from "@/lib/api";
import { useCompanyId, usePermission } from "@/lib/company";
import { formatINR } from "@/lib/format";
import { Button } from "@/components/ui/button";
import { Field, Input, Select, Textarea } from "@/components/ui/form";
import { Drawer } from "@/components/ui/overlay";
import { EmptyState, Spinner } from "@/components/ui/misc";
import { useBoq, useBoqs } from "@/features/boq/api";
import { fmtQty, GstSelect, str, today } from "@/features/boq/bits";
import { Labelled, LineCard, toNum, useApiErrors } from "@/features/materials/form-bits";
import { PartySelect } from "@/features/materials/party-select";
import { useMasters } from "@/features/settings/api";
import { AttachmentPicker, type FileDto } from "@/features/site/attachments";
import { ordersBase, useInvalidateOrders, type WorkOrder } from "./api";

interface Item {
  id: string | null;
  boqItemId: string | null;
  description: string;
  unit: string;
  quantity: string;
  rate: string;
  gstRate: string;
  hsn: string;
}
const newItem = (extra: Partial<Item> = {}): Item => ({ id: null, boqItemId: null, description: "", unit: "", quantity: "", rate: "", gstRate: "18", hsn: "", ...extra });

/** A subcontract work order, new or being changed. Mount it only while open. */
export function WorkOrderFormDrawer({ projectId, order, onClose, onSaved }: { projectId: string; order?: WorkOrder; onClose: () => void; onSaved?: (id: string) => void }) {
  const companyId = useCompanyId();
  const invalidate = useInvalidateOrders();
  const err = useApiErrors();
  const costCodes = useMasters("cost-codes");
  const canPickBoq = usePermission("boq");
  const [saving, setSaving] = useState(false);
  const [picking, setPicking] = useState(false);
  const [files, setFiles] = useState<FileDto[]>(order?.attachments ?? []);
  const [items, setItems] = useState<Item[]>(() => order?.items.map((i) => ({ id: i.id, boqItemId: i.boqItemId, description: i.description, unit: i.unit, quantity: str(i.quantity), rate: str(i.rate), gstRate: str(i.gstRate), hsn: i.hsn ?? "" })) ?? [newItem()]);
  const [v, setV] = useState({
    number: order?.number ?? "", title: order?.title ?? "", date: order?.date ?? today(), partyId: order?.party.id ?? "", startDate: order?.startDate ?? "", endDate: order?.endDate ?? "",
    costCodeId: order?.costCodeId ?? "", retentionPct: str(order?.retentionPct || ""), terms: order?.terms ?? "", notes: order?.notes ?? "",
  });
  const set = (k: keyof typeof v) => (e: { target: { value: string } }) => setV((x) => ({ ...x, [k]: e.target.value }));
  const change = (i: number, patch: Partial<Item>) => { err.clear(); setItems((xs) => xs.map((x, k) => (k === i ? { ...x, ...patch } : x))); };
  const amount = (i: Item) => boqAmount(toNum(i.quantity), toNum(i.rate), 0);
  const total = items.reduce((s, i) => s + amount(i), 0);

  async function save() {
    setSaving(true);
    try {
      const base = ordersBase(companyId, projectId, "work-orders");
      const saved = await api<{ id: string; approvalStatus: string }>(order ? `${base}/${order.id}` : base, { method: order ? "PATCH" : "POST", version: order?.version, body: { ...v, items, attachmentIds: files.map((f) => f.id) } });
      await invalidate();
      toast.success(saved.approvalStatus === "pending" ? "Saved and sent for approval" : order ? "Work order updated" : "Work order raised");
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
      title={order ? `Edit ${order.number}` : "New work order"}
      description="Work given to a subcontractor, item by item."
      width="max-w-3xl"
      headerActions={
        <>
          <Button variant="ghost" onClick={onClose}>Cancel</Button>
          <Button onClick={save} loading={saving} disabled={!items.length}>{order ? "Save" : "Raise order"}</Button>
        </>
      }
    >
      <div className="space-y-6 text-sm">
        <section className="grid grid-cols-2 gap-4">
          <Field label="Work" required error={err.get("title")} className="col-span-2">{(p) => <Input {...p} value={v.title} onChange={set("title")} placeholder="Brickwork, blocks A and B" />}</Field>
          <div className="col-span-2 space-y-1.5">
            <p className="text-[13px] font-medium">Subcontractor</p>
            <PartySelect type="subcontractor" value={v.partyId} onChange={(partyId) => setV((x) => ({ ...x, partyId }))} required placeholder="Select subcontractor" error={err.get("partyId")} />
          </div>
          <Field label="Order no." error={err.get("number")}>{(p) => <Input {...p} value={v.number} onChange={set("number")} placeholder="Auto (WO-…)" />}</Field>
          <Field label="Order date" required error={err.get("date")}>{(p) => <Input {...p} type="date" value={v.date} onChange={set("date")} />}</Field>
          <Field label="Start" error={err.get("startDate")}>{(p) => <Input {...p} type="date" value={v.startDate} onChange={set("startDate")} />}</Field>
          <Field label="Finish by" error={err.get("endDate")}>{(p) => <Input {...p} type="date" min={v.startDate || undefined} value={v.endDate} onChange={set("endDate")} />}</Field>
          <Field label="Cost code" error={err.get("costCodeId")}>
            {(p) => (
              <Select {...p} value={v.costCodeId} onChange={set("costCodeId")}>
                <option value="">None</option>
                {costCodes.data?.map((c) => <option key={c.id} value={c.id}>{c.code} · {c.name}</option>)}
              </Select>
            )}
          </Field>
          <Field label="Retention %" hint="Held back from each bill" error={err.get("retentionPct")}>{(p) => <Input {...p} inputMode="decimal" value={v.retentionPct} onChange={set("retentionPct")} placeholder="0" />}</Field>
        </section>

        <section className="space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-sm font-semibold">Items ({items.length})</h3>
            <div className="flex gap-2">
              {canPickBoq && <Button variant="secondary" size="sm" onClick={() => setPicking(true)}><ListPlus className="h-3.5 w-3.5" /> From BOQ</Button>}
              <Button variant="secondary" size="sm" onClick={() => setItems((xs) => [...xs, newItem()])}><Plus className="h-3.5 w-3.5" /> Add item</Button>
            </div>
          </div>
          {err.get("items") && <p className="text-xs text-red-600">{err.get("items")}</p>}
          {items.map((x, i) => {
            const problem = ["description", "quantity", "unit", "rate", "boqItemId"].map((f) => err.get(`items.${i}.${f}`)).find(Boolean);
            return (
              <LineCard key={i} title={x.description || `Item ${i + 1}`} subtitle={x.boqItemId ? "From the BOQ" : undefined} right={<span className="num font-semibold">{formatINR(amount(x), true)}</span>} onRemove={() => setItems((xs) => xs.filter((_, k) => k !== i))}>
                <Input aria-label={`Item ${i + 1} work`} placeholder="Describe the work" value={x.description} aria-invalid={!!err.get(`items.${i}.description`)} onChange={(e) => change(i, { description: e.target.value })} />
                <div className="mt-2 grid grid-cols-2 gap-2 sm:grid-cols-5">
                  <Labelled label="Quantity"><Input inputMode="decimal" value={x.quantity} aria-invalid={!!err.get(`items.${i}.quantity`)} onChange={(e) => change(i, { quantity: e.target.value })} /></Labelled>
                  <Labelled label="Unit"><Input value={x.unit} aria-invalid={!!err.get(`items.${i}.unit`)} onChange={(e) => change(i, { unit: e.target.value })} placeholder="sqft" /></Labelled>
                  <Labelled label="Rate (₹)"><Input inputMode="decimal" value={x.rate} aria-invalid={!!err.get(`items.${i}.rate`)} onChange={(e) => change(i, { rate: e.target.value })} placeholder="0" /></Labelled>
                  <Labelled label="GST"><GstSelect value={x.gstRate} onChange={(gstRate) => change(i, { gstRate })} /></Labelled>
                  <Labelled label="HSN / SAC"><Input value={x.hsn} onChange={(e) => change(i, { hsn: e.target.value })} /></Labelled>
                </div>
                {problem && <p className="mt-1 text-xs text-red-600">{problem}</p>}
              </LineCard>
            );
          })}
          <p className="flex justify-between rounded-lg bg-surface px-4 py-3 font-semibold"><span>Order value before GST</span><span className="num">{formatINR(total, true)}</span></p>
        </section>

        <Field label="Terms" error={err.get("terms")} hint="Printed on the order">{(p) => <Textarea {...p} rows={3} value={v.terms} onChange={set("terms")} />}</Field>
        <Field label="Notes" error={err.get("notes")} hint="For your team; not printed">{(p) => <Textarea {...p} rows={2} value={v.notes} onChange={set("notes")} />}</Field>
        <AttachmentPicker companyId={companyId} projectId={projectId} value={files} onChange={setFiles} label="Attach quotation or drawing" />
      </div>
      {picking && (
        <BoqItemPicker
          projectId={projectId}
          taken={items.flatMap((x) => (x.boqItemId ? [x.boqItemId] : []))}
          onClose={() => setPicking(false)}
          onPick={(picked) => setItems((xs) => [...xs.filter((x) => x.description || x.quantity || x.rate), ...picked.map((b) => newItem({ boqItemId: b.id, description: b.name, unit: b.unit, quantity: str(b.quantity), rate: str(b.unitCost || ""), gstRate: str(b.gstRate), hsn: b.hsn ?? "" }))])}
        />
      )}
    </Drawer>
  );
}

/** Items of the project's BOQs to give out, at their cost rate. */
function BoqItemPicker({ projectId, taken, onClose, onPick }: { projectId: string; taken: string[]; onClose: () => void; onPick: (items: BoqItemView[]) => void }) {
  const boqs = useBoqs(projectId);
  const [boqId, setBoqId] = useState("");
  const chosen = boqId || boqs.data?.[0]?.id;
  const [picked, setPicked] = useState<Map<string, BoqItemView>>(new Map());
  const toggle = (item: BoqItemView) => setPicked((m) => { const next = new Map(m); if (!next.delete(item.id)) next.set(item.id, item); return next; });
  return (
    <Drawer
      open
      onClose={onClose}
      title="Items from the BOQ"
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>Cancel</Button>
          <Button disabled={!picked.size} onClick={() => { onPick([...picked.values()]); onClose(); }}>Add{picked.size ? ` (${picked.size})` : ""}</Button>
        </>
      }
    >
      {boqs.isLoading ? <Spinner /> : !chosen ? <EmptyState title="This project has no BOQ yet" /> : (
        <div className="space-y-3">
          {boqs.data!.length > 1 && <Select aria-label="BOQ" value={chosen} onChange={(e) => setBoqId(e.target.value)}>{boqs.data!.map((b) => <option key={b.id} value={b.id}>{b.number} · {b.title}</option>)}</Select>}
          <BoqItems projectId={projectId} boqId={chosen} taken={taken} picked={picked} onToggle={toggle} />
        </div>
      )}
    </Drawer>
  );
}

function BoqItems({ projectId, boqId, taken, picked, onToggle }: { projectId: string; boqId: string; taken: string[]; picked: Map<string, BoqItemView>; onToggle: (item: BoqItemView) => void }) {
  const boq = useBoq(projectId, boqId);
  if (!boq.data) return <Spinner />;
  return (
    <ul className="space-y-1.5 text-sm">
      {boq.data.items.map((i) => {
        const already = taken.includes(i.id);
        return (
          <li key={i.id}>
            <label className={`flex items-center gap-3 rounded-lg border border-line px-3 py-2.5 ${already ? "opacity-60" : "cursor-pointer hover:bg-surface"}`}>
              <input type="checkbox" className="h-4 w-4 accent-brand-600" disabled={already} checked={already || picked.has(i.id)} onChange={() => onToggle(i)} />
              <span className="min-w-0 flex-1 font-medium">{i.name}</span>
              <span className="num text-xs text-muted">{fmtQty(i.quantity)} {i.unit}</span>
            </label>
          </li>
        );
      })}
    </ul>
  );
}
