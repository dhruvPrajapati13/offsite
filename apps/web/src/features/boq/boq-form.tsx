"use client";

import { useState } from "react";
import { toast } from "sonner";
import type { BoqDetail } from "@offsite/shared";
import { api } from "@/lib/api";
import { useCompanyId } from "@/lib/company";
import { Button } from "@/components/ui/button";
import { Field, Input, Textarea } from "@/components/ui/form";
import { Drawer } from "@/components/ui/overlay";
import { useApiErrors } from "@/features/materials/form-bits";
import { PartySelect } from "@/features/materials/party-select";
import { boqBase, useInvalidateBoq } from "./api";
import { str, today } from "./bits";

/** New BOQ, or its details. Mount it only while open. */
export function BoqFormDrawer({ projectId, boq, onClose, onSaved }: { projectId: string; boq?: BoqDetail; onClose: () => void; onSaved?: (id: string) => void }) {
  const companyId = useCompanyId();
  const invalidate = useInvalidateBoq();
  const err = useApiErrors();
  const [saving, setSaving] = useState(false);
  const [v, setV] = useState({
    number: boq?.number ?? "", title: boq?.title ?? "", date: boq?.date ?? today(), clientId: boq?.client?.id ?? "",
    discountPct: str(boq?.discountPct || ""), retentionPct: str(boq?.retentionPct || ""), terms: boq?.terms ?? "", notes: boq?.notes ?? "",
  });
  const set = (k: keyof typeof v) => (e: { target: { value: string } }) => setV((x) => ({ ...x, [k]: e.target.value }));

  async function save() {
    setSaving(true);
    try {
      const base = boqBase(companyId, projectId);
      const saved = await api<{ id?: string }>(boq ? `${base}/${boq.id}` : base, { method: boq ? "PATCH" : "POST", version: boq?.version, body: v });
      await invalidate();
      toast.success(boq ? "BOQ updated" : "BOQ created");
      onClose();
      if (saved.id) onSaved?.(saved.id);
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
      title={boq ? "Edit BOQ" : "New BOQ"}
      description="What the client pays for, item by item."
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>Cancel</Button>
          <Button onClick={save} loading={saving}>{boq ? "Save" : "Create BOQ"}</Button>
        </>
      }
    >
      <div className="grid grid-cols-2 gap-4">
        <Field label="Title" required error={err.get("title")} className="col-span-2">{(p) => <Input {...p} value={v.title} onChange={set("title")} placeholder="Civil and finishing works" />}</Field>
        <Field label="BOQ no." error={err.get("number")}>{(p) => <Input {...p} value={v.number} onChange={set("number")} placeholder="Auto (BOQ-…)" />}</Field>
        <Field label="Date" required error={err.get("date")}>{(p) => <Input {...p} type="date" value={v.date} onChange={set("date")} />}</Field>
        <div className="col-span-2 space-y-1.5">
          <p className="text-[13px] font-medium">Client</p>
          <PartySelect type="client" value={v.clientId} onChange={(clientId) => setV((x) => ({ ...x, clientId }))} error={err.get("clientId")} placeholder="Select client" />
        </div>
        <Field label="Discount %" error={err.get("discountPct")} hint="On the whole BOQ; applies to every bill">{(p) => <Input {...p} inputMode="decimal" value={v.discountPct} onChange={set("discountPct")} placeholder="0" />}</Field>
        <Field label="Retention %" error={err.get("retentionPct")} hint="Held back from each bill">{(p) => <Input {...p} inputMode="decimal" value={v.retentionPct} onChange={set("retentionPct")} placeholder="0" />}</Field>
        <Field label="Terms" error={err.get("terms")} className="col-span-2" hint="Printed on bills">{(p) => <Textarea {...p} rows={3} value={v.terms} onChange={set("terms")} />}</Field>
        <Field label="Notes" error={err.get("notes")} className="col-span-2">{(p) => <Textarea {...p} rows={2} value={v.notes} onChange={set("notes")} />}</Field>
      </div>
    </Drawer>
  );
}
