"use client";

import { useState } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { toast } from "sonner";
import { Boxes, ChevronDown, ClipboardList, Download, Minus, PackageCheck, Pencil, Plus, Search } from "lucide-react";
import type { RequestTab } from "@offsite/shared";
import { api, downloadFile } from "@/lib/api";
import { useCompanyId, usePermission } from "@/lib/company";
import { useIsPhone } from "@/lib/use-is-phone";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Input, Select } from "@/components/ui/form";
import { Menu } from "@/components/ui/menu";
import { Dialog } from "@/components/ui/overlay";
import { Card, EmptyState, ErrorState, Spinner, segItem, segTrack } from "@/components/ui/misc";
import { useProject } from "@/features/projects/api";
import { fmtQty, projectBase, useInvalidateMaterials, useMaterialCategories, useProjectMaterials, type MaterialView, type PendingReceive, type ProjectMaterialRow, type RequestRow } from "./api";
import { EntryDetailDrawer, RecentEntries } from "./entries";
import {
  MaterialBillDrawer,
  MaterialDetailDrawer,
  MaterialPickerDrawer,
  PendingReceiveDrawer,
  PurchaseOrderFormDrawer,
  ReceivedFormDrawer,
  RequestFormDrawer,
  RequestsDrawer,
  TransferFormDrawer,
  TransferInDrawer,
  UsageFormDrawer,
} from "./lazy";
import type { ReceiveLine } from "./received-form";

type Open =
  | { kind: "request"; materials?: MaterialView[] }
  | { kind: "order"; rows: RequestRow[] }
  | { kind: "received"; lines?: ReceiveLine[]; partyId?: string }
  | { kind: "used" | "wastage"; materials?: MaterialView[] }
  | { kind: "transfer"; materials?: MaterialView[] }
  | { kind: "purchased" }
  | { kind: "newItem" }
  | null;

/** Project → Material: stock by category, the "+ Create" menu, requests and pending-to-receive. */
export function MaterialTab({ projectId }: { projectId: string }) {
  const companyId = useCompanyId();
  const search = useSearchParams();
  const router = useRouter();
  const pathname = usePathname();
  const canEdit = usePermission("project", "edit");
  const canBill = usePermission("finance", "create");
  const project = useProject(projectId);
  const categories = useMaterialCategories();
  const phone = useIsPhone();
  const [query, setQuery] = useState("");
  const [categoryId, setCategoryId] = useState("");
  const [view, setView] = useState<"list" | "recent">("list");
  const list = useProjectMaterials(projectId, { search: query.trim() || undefined, categoryId: categoryId || undefined });
  const [open, setOpen] = useState<Open>(null);
  const [requestsTab, setRequestsTab] = useState<RequestTab | null>((search.get("requests") as RequestTab | null) ?? null);
  const [pendingOpen, setPendingOpen] = useState(false);
  const [transferIn, setTransferIn] = useState<PendingReceive["transfers"][number] | null>(null);
  const [detailId, setDetailId] = useState<string | null>(null);
  const [entryId, setEntryId] = useState<string | null>(null);
  const [estimating, setEstimating] = useState<ProjectMaterialRow | null>(null);
  const [exporting, setExporting] = useState(false);
  const projectName = project.data?.name ?? "";
  const counts = list.data?.counts;
  // The forms wait for the list, so loading them doesn't slow it down; asking for one brings them at once.
  const formsReady = !list.isLoading || !!open || !!requestsTab || pendingOpen;

  const closeRequests = () => {
    setRequestsTab(null);
    if (search.get("requests")) router.replace(pathname, { scroll: false });
  };

  async function exportXlsx() {
    setExporting(true);
    try {
      await downloadFile(`${projectBase(companyId, projectId)}/materials/export`, "materials.xlsx");
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setExporting(false);
    }
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap gap-2 phone:w-full phone:flex-nowrap">
          <div className="relative w-64 phone:min-w-0 phone:flex-1">
            <Search className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-muted" aria-hidden />
            <Input className="pl-9" placeholder="Search material" value={query} onChange={(e) => setQuery(e.target.value)} aria-label="Search material" />
          </div>
          <Select className="w-48 phone:w-36 phone:shrink-0" value={categoryId} onChange={(e) => setCategoryId(e.target.value)} aria-label="Material category">
            <option value="">{phone ? "Category" : "Material category"}</option>
            {categories.data?.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </Select>
        </div>
        <div className="flex items-center gap-2 phone:w-full phone:flex-wrap">
          <IconCount label="Pending to receive" short="To receive" count={counts?.pendingReceive} onClick={() => setPendingOpen(true)}>
            <PackageCheck className="h-4 w-4" />
          </IconCount>
          <IconCount label="Material requests" short="Requests" count={counts?.pendingRequests} onClick={() => setRequestsTab("pending")}>
            <ClipboardList className="h-4 w-4" />
          </IconCount>
          <Button variant="secondary" size="icon" onClick={exportXlsx} loading={exporting} aria-label="Download Excel" title="Download Excel">
            {!exporting && <Download className="h-4 w-4" />}
          </Button>
          {canEdit && <CreateMenu canBill={canBill} onPick={(kind) => setOpen({ kind } as Open)} />}
        </div>
      </div>

      <div className={segTrack} role="tablist">
        {(
          [
            ["list", "Material list"],
            ["recent", "Recent entries"],
          ] as const
        ).map(([k, label]) => (
          <button
            key={k}
            type="button"
            role="tab"
            aria-selected={view === k}
            onClick={() => setView(k)}
            className={segItem(view === k)}
          >
            {label}
          </button>
        ))}
      </div>

      {view === "recent" ? (
        <RecentEntries projectId={projectId} onOpen={setEntryId} />
      ) : list.isLoading ? (
        <Spinner />
      ) : list.error ? (
        <ErrorState error={list.error} onRetry={() => list.refetch()} />
      ) : !list.data?.groups.length ? (
        <Card>
          <EmptyState
            icon={<Boxes className="h-5 w-5" />}
            title={query || categoryId ? "No materials match" : "No materials on this project yet"}
            action={
              canEdit &&
              !query &&
              !categoryId && (
                <div className="flex gap-2">
                  <Button variant="secondary" onClick={() => setOpen({ kind: "newItem" })}>
                    Add materials
                  </Button>
                  <Button onClick={() => setOpen({ kind: "request" })}>Request material</Button>
                </div>
              )
            }
          >
            {!query && !categoryId && "Add materials from the library with an estimate, or raise a request; they show here with what was received and what is in stock."}
          </EmptyState>
        </Card>
      ) : (
        <div className="space-y-4">
          {list.data.groups.map((g) => (
            <Card key={g.category?.id ?? "none"} className="overflow-x-auto">
              <table className="card-table w-full min-w-[760px] text-sm">
                <thead>
                  <tr className="bg-ink-50/70 text-left">
                    <th className="px-4 py-3 text-[13px] font-semibold text-text">{g.category?.name ?? "Uncategorised"}</th>
                    <th className="w-24 px-3 py-3 text-xs font-medium text-muted">Unit</th>
                    <th className="w-32 px-3 py-3 text-center text-xs font-medium text-muted">Estimated</th>
                    <th className="w-28 px-3 py-3 text-right text-xs font-medium text-muted">Received</th>
                    <th className="w-32 px-3 py-3 text-right text-xs font-medium text-muted">Current stock</th>
                    <th className="w-28" />
                  </tr>
                </thead>
                <tbody>
                  {g.items.map((row) => (
                    <tr key={row.material.id} className="group border-t border-line transition-colors hover:bg-ink-50/60">
                      <td data-cell="title" className="px-4 py-3">
                        <button type="button" onClick={() => setDetailId(row.material.id)} className="text-left font-medium text-text hover:text-brand-700 hover:underline">
                          {row.material.name}
                        </button>
                      </td>
                      <td className="px-3 py-3 text-muted">{row.material.unit}</td>
                      <td data-label="Estimated" className="px-3 py-3 text-center">
                        {row.estimated > 0 ? (
                          <button
                            type="button"
                            disabled={!canEdit}
                            onClick={() => setEstimating(row)}
                            className="inline-flex items-center gap-1 rounded px-1.5 text-text hover:bg-surface disabled:hover:bg-transparent phone:px-0 phone:py-1"
                          >
                            {fmtQty(row.estimated)}
                            {canEdit && <Pencil className="h-3 w-3 text-muted md:opacity-0 md:group-hover:opacity-100 pointer-coarse:opacity-100" />}
                          </button>
                        ) : canEdit ? (
                          <button type="button" onClick={() => setEstimating(row)} className="rounded-md border border-brand-300 px-2.5 py-0.5 text-xs font-medium text-brand-700 hover:bg-brand-50 phone:py-1.5">
                            + Add
                          </button>
                        ) : (
                          <span className="text-muted">—</span>
                        )}
                      </td>
                      <td data-cell="meta" data-before="Received" className="px-3 py-3 text-right tabular-nums">{fmtQty(row.received)}</td>
                      <td data-cell="amount" data-after={`${row.material.unit} in stock`} className={cn("px-3 py-3 text-right font-medium tabular-nums", row.stock <= 0 && "text-muted")}>{fmtQty(row.stock)}</td>
                      <td data-cell={canEdit ? "wide" : undefined} className="px-3 py-3">
                        {canEdit && (
                          <div className="flex justify-end gap-2 phone:*:flex phone:*:h-10 phone:*:flex-1 phone:*:items-center phone:*:justify-center phone:*:gap-1.5 phone:*:text-[13px] phone:*:font-medium phone:*:text-text">
                            <button
                              type="button"
                              aria-label={`Received ${row.material.name}`}
                              title="Material received"
                              onClick={() => setOpen({ kind: "received", lines: [{ material: row.material, quantity: "", requestLine: null }] })}
                              className="rounded-md bg-surface p-1.5 text-muted ring-1 ring-line hover:bg-emerald-600 hover:text-white hover:ring-emerald-600"
                            >
                              <Plus className="h-3.5 w-3.5" />
                              <span className="md:hidden">Received</span>
                            </button>
                            <button
                              type="button"
                              aria-label={`Used ${row.material.name}`}
                              title="Used entry"
                              onClick={() => setOpen({ kind: "used", materials: [row.material] })}
                              className="rounded-md bg-surface p-1.5 text-muted ring-1 ring-line hover:bg-red-600 hover:text-white hover:ring-red-600"
                            >
                              <Minus className="h-3.5 w-3.5" />
                              <span className="md:hidden">Used</span>
                            </button>
                          </div>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </Card>
          ))}
        </div>
      )}

      {formsReady && (
        <>
          <RequestFormDrawer open={open?.kind === "request"} onClose={() => setOpen(null)} projectId={projectId} initial={open?.kind === "request" ? open.materials : undefined} />
          <ReceivedFormDrawer
            open={open?.kind === "received"}
            onClose={() => setOpen(null)}
            projectId={projectId}
            initial={open?.kind === "received" ? open.lines : undefined}
            partyId={open?.kind === "received" ? open.partyId : undefined}
          />
          <UsageFormDrawer
            open={open?.kind === "used" || open?.kind === "wastage"}
            onClose={() => setOpen(null)}
            projectId={projectId}
            type={open?.kind === "wastage" ? "wastage" : "used"}
            initial={open?.kind === "used" || open?.kind === "wastage" ? open.materials : undefined}
          />
          <TransferFormDrawer open={open?.kind === "transfer"} onClose={() => setOpen(null)} projectId={projectId} projectName={projectName} />
          <MaterialBillDrawer open={open?.kind === "purchased"} onClose={() => setOpen(null)} projectId={projectId} />
          <AddToProject open={open?.kind === "newItem"} onClose={() => setOpen(null)} projectId={projectId} />
          <RequestsDrawer
            open={!!requestsTab}
            onClose={closeRequests}
            projectId={projectId}
            projectName={projectName}
            initialTab={requestsTab ?? "pending"}
            onReceive={(lines, partyId) => {
              closeRequests();
              setOpen({ kind: "received", lines, partyId });
            }}
            onOrder={(rows) => {
              closeRequests();
              setOpen({ kind: "order", rows });
            }}
          />
          {open?.kind === "order" && (
            <PurchaseOrderFormDrawer projectId={projectId} requests={open.rows} onClose={() => setOpen(null)} onSaved={(id) => router.push(`/c/${companyId}/p/${projectId}/purchase-orders/${id}`)} />
          )}
          <PendingReceiveDrawer
            open={pendingOpen}
            onClose={() => setPendingOpen(false)}
            projectId={projectId}
            onReceiveTransfer={(t) => {
              setPendingOpen(false);
              setTransferIn(t);
            }}
            onReceiveItems={(lines, partyId) => {
              setPendingOpen(false);
              setOpen({ kind: "received", lines, partyId });
            }}
          />
          <TransferInDrawer open={!!transferIn} onClose={() => setTransferIn(null)} projectId={projectId} transfer={transferIn} />
          <MaterialDetailDrawer projectId={projectId} materialId={detailId} onClose={() => setDetailId(null)} onOpenEntry={(id) => setEntryId(id)} />
        </>
      )}
      <EntryDetailDrawer projectId={projectId} entryId={entryId} onClose={() => setEntryId(null)} />
      <EstimateDialog projectId={projectId} row={estimating} onClose={() => setEstimating(null)} />
    </div>
  );
}

function IconCount({ label, short, count, onClick, children }: { label: string; /** Beside the icon on phones, where no tooltip explains it. */ short: string; count?: number; onClick: () => void; children: React.ReactNode }) {
  return (
    <button type="button" onClick={onClick} aria-label={`${label}${count ? ` (${count})` : ""}`} title={label} className="relative rounded-md border border-line bg-white p-2 text-muted shadow-xs hover:text-text phone:flex phone:h-10 phone:grow phone:items-center phone:justify-center phone:gap-2 phone:rounded-[10px] phone:border-line-strong phone:text-sm phone:font-medium phone:text-text">
      {children}
      <span className="md:hidden">{short}</span>
      <span className={cn("min-w-4 rounded-full px-1 text-[10px] font-semibold leading-4 phone:min-w-5 phone:text-xs phone:leading-5 md:absolute md:-right-1.5 md:-top-1.5", count ? "bg-brand-600 text-white" : "bg-surface text-muted ring-1 ring-line")}>
        {count ?? 0}
      </span>
    </button>
  );
}

const CREATE_ITEMS: { kind: NonNullable<Open>["kind"]; label: string; tone: string; needsBill?: boolean }[] = [
  { kind: "request", label: "+ Request", tone: "bg-brand-50 text-brand-700 hover:bg-brand-100" },
  { kind: "purchased", label: "+ Purchased", tone: "bg-brand-50 text-brand-700 hover:bg-brand-100", needsBill: true },
  { kind: "received", label: "+ Received", tone: "bg-emerald-50 text-emerald-700 hover:bg-emerald-100" },
  { kind: "used", label: "+ Used", tone: "bg-red-50 text-red-700 hover:bg-red-100" },
  { kind: "transfer", label: "+ Material transfer", tone: "bg-brand-50 text-brand-700 hover:bg-brand-100" },
  { kind: "wastage", label: "+ Material wastage", tone: "bg-brand-50 text-brand-700 hover:bg-brand-100" },
];

/** "+ Create" with the entry types, like the demo's Material menu. */
function CreateMenu({ canBill, onPick }: { canBill: boolean; onPick: (kind: NonNullable<Open>["kind"]) => void }) {
  return (
    <div className="phone:grow">
      <Menu
        title="Material"
        className="w-80 p-4 shadow-lg"
        trigger={(props) => (
          <Button {...props} className="phone:w-full">
            <Plus className="h-4 w-4" /> Create <ChevronDown className="h-3.5 w-3.5" />
          </Button>
        )}
      >
        {(close) => {
          const pick = (kind: NonNullable<Open>["kind"]) => {
            close();
            onPick(kind);
          };
          return (
            <>
              <p className="mb-3 text-base font-semibold phone:hidden">Material</p>
              <div className="grid grid-cols-2 gap-2 phone:*:min-h-12">
                {CREATE_ITEMS.filter((i) => !i.needsBill || canBill).map((i) => (
                  <button key={i.kind} role="menuitem" type="button" onClick={() => pick(i.kind)} className={cn("rounded-md px-3 py-2 text-[13px] font-medium", i.tone)}>
                    {i.label}
                  </button>
                ))}
                <button role="menuitem" type="button" onClick={() => pick("newItem")} className="col-span-2 rounded-md border border-brand-300 px-3 py-2 text-[13px] font-medium text-brand-700 hover:bg-brand-50">
                  + New material item
                </button>
              </div>
            </>
          );
        }}
      </Menu>
    </div>
  );
}

/** "+ New material item": put library materials on this project's list (and create new ones). */
function AddToProject({ open, onClose, projectId }: { open: boolean; onClose: () => void; projectId: string }) {
  const companyId = useCompanyId();
  const invalidate = useInvalidateMaterials();
  return (
    <MaterialPickerDrawer
      open={open}
      onClose={onClose}
      mode="library"
      projectId={projectId}
      onPick={async (picked) => {
        try {
          await api(`${projectBase(companyId, projectId)}/materials`, { method: "POST", body: { materialIds: picked.map((p) => p.material.id) } });
          await invalidate();
          toast.success(`${picked.length} material${picked.length === 1 ? "" : "s"} added to the project`);
        } catch (e) {
          toast.error((e as Error).message);
        }
      }}
    />
  );
}

function EstimateDialog({ projectId, row, onClose }: { projectId: string; row: ProjectMaterialRow | null; onClose: () => void }) {
  return row ? <EstimateInner projectId={projectId} row={row} onClose={onClose} /> : null;
}

function EstimateInner({ projectId, row, onClose }: { projectId: string; row: ProjectMaterialRow; onClose: () => void }) {
  const companyId = useCompanyId();
  const invalidate = useInvalidateMaterials();
  const [value, setValue] = useState(row.estimated ? String(row.estimated) : "");
  const [busy, setBusy] = useState(false);
  async function save() {
    setBusy(true);
    try {
      await api(`${projectBase(companyId, projectId)}/materials/${row.material.id}/estimate`, { method: "PUT", body: { estimatedQty: value === "" ? 0 : value } });
      await invalidate();
      onClose();
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <Dialog
      open
      onClose={onClose}
      title={`Estimated quantity · ${row.material.name}`}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button onClick={save} loading={busy}>
            Save
          </Button>
        </>
      }
    >
      <form
        onSubmit={(e) => {
          e.preventDefault();
          save();
        }}
        className="space-y-1 text-text"
      >
        <div className="relative">
          <Input autoFocus inputMode="decimal" value={value} onChange={(e) => setValue(e.target.value)} aria-label="Estimated quantity" className="pr-16" />
          <span className="pointer-events-none absolute right-2 top-1.5 rounded bg-brand-50 px-2 py-0.5 text-xs font-medium text-brand-700">{row.material.unit}</span>
        </div>
        <p className="text-xs text-muted">How much this project needs in total. The order planner report compares it with what was received.</p>
      </form>
    </Dialog>
  );
}
