"use client";

import { Fragment, useState } from "react";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { ArrowLeft, Check, FileUp, Pencil, Plus } from "lucide-react";
import { toast } from "sonner";
import { INVOICE_KIND_LABELS, PROFORMA_STATUS_LABELS, type BoqDetail, type BoqItemView, type BoqMilestoneView, type InvoiceKind } from "@offsite/shared";
import { api, downloadFile } from "@/lib/api";
import { useCompanyId, usePermission } from "@/lib/company";
import { formatDate, formatINR, formatINRShort } from "@/lib/format";
import { useIsPhone } from "@/lib/use-is-phone";
import { RequirePermission } from "@/components/common/guard";
import { Button } from "@/components/ui/button";
import { Field, Input } from "@/components/ui/form";
import { Badge, Card, EmptyState, ErrorState, ProgressBar, RowMenu, segItem, segTrack, Spinner } from "@/components/ui/misc";
import { ConfirmDialog, Dialog } from "@/components/ui/overlay";
import { HistoryPanel } from "@/features/audit/history";
import { ApprovalBadge } from "@/features/approvals/components";
import { useApiErrors } from "@/features/materials/form-bits";
import { boqBase, useBoq, useBoqBills, useInvalidateBoq } from "@/features/boq/api";
import { BillFormDrawer } from "@/features/boq/bill-form";
import { PROFORMA_TONE, proformaSource } from "@/features/boq/proformas-view";
import { BoqStatusBadge, Figure, fmtQty, GstSelect, str } from "@/features/boq/bits";
import { BoqFormDrawer } from "@/features/boq/boq-form";
import { ImportDrawer } from "@/features/boq/import-dialog";
import { BoqItemDrawer } from "@/features/boq/item-form";
import { WorkDrawer } from "@/features/boq/work-drawer";

const TABS = [["items", "Items"], ["milestones", "Milestones"], ["bills", "Client bills"], ["versions", "Versions"]] as const;
type Tab = (typeof TABS)[number][0];
type Ask = { title: string; message: string; label: string; danger?: boolean; done: string; run: () => Promise<unknown>; after?: () => void };

export default function BoqDetailPage() {
  return (
    <RequirePermission module="boq">
      <Boq />
    </RequirePermission>
  );
}

function Boq() {
  const { projectId, boqId } = useParams<{ projectId: string; boqId: string }>();
  const companyId = useCompanyId();
  const router = useRouter();
  const query = useBoq(projectId, boqId);
  const invalidate = useInvalidateBoq();
  const canEdit = usePermission("boq", "edit");
  const canAgree = usePermission("boq", "approve");
  const canDelete = usePermission("boq", "delete");
  const canBill = usePermission("finance", "create");
  const [tab, setTab] = useState<Tab>("items");
  const [open, setOpen] = useState<null | "edit" | "import" | { item: BoqItemView | null } | { work: string } | { section: { id?: string; name: string } } | { milestone?: BoqMilestoneView } | { bill: InvoiceKind; proforma: boolean }>(null);
  const [ask, setAsk] = useState<Ask | null>(null);
  const [busy, setBusy] = useState(false);

  if (query.isLoading) return <Spinner label="Loading BOQ" />;
  if (query.error || !query.data) return <ErrorState error={query.error} onRetry={() => query.refetch()} />;
  const boq = query.data;
  const t = boq.totals;
  const list = `/c/${companyId}/p/${projectId}/boq`;
  const url = `${boqBase(companyId, projectId)}/${boqId}`;
  const draft = boq.status === "draft";
  const close = () => setOpen(null);

  async function confirm() {
    if (!ask) return;
    setBusy(true);
    try {
      await ask.run();
      await invalidate();
      toast.success(ask.done);
      ask.after?.();
      setAsk(null);
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-5">
      <div>
        <Link href={list} className="mb-2 inline-flex items-center gap-1 text-xs text-muted hover:text-text"><ArrowLeft className="h-3.5 w-3.5" /> All BOQs</Link>
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <h2 className="flex flex-wrap items-center gap-2 text-lg font-semibold">{boq.title} <BoqStatusBadge boq={boq} /></h2>
            <p className="mt-0.5 text-sm text-muted">{boq.number} · {formatDate(boq.date)} · {boq.client?.name ?? "No client yet"}{boq.discountPct ? ` · ${boq.discountPct}% discount` : ""}</p>
          </div>
          <div className="flex flex-wrap items-center gap-2 phone:w-full phone:[&>button]:grow">
            {draft && canAgree && (
              <Button
                disabled={!boq.items.length}
                onClick={() => setAsk({ title: "Mark as agreed by the client?", message: `The items lock at ${formatINR(t.value, true)} before GST, a copy is kept, and you can bill from it. Later changes need a revision.`, label: "Mark as agreed", done: "BOQ agreed", run: () => api(`${url}/agree`, { method: "POST", body: {} }) })}
              >
                <Check className="h-4 w-4" /> Mark as agreed
              </Button>
            )}
            {!draft && canEdit && (
              <Button variant="secondary" onClick={() => setAsk({ title: "Start a revision?", message: "The items open for changes. The agreed version stands, and nothing can be billed, until the client agrees again.", label: "Start revision", done: "BOQ open for changes", run: () => api(`${url}/revise`, { method: "POST" }) })}>
                <Pencil className="h-4 w-4" /> Revise
              </Button>
            )}
            <RowMenu
              label="BOQ actions"
              items={[
                { label: "Edit details", hidden: !draft || !canEdit, onClick: () => setOpen("edit") },
                { label: "Import from Excel", hidden: !draft || !canEdit, onClick: () => setOpen("import") },
                { label: "Download Excel", onClick: () => downloadFile(`${url}/export`, `${boq.number}.xlsx`).catch((e: Error) => toast.error(e.message)) },
                { label: "Delete BOQ", danger: true, hidden: !canDelete, onClick: () => setAsk({ title: "Delete this BOQ?", message: "Its items, milestones and measurements go with it. Bills raised from it must be deleted first.", label: "Delete", danger: true, done: "BOQ deleted", run: () => api(url, { method: "DELETE" }), after: () => router.push(list) }) },
              ]}
            />
          </div>
        </div>
      </div>

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Figure label="BOQ value" value={formatINRShort(t.value)} hint={`${formatINRShort(t.value + t.gst)} with GST`} />
        <Figure label="Work done" value={formatINRShort(t.workDone)} hint={`${t.progress.toFixed(1)}% of the value`} />
        <Figure label="Billed" value={formatINRShort(t.billed)} hint={t.unbilled >= 0 ? `${formatINRShort(t.unbilled)} done, not billed` : `${formatINRShort(-t.unbilled)} billed ahead`} />
        <Figure label="Expected margin" value={formatINRShort(t.value - t.cost)} hint={t.value ? `${(((t.value - t.cost) / t.value) * 100).toFixed(1)}% on a cost of ${formatINRShort(t.cost)}` : undefined} tone={t.value < t.cost ? "red" : undefined} />
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className={segTrack} role="tablist" aria-label="BOQ sections">
          {TABS.map(([k, label]) => <button key={k} type="button" role="tab" aria-selected={tab === k} onClick={() => setTab(k)} className={segItem(tab === k)}>{label}</button>)}
        </div>
        {tab === "items" && draft && canEdit && (
          <div className="flex flex-wrap gap-2 phone:w-full phone:*:grow">
            <Button variant="secondary" onClick={() => setOpen({ section: { name: "" } })}>Add section</Button>
            <Button onClick={() => setOpen({ item: null })}><Plus className="h-4 w-4" /> Add item</Button>
          </div>
        )}
        {tab === "milestones" && canEdit && <Button className="phone:w-full" onClick={() => setOpen({ milestone: undefined })}><Plus className="h-4 w-4" /> Add milestone</Button>}
        {tab === "bills" && canBill && !draft && (
          <div className="flex flex-wrap gap-2 phone:w-full phone:*:grow">
            <Button variant="secondary" onClick={() => setOpen({ bill: boq.milestones.length && !t.workDone ? "milestone" : "ra", proforma: true })}>Proforma</Button>
            {boq.milestones.length > 0 && <Button variant="secondary" onClick={() => setOpen({ bill: "milestone", proforma: false })}>Milestone bill</Button>}
            <Button onClick={() => setOpen({ bill: "ra", proforma: false })}><Plus className="h-4 w-4" /> RA bill</Button>
          </div>
        )}
      </div>

      {tab === "items" && (
        <Items
          boq={boq}
          canEdit={canEdit}
          onImport={() => setOpen("import")}
          onEdit={(item) => setOpen({ item })}
          onWork={(id) => setOpen({ work: id })}
          onSection={(section) => setOpen({ section })}
          onDelete={(item) => setAsk({ title: "Delete this item?", message: item.name, label: "Delete", danger: true, done: "Item deleted", run: () => api(`${url}/items/${item.id}`, { method: "DELETE" }) })}
          onDeleteSection={(s) => setAsk({ title: `Remove the section ${s.name}?`, message: "Its items stay in the BOQ, without a section.", label: "Remove", danger: true, done: "Section removed", run: () => api(`${url}/sections/${s.id}`, { method: "DELETE" }) })}
        />
      )}
      {tab === "milestones" && (
        <Milestones
          boq={boq}
          canEdit={canEdit}
          onEdit={(milestone) => setOpen({ milestone })}
          onDelete={(m) => setAsk({ title: "Delete this milestone?", message: m.name, label: "Delete", danger: true, done: "Milestone deleted", run: () => api(`${url}/milestones/${m.id}`, { method: "DELETE" }) })}
        />
      )}
      {tab === "bills" && <Bills projectId={projectId} boq={boq} href={`${list}/${boqId}/bill`} />}
      {tab === "versions" && <Versions boq={boq} />}

      {open === "edit" && <BoqFormDrawer projectId={projectId} boq={boq} onClose={close} />}
      {open === "import" && <ImportDrawer projectId={projectId} boqId={boqId} onClose={close} />}
      {open && typeof open === "object" && "work" in open && boq.items.some((i) => i.id === open.work) && <WorkDrawer projectId={projectId} boq={boq} item={boq.items.find((i) => i.id === open.work)!} onClose={close} />}
      {open && typeof open === "object" && "section" in open && <SectionDialog url={url} section={open.section} onClose={close} />}
      {open && typeof open === "object" && "milestone" in open && <MilestoneDialog url={url} boq={boq} milestone={open.milestone} onClose={close} />}
      {open && typeof open === "object" && "bill" in open && <BillFormDrawer projectId={projectId} boq={boq} kind={open.bill} proforma={open.proforma} onClose={close} onSaved={(id) => router.push(`${list}/${boqId}/bill/${id}${open.proforma ? "?proforma=1" : ""}`)} />}
      {open && typeof open === "object" && "item" in open && <BoqItemDrawer projectId={projectId} boq={boq} item={open.item ?? undefined} onClose={close} />}
      <ConfirmDialog open={!!ask} onClose={() => setAsk(null)} onConfirm={confirm} title={ask?.title ?? ""} message={ask?.message} confirmLabel={ask?.label} danger={ask?.danger} loading={busy} />
    </div>
  );
}

function Items({ boq, canEdit, onImport, onEdit, onWork, onSection, onDelete, onDeleteSection }: {
  boq: BoqDetail; canEdit: boolean; onImport: () => void; onEdit: (i: BoqItemView) => void; onWork: (id: string) => void; onSection: (s: { id: string; name: string }) => void; onDelete: (i: BoqItemView) => void; onDeleteSection: (s: { id: string; name: string }) => void;
}) {
  const draft = boq.status === "draft";
  const phone = useIsPhone();
  if (!boq.items.length && !boq.sections.length) {
    return (
      <Card>
        <EmptyState title="No items yet" action={draft && canEdit && <Button variant="secondary" onClick={onImport}><FileUp className="h-4 w-4" /> Import from Excel</Button>}>
          Add them one by one, or bring them in from Excel.
        </EmptyState>
      </Card>
    );
  }
  const groups = [...boq.sections, { id: "", name: boq.sections.length ? "Other items" : "" }].map((s) => ({ s, items: boq.items.filter((i) => (i.sectionId ?? "") === s.id) })).filter((g) => g.s.id || g.items.length);
  const numbers = new Map(groups.flatMap((g) => g.items).map((i, n) => [i.id, n + 1]));
  return (
    <Card>
      <div className="overflow-x-auto">
        <table className="card-table w-full min-w-[960px] text-sm">
          <thead>
            <tr className="border-b border-line text-left text-xs text-muted">
              <th className="w-10 px-4 py-2.5 font-medium">#</th>
              <th className="px-3 py-2.5 font-medium">Item</th>
              <th className="px-3 py-2.5 font-medium">N × L × W × H</th>
              <th className="px-3 py-2.5 text-right font-medium">Quantity</th>
              <th className="px-3 py-2.5 text-right font-medium">Rate</th>
              <th className="px-3 py-2.5 text-right font-medium">Amount</th>
              <th className="px-3 py-2.5 font-medium">Work done</th>
              <th className="px-3 py-2.5 text-right font-medium">Billed</th>
              <th className="w-12" />
            </tr>
          </thead>
          <tbody>
            {groups.map(({ s, items }) => (
              <Fragment key={s.id}>
                {s.name && (
                  <tr className="border-b border-line bg-surface/70">
                    <td data-cell="title" colSpan={5} className="px-4 py-2 font-semibold">{s.name}</td>
                    <td data-cell="amount" className="num px-3 py-2 text-right font-semibold">{formatINR(items.reduce((n, i) => n + i.amount, 0))}</td>
                    <td colSpan={2} />
                    <td data-cell="menu" className="pr-2 text-right">{s.id && draft && canEdit && <RowMenu label={`${s.name} actions`} items={[{ label: "Rename", onClick: () => onSection(s) }, { label: "Remove section", danger: true, onClick: () => onDeleteSection(s) }]} />}</td>
                  </tr>
                )}
                {items.map((i) => (
                  <tr key={i.id} className="border-b border-line align-top last:border-0">
                    <td className="num px-4 py-3 text-muted">{numbers.get(i.id)}</td>
                    <td data-cell="title" className="max-w-80 px-3 py-3">
                      <span className="font-medium">{i.name}</span>
                      <span className="block text-xs text-muted">{[i.code, i.hsn && `HSN ${i.hsn}`, `${i.gstRate}% GST`].filter(Boolean).join(" · ")}</span>
                      {i.description && <span className="mt-0.5 line-clamp-2 text-xs text-muted">{i.description}</span>}
                    </td>
                    <td data-cell={[i.nos, i.length, i.width, i.height].some((d) => d !== null) ? "meta" : undefined} className="num whitespace-nowrap px-3 py-3 text-muted">{[i.nos, i.length, i.width, i.height].some((d) => d !== null) ? [i.nos, i.length, i.width, i.height].map((d) => (d === null ? "–" : fmtQty(d))).join(" × ") : "—"}</td>
                    <td data-cell="meta" className="num whitespace-nowrap px-3 py-3 text-right phone:-order-1">{fmtQty(i.quantity)} {i.unit}{phone && ` × ${formatINR(i.saleRate, true)}`}</td>
                    <td className="num whitespace-nowrap px-3 py-3 text-right">{formatINR(i.saleRate, true)}<span className="block text-xs text-muted">cost {formatINR(i.unitCost, true)}</span></td>
                    <td data-cell="amount" className="num whitespace-nowrap px-3 py-3 text-right font-medium">{formatINR(i.amount)}</td>
                    <td data-cell="wide" className="px-3 py-3">
                      <button type="button" onClick={() => onWork(i.id)} className="text-left hover:underline phone:flex phone:w-full phone:items-center phone:justify-between phone:gap-3 phone:py-2" aria-label={`Work done on ${i.name}`}>
                        <ProgressBar value={i.quantity ? (i.doneQty / i.quantity) * 100 : 0} />
                        <span className="text-xs text-brand-700">{i.links.length ? `${i.links.length} task${i.links.length === 1 ? "" : "s"}` : i.measured ? `${fmtQty(i.doneQty)} ${i.unit} measured` : "Link tasks or measure"}</span>
                      </button>
                    </td>
                    <td data-cell={i.billedQty ? "status" : undefined} data-after="billed" className="num whitespace-nowrap px-3 py-3 text-right">{i.billedQty ? `${fmtQty(i.billedQty)} ${i.unit}` : "—"}</td>
                    <td data-cell="menu" className="py-2 pr-2 text-right"><RowMenu label={`${i.name} actions`} items={[{ label: "Work done", onClick: () => onWork(i.id) }, { label: "Edit", hidden: !draft || !canEdit, onClick: () => onEdit(i) }, { label: "Delete", danger: true, hidden: !draft || !canEdit, onClick: () => onDelete(i) }]} /></td>
                  </tr>
                ))}
              </Fragment>
            ))}
          </tbody>
          <tfoot>
            <tr className="border-t border-line-strong font-semibold">
              <td data-cell="title" colSpan={5} className="px-4 py-3">Total before GST{boq.discountPct ? `, after ${boq.discountPct}% discount` : ""}</td>
              <td data-cell="amount" className="num px-3 py-3 text-right">{formatINR(boq.totals.value)}</td>
              <td colSpan={3} />
            </tr>
          </tfoot>
        </table>
      </div>
    </Card>
  );
}

function Milestones({ boq, canEdit, onEdit, onDelete }: { boq: BoqDetail; canEdit: boolean; onEdit: (m: BoqMilestoneView) => void; onDelete: (m: BoqMilestoneView) => void }) {
  const planned = boq.milestones.reduce((s, m) => s + m.amount, 0);
  return (
    <Card>
      {!boq.milestones.length ? (
        <EmptyState title="No milestones">For clients who pay by stage, e.g. 20% on agreement and 30% when the roof is cast.</EmptyState>
      ) : (
        <>
          <ul className="divide-y divide-line text-sm">
            {boq.milestones.map((m) => (
              <li key={m.id} className="flex items-center gap-3 px-5 py-3.5">
                <div className="min-w-0 flex-1">
                  <p className="flex flex-wrap items-center gap-2 font-medium">{m.name} {m.invoice ? <Badge tone="green">Billed · {m.invoice.number}</Badge> : <Badge>Not billed</Badge>}</p>
                  <p className="text-xs text-muted">{m.pct !== null ? `${m.pct}% of the BOQ` : "Fixed amount"} · {m.gstRate}% GST{m.dueDate ? ` · due ${formatDate(m.dueDate)}` : ""}</p>
                </div>
                <p className="num font-semibold">{formatINR(m.amount)}</p>
                {canEdit && !m.invoice && <RowMenu label={`${m.name} actions`} items={[{ label: "Edit", onClick: () => onEdit(m) }, { label: "Delete", danger: true, onClick: () => onDelete(m) }]} />}
              </li>
            ))}
          </ul>
          <p className="border-t border-line px-5 py-3 text-xs text-muted">{formatINR(planned)} of {formatINR(boq.totals.value)} is planned in milestones, before GST.</p>
        </>
      )}
    </Card>
  );
}

function Bills({ projectId, boq, href }: { projectId: string; boq: BoqDetail; href: string }) {
  const bills = useBoqBills(projectId, boq.id);
  if (bills.isLoading) return <Spinner />;
  if (bills.error || !bills.data) return <ErrorState error={bills.error} onRetry={() => bills.refetch()} />;
  const { invoices, proformas } = bills.data;
  if (!invoices.length && !proformas.length) {
    return <Card><EmptyState title="No bills yet">{boq.status === "draft" ? "Mark the BOQ as agreed by the client, then bill the work as it gets done." : "Raise an RA bill for the work done, or bill a milestone."}</EmptyState></Card>;
  }
  const row = "grid grid-cols-[1fr_auto] items-center gap-3 px-5 py-3.5 hover:bg-surface/70";
  return (
    <div className="space-y-4 text-sm">
      {invoices.length > 0 && (
        <Card>
          <ul className="divide-y divide-line">
            {invoices.map((i) => (
              <li key={i.id}>
                <Link href={`${href}/${i.id}`} className={row}>
                  <div className="min-w-0">
                    <p className="flex flex-wrap items-center gap-2 font-medium">{i.number} <Badge>{INVOICE_KIND_LABELS[i.kind]}</Badge>{i.approvalStatus !== "approved" && <ApprovalBadge status={i.approvalStatus} />}{i.approvalStatus === "approved" && <Badge tone={i.dueNow > 0 ? "amber" : "green"}>{i.dueNow > 0 ? `${formatINR(i.dueNow)} due` : "Received"}</Badge>}</p>
                    <p className="text-xs text-muted">{formatDate(i.date)} · {formatINR(i.subtotal)} before GST{i.retention > 0 ? ` · ${formatINR(i.retention)} retention ${i.retentionReleased ? "released" : "held"}` : ""}</p>
                  </div>
                  <p className="num font-semibold">{formatINR(i.total)}</p>
                </Link>
              </li>
            ))}
          </ul>
        </Card>
      )}
      {proformas.length > 0 && (
        <Card>
          <h3 className="border-b border-line px-5 py-3 text-sm font-semibold">Proforma invoices <span className="font-normal text-muted">· not in any balance</span></h3>
          <ul className="divide-y divide-line">
            {proformas.map((p) => (
              <li key={p.id}>
                <Link href={`${href}/${p.id}?proforma=1`} className={row}>
                  <div className="min-w-0">
                    <p className="flex flex-wrap items-center gap-2 font-medium">{p.number} <Badge tone={PROFORMA_TONE[p.status]}>{PROFORMA_STATUS_LABELS[p.status]}</Badge></p>
                    <p className="text-xs text-muted">{formatDate(p.date)} · {proformaSource({ kind: p.kind, boq: null })}</p>
                  </div>
                  <p className="num font-semibold">{formatINR(p.total)}</p>
                </Link>
              </li>
            ))}
          </ul>
        </Card>
      )}
    </div>
  );
}

function Versions({ boq }: { boq: BoqDetail }) {
  return (
    <div className="space-y-4 text-sm">
      <Card>
        {!boq.revisions.length ? <EmptyState title="Not agreed yet">Each version the client agrees to is kept here.</EmptyState> : (
          <ul className="divide-y divide-line">
            {boq.revisions.map((r, i) => {
              const older = boq.revisions[i + 1];
              return (
                <li key={r.revision} className="flex items-center gap-3 px-5 py-3.5">
                  <div className="min-w-0 flex-1">
                    <p className="font-medium">{r.revision === 1 ? "First agreed version" : `Revision ${r.revision}`}</p>
                    <p className="text-xs text-muted">{formatDate(r.agreedAt)}{r.agreedBy ? ` · ${r.agreedBy}` : ""}{r.note ? ` · ${r.note}` : ""}</p>
                  </div>
                  <div className="text-right">
                    <p className="num font-semibold">{formatINR(r.value)}</p>
                    {older && <p className="num text-xs text-muted">{r.value >= older.value ? "+" : "−"}{formatINR(Math.abs(r.value - older.value))}</p>}
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </Card>
      <HistoryPanel recordId={boq.id} />
    </div>
  );
}

function useSave(done: string, onClose: () => void) {
  const invalidate = useInvalidateBoq();
  const err = useApiErrors();
  const [saving, setSaving] = useState(false);
  const save = async (work: () => Promise<unknown>) => {
    setSaving(true);
    try {
      await work();
      await invalidate();
      toast.success(done);
      onClose();
    } catch (e) {
      err.fail(e);
    } finally {
      setSaving(false);
    }
  };
  return { err, saving, save };
}

function SectionDialog({ url, section, onClose }: { url: string; section: { id?: string; name: string }; onClose: () => void }) {
  const [name, setName] = useState(section.name);
  const { err, saving, save } = useSave("Section saved", onClose);
  return (
    <Dialog open onClose={onClose} title={section.id ? "Rename section" : "Add section"}>
      <form className="space-y-4 text-text" onSubmit={(e) => { e.preventDefault(); void save(() => api(section.id ? `${url}/sections/${section.id}` : `${url}/sections`, { method: section.id ? "PATCH" : "POST", body: { name } })); }}>
        <Field label="Section name" required error={err.get("name")}>{(p) => <Input {...p} autoFocus value={name} onChange={(e) => setName(e.target.value)} placeholder="Civil work" />}</Field>
        <div className="flex justify-end gap-2"><Button variant="secondary" onClick={onClose}>Cancel</Button><Button type="submit" loading={saving}>Save</Button></div>
      </form>
    </Dialog>
  );
}

function MilestoneDialog({ url, boq, milestone: m, onClose }: { url: string; boq: BoqDetail; milestone?: BoqMilestoneView; onClose: () => void }) {
  const [v, setV] = useState({ name: m?.name ?? "", by: m && m.pct === null ? "amount" : "pct", value: str(m ? m.pct ?? m.amount : ""), gstRate: str(m?.gstRate ?? boq.items[0]?.gstRate ?? 18), hsn: m?.hsn ?? "", dueDate: m?.dueDate ?? "" });
  const { err, saving, save } = useSave("Milestone saved", onClose);
  const amount = v.by === "pct" ? (boq.totals.value * (Number(v.value) || 0)) / 100 : null;
  return (
    <Dialog open onClose={onClose} title={m ? "Edit milestone" : "Add milestone"}>
      <form
        className="space-y-4 text-text"
        onSubmit={(e) => {
          e.preventDefault();
          void save(() => api(m ? `${url}/milestones/${m.id}` : `${url}/milestones`, { method: m ? "PATCH" : "POST", body: { name: v.name, pct: v.by === "pct" ? v.value : null, amount: v.by === "amount" ? v.value : null, gstRate: v.gstRate, hsn: v.hsn, dueDate: v.dueDate } }));
        }}
      >
        <Field label="Milestone" required error={err.get("name")}>{(p) => <Input {...p} autoFocus value={v.name} onChange={(e) => setV({ ...v, name: e.target.value })} placeholder="Roof slab cast" />}</Field>
        <div className="flex gap-4 text-sm" role="radiogroup" aria-label="Billed as">
          {([["pct", "% of the BOQ"], ["amount", "Fixed amount"]] as const).map(([k, label]) => (
            <label key={k} className="flex cursor-pointer items-center gap-2"><input type="radio" className="accent-brand-600" checked={v.by === k} onChange={() => setV({ ...v, by: k, value: "" })} />{label}</label>
          ))}
        </div>
        <div className="grid grid-cols-2 gap-3">
          <Field label={v.by === "pct" ? "Percentage" : "Amount before GST (₹)"} required error={err.get("pct") ?? err.get("amount")} hint={amount ? formatINR(amount, true) : undefined}>{(p) => <Input {...p} inputMode="decimal" value={v.value} onChange={(e) => setV({ ...v, value: e.target.value })} />}</Field>
          <Field label="GST" error={err.get("gstRate")}>{(p) => <GstSelect id={p.id} value={v.gstRate} onChange={(gstRate) => setV({ ...v, gstRate })} />}</Field>
          <Field label="HSN/SAC" error={err.get("hsn")}>{(p) => <Input {...p} value={v.hsn} onChange={(e) => setV({ ...v, hsn: e.target.value })} />}</Field>
          <Field label="Expected on" error={err.get("dueDate")}>{(p) => <Input {...p} type="date" value={v.dueDate} onChange={(e) => setV({ ...v, dueDate: e.target.value })} />}</Field>
        </div>
        <div className="flex justify-end gap-2"><Button variant="secondary" onClick={onClose}>Cancel</Button><Button type="submit" loading={saving}>Save</Button></div>
      </form>
    </Dialog>
  );
}
