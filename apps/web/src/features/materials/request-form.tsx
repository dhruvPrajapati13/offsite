"use client";

import { useState } from "react";
import { toast } from "sonner";
import { CalendarDays, PackagePlus } from "lucide-react";
import { api } from "@/lib/api";
import { useCompanyId } from "@/lib/company";
import { Button } from "@/components/ui/button";
import { Input, Textarea } from "@/components/ui/form";
import { Drawer } from "@/components/ui/overlay";
import { AttachmentPicker, type FileDto } from "@/features/site/attachments";
import { projectBase, todayIso, useInvalidateMaterials, type MaterialView } from "./api";
import { Labelled, LineCard, OptionalField, QtyInput, toNum, useApiErrors } from "./form-bits";
import { MaterialPickerDrawer } from "./material-picker";

interface Line {
  material: MaterialView;
  quantity: string;
  specs: string | null;
}

/** "Request for material": site asks for materials; it then waits for approval. */
export function RequestFormDrawer(props: { open: boolean; onClose: () => void; projectId: string; initial?: MaterialView[] }) {
  return props.open ? <RequestForm {...props} /> : null;
}

function RequestForm({ open, onClose, projectId, initial = [] }: Parameters<typeof RequestFormDrawer>[0]) {
  const companyId = useCompanyId();
  const invalidate = useInvalidateMaterials();
  const err = useApiErrors();
  const [number, setNumber] = useState("");
  const [date, setDate] = useState(todayIso());
  const [lines, setLines] = useState<Line[]>(initial.map((m) => ({ material: m, quantity: "", specs: null })));
  const [notes, setNotes] = useState<string | null>(null);
  const [files, setFiles] = useState<FileDto[]>([]);
  const [picking, setPicking] = useState(false);
  const [saving, setSaving] = useState(false);

  const update = (i: number, patch: Partial<Line>) => setLines((ls) => ls.map((l, k) => (k === i ? { ...l, ...patch } : l)));

  async function save() {
    setSaving(true);
    try {
      const r = await api<{ number: string }>(`${projectBase(companyId, projectId)}/material-requests`, {
        method: "POST",
        body: {
          number: number.trim() || null,
          date,
          notes: notes?.trim() || null,
          lines: lines.map((l) => ({ materialId: l.material.id, quantity: toNum(l.quantity), specs: l.specs?.trim() || null })),
          attachmentIds: files.map((f) => f.id),
        },
      });
      await invalidate();
      toast.success(`Material request ${r.number} created`);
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
      title="Request for material"
      description="It goes for approval before ordering."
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
          <Labelled label="Request no.">
            <Input value={number} onChange={(e) => setNumber(e.target.value)} placeholder="Auto (MR-…)" aria-invalid={!!err.get("number")} />
          </Labelled>
          <Labelled label="Date">
            <div className="relative">
              <CalendarDays className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-muted phone:hidden" aria-hidden />
              <Input type="date" className="pl-9 phone:pl-3" value={date} onChange={(e) => setDate(e.target.value)} />
            </div>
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
              <h3 className="text-sm font-semibold">Material ({lines.length})</h3>
              <button type="button" className="text-[13px] font-medium text-brand-600 hover:underline" onClick={() => setPicking(true)}>
                + Add material
              </button>
            </div>
            {err.get("lines") && <p className="text-xs text-red-600">{err.get("lines")}</p>}
            {lines.map((l, i) => (
              <LineCard key={l.material.id} title={l.material.name} onRemove={() => setLines((ls) => ls.filter((_, k) => k !== i))}>
                <QtyInput value={l.quantity} onChange={(v) => update(i, { quantity: v })} unit={l.material.unit} error={err.get(`lines.${i}.quantity`)} autoFocus={i === lines.length - 1} />
                <div className="mt-2 flex justify-end">
                  <OptionalField label="Add specifications" shown={l.specs !== null} onShow={() => update(i, { specs: l.material.specs ?? "" })} onHide={() => update(i, { specs: null })}>
                    <Input value={l.specs ?? ""} onChange={(e) => update(i, { specs: e.target.value })} placeholder="Brand, grade, size…" aria-label="Specifications" />
                  </OptionalField>
                </div>
              </LineCard>
            ))}
          </div>
        )}

        <div className="flex justify-end">
          <OptionalField label="Notes" shown={notes !== null} onShow={() => setNotes("")} onHide={() => setNotes(null)}>
            <Textarea rows={2} value={notes ?? ""} onChange={(e) => setNotes(e.target.value)} placeholder="Note (optional)" aria-label="Note" />
          </OptionalField>
        </div>
        <AttachmentPicker companyId={companyId} projectId={projectId} value={files} onChange={setFiles} label="Upload files" />
      </div>
      <MaterialPickerDrawer
        open={picking}
        onClose={() => setPicking(false)}
        mode="library"
        projectId={projectId}
        selectedIds={lines.map((l) => l.material.id)}
        onPick={(picked) => setLines((ls) => [...ls, ...picked.map((p) => ({ material: p.material, quantity: "", specs: null }))])}
      />
    </Drawer>
  );
}
