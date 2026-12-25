"use client";

import { useState, type ReactNode } from "react";
import { AlertTriangle, Pencil, Plus } from "lucide-react";
import { toast } from "sonner";
import { api } from "@/lib/api";
import { useCompanyId, usePermission } from "@/lib/company";
import { formatDate, formatINR } from "@/lib/format";
import { Button } from "@/components/ui/button";
import { Checkbox, Field, Input, Select, Textarea } from "@/components/ui/form";
import { Badge, ErrorState, RowMenu, segItem, segTrack, Spinner } from "@/components/ui/misc";
import { ConfirmDialog, Dialog, Drawer } from "@/components/ui/overlay";
import { HistoryPanel } from "@/features/audit/history";
import { Figure, fmtQty, str, today } from "@/features/boq/bits";
import { useProjectOptions } from "@/features/finance/api";
import { useApiErrors } from "@/features/materials/form-bits";
import { AttachmentList, AttachmentPicker, type FileDto } from "@/features/site/attachments";
import { useTasks } from "@/features/tasks/api";
import { equipmentBase, useEquipmentDetail, useInvalidateEquipment, type Equipment } from "./api";
import { EquipmentFormDrawer } from "./equipment-form";

type Ask = { title: string; message: string; label: string; done: string; url: string; method?: "DELETE" | "POST"; body?: unknown; danger?: boolean; closes?: boolean };
type Form = "edit" | "reading" | "move" | "document" | "service";
const TABS = { log: "Daily log", papers: "Papers and service", about: "Details and cost" } as const;

/** One machine: where it is, its daily readings, fuel, papers, service and cost. */
export function EquipmentDrawer({ id, onClose }: { id: string | null; onClose: () => void }) {
  return id ? <EquipmentView key={id} id={id} onClose={onClose} /> : null;
}

function EquipmentView({ id, onClose }: { id: string; onClose: () => void }) {
  const companyId = useCompanyId();
  const query = useEquipmentDetail(id);
  const invalidate = useInvalidateEquipment();
  const canManage = usePermission("equipment", "create");
  const canRecord = usePermission("equipment", "edit");
  const canDelete = usePermission("equipment", "delete");
  const [tab, setTab] = useState<keyof typeof TABS>("log");
  const [form, setForm] = useState<Form | null>(null);
  const [ask, setAsk] = useState<Ask | null>(null);
  const [busy, setBusy] = useState(false);
  const e = query.data;
  const url = `${equipmentBase(companyId)}/${id}`;

  async function confirm(a: Ask) {
    setBusy(true);
    try {
      await api(a.url, { method: a.method ?? "DELETE", body: a.body });
      if (a.closes) onClose();
      await invalidate();
      toast.success(a.done);
      setAsk(null);
    } catch (x) {
      toast.error((x as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <Drawer open onClose={onClose} title={e?.name ?? "Equipment"} description={e ? [e.code, e.category, [e.make, e.model].filter(Boolean).join(" ")].filter(Boolean).join(" · ") : undefined} width="max-w-2xl">
        {query.isLoading ? <Spinner /> : query.error || !e ? <ErrorState error={query.error} onRetry={() => query.refetch()} /> : (
          <div className="space-y-5 text-sm">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <span className="flex flex-wrap items-center gap-2">
                <Badge tone={e.ownership === "owned" ? "blue" : "amber"}>{e.ownership === "owned" ? "Owned" : `Rented from ${e.vendor?.name}`}</Badge>
                {!e.active && <Badge>Inactive</Badge>}
                <span className="text-muted">{e.project ? `At ${e.project.name}` : "Not on a project"}</span>
              </span>
              <div className="flex items-center gap-2">
                {canRecord && e.active && e.project && <Button size="sm" onClick={() => setForm("reading")}><Plus className="h-3.5 w-3.5" /> Add reading</Button>}
                {canManage && e.active && <Button size="sm" variant="secondary" onClick={() => setForm("move")}>{e.project ? "Move" : "Send to a project"}</Button>}
                <RowMenu
                  items={[
                    { label: "Edit", icon: <Pencil className="h-3.5 w-3.5" />, hidden: !canManage, onClick: () => setForm("edit") },
                    { label: e.active ? "Mark inactive" : "Mark active", hidden: !canManage, onClick: () => setAsk({ title: e.active ? "Mark this inactive?" : "Use this again?", message: e.active ? "It keeps its history but isn’t offered for new readings, fuel or expenses." : "It can be moved and used again.", label: e.active ? "Mark inactive" : "Mark active", done: "Saved", url: `${url}/active`, method: "POST", body: { active: !e.active } }) },
                    { label: "Delete", danger: true, hidden: !canDelete, onClick: () => setAsk({ title: "Delete this equipment?", message: "Only for one added by mistake. Mark it inactive if it has been used.", label: "Delete", done: "Equipment deleted", url, danger: true, closes: true }) },
                  ]}
                />
              </div>
            </div>

            <EquipmentAlerts alerts={e.alerts} />

            <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
              <Figure label={e.measure === "output" ? "Produced" : "Run"} value={`${fmtQty(e.usage.run)} ${e.unit}`} />
              {e.fuel && <Figure label="Fuel used" value={`${fmtQty(e.usage.fuel)} ${e.fuel.unit}`} hint={e.fuel.name} />}
              {e.fuel && <Figure label={`${e.unit} per ${e.fuel.unit}`} value={e.usage.mileage === null ? "—" : fmtQty(e.usage.mileage)} hint={e.expectedMileage ? `Expected ${fmtQty(e.expectedMileage)}` : undefined} tone={e.usage.mileage !== null && e.expectedMileage && e.usage.mileage < e.expectedMileage * 0.9 ? "red" : undefined} />}
              {e.cost !== null && <Figure label="Spent on it" value={formatINR(e.cost)} hint="Before GST" />}
            </div>

            <div className={segTrack} role="tablist" aria-label="Equipment">
              {(Object.keys(TABS) as (keyof typeof TABS)[]).map((k) => <button key={k} type="button" role="tab" aria-selected={tab === k} onClick={() => setTab(k)} className={segItem(tab === k)}>{TABS[k]}</button>)}
            </div>

            {tab === "log" && (
              <Section title="Readings" empty={e.readings.length === 0 && (e.project ? "No readings yet." : "Send it to a project to start recording its work.")}>
                {e.readings.map((r) => (
                  <Row
                    key={r.id}
                    title={e.measure === "output" ? `${fmtQty(r.quantity)} ${e.unit}` : `${fmtQty(r.opening ?? 0)} → ${fmtQty(r.closing ?? 0)}`}
                    detail={[formatDate(r.date), r.shift && `${r.shift === "day" ? "Day" : "Night"} shift`, r.project?.name, r.task?.name, r.operator, r.idleHours ? `${fmtQty(r.idleHours)} h idle` : null, r.note].filter(Boolean).join(" · ")}
                    right={e.measure === "output" ? undefined : `${fmtQty(r.quantity)} ${e.unit}`}
                    onRemove={canRecord ? () => setAsk({ title: "Remove this reading?", message: `The reading of ${formatDate(r.date)} is taken out of the log.`, label: "Remove", done: "Reading removed", url: `${url}/readings/${r.id}`, danger: true }) : undefined}
                  />
                ))}
              </Section>
            )}

            {tab === "papers" && (
              <>
                <Section title="Papers" action={canManage && <Add label="Add paper" onClick={() => setForm("document")} />} empty={!e.documents.length && "Add insurance, fitness or permit papers to be warned before they expire."}>
                  {e.documents.map((d) => (
                    <Row key={d.id} title={d.name} detail={[d.number, d.expiresOn && `Valid until ${formatDate(d.expiresOn)}`].filter(Boolean).join(" · ")} onRemove={canManage ? () => setAsk({ title: `Remove ${d.name}?`, message: "The paper and its files are deleted.", label: "Remove", done: "Paper removed", url: `${url}/documents/${d.id}`, danger: true }) : undefined}>
                      {d.attachments.length > 0 && <AttachmentList files={d.attachments} size="sm" />}
                    </Row>
                  ))}
                </Section>
                <Section title="Service" action={canRecord && <Add label="Record service" onClick={() => setForm("service")} />} empty={!e.services.length && "No service recorded."}>
                  {e.services.map((s) => <Row key={s.id} title={s.details} detail={[formatDate(s.date), s.reading !== null && `at ${fmtQty(s.reading)} ${e.unit}`, s.by].filter(Boolean).join(" · ")} />)}
                </Section>
              </>
            )}

            {tab === "about" && (
              <>
                <dl className="grid grid-cols-2 gap-x-6 gap-y-3">
                  {([
                    ["Next service", [e.serviceDate && formatDate(e.serviceDate), e.serviceReading !== null && `${fmtQty(e.serviceReading)} ${e.unit}`].filter(Boolean).join(" or ")],
                    ["Fuel", e.fuel?.name],
                    e.ownership === "owned" ? ["Bought", [e.purchaseDate && formatDate(e.purchaseDate), e.purchaseAmount !== null && formatINR(e.purchaseAmount)].filter(Boolean).join(" · ")] : ["Rent", e.rentRate !== null ? `${formatINR(e.rentRate)} per ${e.rentPer}` : null],
                    ["Notes", e.notes],
                  ] as [string, string | null | undefined][]).map(([label, value]) => <div key={label}><dt className="text-xs text-muted">{label}</dt><dd className="mt-0.5">{value || "—"}</dd></div>)}
                </dl>
                {e.cost !== null && <Section title="Expenses and bills" empty={!e.expenses.length && "Pick this machine on an expense or purchase bill to see it here."}>{e.expenses.map((x) => <Row key={x.id} title={x.label} detail={formatDate(x.date)} right={formatINR(x.amount, true)} />)}</Section>}
                <Section title="Where it has been" empty={!e.moves.length && "Not moved yet."}>{e.moves.map((m) => <Row key={m.id} title={m.project ?? "Not on a project"} detail={[formatDate(m.date), m.note].filter(Boolean).join(" · ")} />)}</Section>
                <HistoryPanel recordId={e.id} />
              </>
            )}
          </div>
        )}
      </Drawer>
      {e && form === "edit" && <EquipmentFormDrawer equipment={e} onClose={() => setForm(null)} />}
      {e && form && form !== "edit" && <EntryDialog kind={form} equipment={e} url={url} onClose={() => setForm(null)} />}
      {ask && <ConfirmDialog open onClose={() => setAsk(null)} danger={ask.danger} loading={busy} title={ask.title} message={ask.message} confirmLabel={ask.label} onConfirm={() => void confirm(ask)} />}
    </>
  );
}

export function EquipmentAlerts({ alerts }: { alerts: Equipment["alerts"] }) {
  if (!alerts.length) return null;
  return (
    <ul className="space-y-1">
      {alerts.map((a) => <li key={a.text} className={`flex items-center gap-1.5 text-xs ${a.overdue ? "text-red-700" : "text-amber-700"}`}><AlertTriangle className="h-3.5 w-3.5 shrink-0" aria-hidden /> {a.text}</li>)}
    </ul>
  );
}

const Add = ({ label, onClick }: { label: string; onClick: () => void }) => <Button size="sm" variant="secondary" onClick={onClick}><Plus className="h-3.5 w-3.5" /> {label}</Button>;

function Section({ title, action, empty, children }: { title: string; action?: ReactNode; empty?: ReactNode; children: ReactNode }) {
  return (
    <section>
      <div className="mb-2 flex items-center justify-between gap-3"><h3 className="font-semibold">{title}</h3>{action}</div>
      {empty ? <p className="rounded-lg bg-surface px-4 py-3 text-muted">{empty}</p> : <ul className="divide-y divide-line rounded-lg border border-line">{children}</ul>}
    </section>
  );
}

function Row({ title, detail, right, onRemove, children }: { title: string; detail?: string; right?: string; onRemove?: () => void; children?: ReactNode }) {
  return (
    <li className="space-y-2 px-4 py-2.5">
      <div className="flex items-center gap-3">
        <span className="min-w-0 flex-1">{title}{detail && <span className="block text-xs text-muted">{detail}</span>}</span>
        {right && <span className="num font-medium">{right}</span>}
        {onRemove && <button type="button" className="text-xs text-muted hover:text-red-700" onClick={onRemove}>Remove</button>}
      </div>
      {children}
    </li>
  );
}

const ENTRY = {
  reading: { title: "Add reading", path: "readings", done: "Reading saved" },
  move: { title: "Move equipment", path: "moves", done: "Equipment moved" },
  document: { title: "Add paper", path: "documents", done: "Paper added" },
  service: { title: "Record service", path: "services", done: "Service recorded" },
} as const;

/** The short forms on a machine: a day's reading, a move, a paper or a service. */
function EntryDialog({ kind, equipment: e, url, onClose }: { kind: keyof typeof ENTRY; equipment: Equipment; url: string; onClose: () => void }) {
  const companyId = useCompanyId();
  const invalidate = useInvalidateEquipment();
  const err = useApiErrors();
  const projects = useProjectOptions(kind === "move");
  const [saving, setSaving] = useState(false);
  const [files, setFiles] = useState<FileDto[]>([]);
  const [reset, setReset] = useState(false);
  const last = e.lastReading?.closing ?? null;
  const [v, setV] = useState<Record<string, string>>({ date: today(), opening: str(last) });
  const text = (k: string, extra: Record<string, unknown> = {}) =>
    function TextInput(p: object) {
      return <Input {...p} {...extra} value={v[k] ?? ""} onChange={(x) => setV((s) => ({ ...s, [k]: x.target.value }))} />;
    };
  const meta = ENTRY[kind];
  const meter = e.measure !== "output";

  async function save() {
    setSaving(true);
    try {
      await api(`${url}/${meta.path}`, { method: "POST", body: { ...v, meterReset: kind === "reading" ? reset : undefined, attachmentIds: files.map((f) => f.id) } });
      await invalidate();
      toast.success(meta.done);
      onClose();
    } catch (x) {
      err.fail(x);
    } finally {
      setSaving(false);
    }
  }

  return (
    <Dialog open onClose={onClose} title={meta.title} footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button onClick={save} loading={saving}>Save</Button></>}>
      <div className="grid max-h-[60vh] grid-cols-2 gap-4 overflow-y-auto p-0.5 text-text">
        {kind === "reading" && (
          <>
            <Field label="Date" required error={err.get("date")}>{text("date", { type: "date", max: today() })}</Field>
            <Field label="Shift" error={err.get("shift")}>{(p) => <Select {...p} value={v.shift ?? ""} onChange={(x) => setV((s) => ({ ...s, shift: x.target.value }))}><option value="">Not specified</option><option value="day">Day</option><option value="night">Night</option></Select>}</Field>
            {meter ? (
              <>
                <Field label={`Opening (${e.unit})`} required error={err.get("opening")}>{text("opening", { inputMode: "decimal" })}</Field>
                <Field label={`Closing (${e.unit})`} required error={err.get("closing")}>{text("closing", { inputMode: "decimal" })}</Field>
                <div className="col-span-2"><Checkbox label="Meter was reset or replaced" checked={reset} onChange={(x) => setReset(x.target.checked)} /></div>
              </>
            ) : <Field label={`Produced (${e.unit})`} required error={err.get("quantity")} className="col-span-2">{text("quantity", { inputMode: "decimal" })}</Field>}
            <Field label="Idle hours" error={err.get("idleHours")}>{text("idleHours", { inputMode: "decimal", placeholder: "0" })}</Field>
            <Field label="Operator" error={err.get("operator")}>{text("operator")}</Field>
            {e.project && <TaskField projectId={e.project.id} value={v.taskId ?? ""} onChange={(taskId) => setV((s) => ({ ...s, taskId }))} error={err.get("taskId")} />}
            <div className="col-span-2"><AttachmentPicker companyId={companyId} projectId={e.project?.id ?? null} value={files} onChange={setFiles} label="Photo of the meter" /></div>
          </>
        )}
        {kind === "move" && (
          <>
            <Field label="To" error={err.get("projectId")}>{(p) => <Select {...p} value={v.projectId ?? ""} onChange={(x) => setV((s) => ({ ...s, projectId: x.target.value }))}><option value="">Not on a project (yard)</option>{projects.data?.filter((x) => x.id !== e.project?.id).map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</Select>}</Field>
            <Field label="Date" required error={err.get("date")}>{text("date", { type: "date" })}</Field>
          </>
        )}
        {kind === "document" && (
          <>
            <Field label="Paper" required error={err.get("name")} className="col-span-2">{text("name", { placeholder: "Insurance" })}</Field>
            <Field label="Number" error={err.get("number")}>{text("number")}</Field>
            <Field label="Valid until" error={err.get("expiresOn")}>{text("expiresOn", { type: "date" })}</Field>
            <div className="col-span-2"><AttachmentPicker companyId={companyId} projectId={null} value={files} onChange={setFiles} label="Attach the paper" /></div>
          </>
        )}
        {kind === "service" && (
          <>
            <Field label="What was done" required error={err.get("details")} className="col-span-2">{(p) => <Textarea {...p} rows={2} value={v.details ?? ""} onChange={(x) => setV((s) => ({ ...s, details: x.target.value }))} placeholder="Oil and filter change" />}</Field>
            <Field label="Date" required error={err.get("date")}>{text("date", { type: "date", max: today() })}</Field>
            {meter && <Field label={`Reading (${e.unit})`} error={err.get("reading")}>{text("reading", { inputMode: "decimal", placeholder: str(last) })}</Field>}
            <Field label="Next service on" error={err.get("nextDate")}>{text("nextDate", { type: "date" })}</Field>
            {meter && <Field label={`Or at (${e.unit})`} error={err.get("nextReading")}>{text("nextReading", { inputMode: "decimal" })}</Field>}
          </>
        )}
        {(kind === "reading" || kind === "move") && <Field label="Note" error={err.get("note")} className="col-span-2">{text("note")}</Field>}
      </div>
    </Dialog>
  );
}

function TaskField({ projectId, value, onChange, error }: { projectId: string; value: string; onChange: (id: string) => void; error?: string }) {
  const tasks = useTasks(projectId);
  return (
    <Field label="Task" error={error} className="col-span-2">
      {(p) => <Select {...p} value={value} onChange={(x) => onChange(x.target.value)}><option value="">No task</option>{(tasks.data?.tasks ?? []).filter((t) => !t.isGroup).map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}</Select>}
    </Field>
  );
}
