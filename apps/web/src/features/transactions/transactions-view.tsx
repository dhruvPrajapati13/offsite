"use client";

import { useState } from "react";
import { toast } from "sonner";
import { Download, Paperclip, ReceiptIndianRupee, Truck } from "lucide-react";
import { ALL_TRANSACTION_TYPES, TRANSACTION_TYPE_LABELS, type TransactionKind, type TransactionType } from "@offsite/shared";
import { downloadFile } from "@/lib/api";
import { useCompanyId, usePermission } from "@/lib/company";
import { useOpenParam } from "@/lib/use-open-param";
import { formatDate, formatINR, formatINRShort } from "@/lib/format";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Input, Select } from "@/components/ui/form";
import { Badge, Card, EmptyState, ErrorState, Spinner } from "@/components/ui/misc";
import { ApprovalBadge } from "@/features/approvals/components";
import { useProjectOptions } from "@/features/finance/api";
import {
  amountTone,
  transactionQuery,
  txBase,
  TYPE_TONE,
  useTransactions,
  type ApprovalState,
  type TransactionDetail,
  type TransactionFilters,
  type TxScope,
} from "./api";
import { AddTransactionMenu, type MaterialEntryKind } from "./add-menu";
import { useUnbilledVendors } from "@/features/materials/api";
import { MaterialBillDrawer } from "@/features/materials/bill-form";
import { MaterialReturnDrawer } from "@/features/materials/return-form";
import { UnbilledItemsDrawer } from "@/features/materials/unbilled-drawer";
import type { UnbilledItem } from "@/features/materials/api";
import { TransactionDetailDrawer } from "./transaction-detail";
import { TransactionFormDrawer } from "./transaction-form";

const EMPTY: TransactionFilters = { type: "", from: "", to: "", projectId: "", status: "" };

/**
 * Transactions list with totals, filters, export, add, and a detail drawer (opened by `?open=<id>` too).
 * In company Finance it also shows and filters by project, including office entries.
 */
export function TransactionsView({ scope }: { scope: TxScope }) {
  const companyId = useCompanyId();
  const company = !("projectId" in scope);
  const canView = usePermission("finance", "view");
  const canCreate = usePermission("finance", "create");
  const [filters, setFilters] = useState<TransactionFilters>(EMPTY);
  const [newType, setNewType] = useState<TransactionType | null>(null);
  const [editing, setEditing] = useState<TransactionDetail | null>(null);
  const [openId, setOpenId] = useOpenParam();
  const [exporting, setExporting] = useState(false);
  const projectId = "projectId" in scope ? scope.projectId : null;
  const [material, setMaterial] = useState<MaterialEntryKind | "unbilled" | null>(null);
  const [billFrom, setBillFrom] = useState<{ partyId: string; items: UnbilledItem[] } | null>(null);
  const unbilled = useUnbilledVendors(projectId ?? "", !!projectId && canCreate);
  const unbilledCount = unbilled.data?.reduce((s, v) => s + v.count, 0) ?? 0;
  const projects = useProjectOptions(company);
  const list = useTransactions(scope, filters);
  const data = list.data;
  const filtered = Object.values(filters).some(Boolean);
  const set = (k: keyof TransactionFilters, v: string) => setFilters((f) => ({ ...f, [k]: v }));

  async function exportXlsx() {
    setExporting(true);
    try {
      await downloadFile(`${txBase(companyId, scope)}/export${transactionQuery(filters)}`, "transactions.xlsx");
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setExporting(false);
    }
  }

  return (
    <div className="space-y-5">
      {data?.summary && (
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
          <Stat label="Money in" value={data.summary.moneyIn} tone="text-emerald-700" />
          <Stat label="Money out" value={data.summary.moneyOut} tone="text-red-700" hint={company ? "Payments, expenses and salaries" : "Payments out + expenses"} />
          <Stat label="Net" value={data.summary.net} tone={data.summary.net >= 0 ? "text-emerald-700" : "text-red-700"} />
          <Stat label="Purchases" value={data.summary.purchases} hint={`Input GST ${formatINRShort(data.summary.inputGst)}`} />
          <Stat
            label="Expenses"
            value={data.summary.expenses}
            hint={`Sales ${formatINRShort(data.summary.sales)} · Output GST ${formatINRShort(data.summary.outputGst)}`}
          />
        </div>
      )}

      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="flex flex-wrap items-end gap-2">
          {company && (
            <Labelled label="Project">
              <Select className="w-52" value={filters.projectId} onChange={(e) => set("projectId", e.target.value)}>
                <option value="">All projects and office</option>
                <option value="company">Company (office) only</option>
                {projects.data?.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </Select>
            </Labelled>
          )}
          <Labelled label="Type">
            <Select className="w-40" value={filters.type} onChange={(e) => set("type", e.target.value as TransactionKind | "")}>
              <option value="">All types</option>
              {ALL_TRANSACTION_TYPES.map((t) => (
                <option key={t} value={t}>
                  {TRANSACTION_TYPE_LABELS[t]}
                </option>
              ))}
            </Select>
          </Labelled>
          <Labelled label="Status">
            <Select className="w-36" value={filters.status} onChange={(e) => set("status", e.target.value as ApprovalState | "")}>
              <option value="">Any status</option>
              <option value="approved">Approved</option>
              <option value="pending">Pending approval</option>
              <option value="rejected">Rejected</option>
            </Select>
          </Labelled>
          <Labelled label="From">
            <Input type="date" className="w-40" value={filters.from} onChange={(e) => set("from", e.target.value)} />
          </Labelled>
          <Labelled label="To">
            <Input type="date" className="w-40" value={filters.to} onChange={(e) => set("to", e.target.value)} />
          </Labelled>
          {filtered && (
            <Button variant="ghost" onClick={() => setFilters(EMPTY)}>
              Clear
            </Button>
          )}
        </div>
        <div className="flex gap-2">
          {canView && (
            <Button variant="secondary" onClick={exportXlsx} loading={exporting}>
              <Download className="h-4 w-4" /> Export
            </Button>
          )}
          {projectId && canCreate && (
            <Button variant="secondary" onClick={() => setMaterial("unbilled")} title="Unbilled material items" aria-label={`Unbilled material items (${unbilledCount})`}>
              <Truck className="h-4 w-4" /> Unbilled
              <span className={cn("rounded-full px-1.5 text-xs", unbilledCount ? "bg-brand-600 text-white" : "bg-surface text-muted")}>{unbilledCount}</span>
            </Button>
          )}
          {canCreate && <AddTransactionMenu onPick={setNewType} onPickMaterial={projectId ? setMaterial : undefined} />}
        </div>
      </div>

      {data?.ownOnly && <p className="text-xs text-muted">You can see the entries you added.</p>}
      {data?.summary && <p className="-mt-2 text-xs text-muted">Totals count approved entries only.</p>}

      <Card>
        {list.isLoading ? (
          <Spinner label="Loading transactions" />
        ) : list.error ? (
          <ErrorState error={list.error} onRetry={() => list.refetch()} />
        ) : !data?.items.length ? (
          <EmptyState icon={<ReceiptIndianRupee className="h-5 w-5" />} title={filtered ? "No transactions match these filters" : "No transactions yet"}>
            {filtered
              ? "Try different filters."
              : canCreate
                ? company
                  ? "Record office expenses here, or entries for any project."
                  : "Record payments, purchase bills and site expenses for this project."
                : undefined}
          </EmptyState>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-line text-left text-xs text-muted">
                  <th className="px-4 py-2.5 font-medium">Date</th>
                  <th className="px-4 py-2.5 font-medium">Type</th>
                  {company && <th className="hidden px-4 py-2.5 font-medium lg:table-cell">Project</th>}
                  <th className="px-4 py-2.5 font-medium">Party</th>
                  <th className="hidden px-4 py-2.5 font-medium md:table-cell">Reference</th>
                  <th className="px-4 py-2.5 text-right font-medium">Amount</th>
                  <th className="hidden w-12 px-2 py-2.5 sm:table-cell" aria-label="Attachments" />
                </tr>
              </thead>
              <tbody>
                {data.items.map((t) => (
                  <tr
                    key={t.id}
                    tabIndex={0}
                    onClick={() => setOpenId(t.id)}
                    onKeyDown={(e) => e.key === "Enter" && setOpenId(t.id)}
                    className={cn(
                      "cursor-pointer border-b border-line last:border-0 hover:bg-surface/70 focus:bg-surface/70 focus:outline-none",
                      t.approvalStatus === "rejected" && "opacity-60",
                    )}
                  >
                    <td className="whitespace-nowrap px-4 py-2.5 text-muted">{formatDate(t.date)}</td>
                    <td className="px-4 py-2.5">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <Badge tone={TYPE_TONE[t.type]}>{t.isMaterial && t.type === "purchase" ? "Material purchase" : TRANSACTION_TYPE_LABELS[t.type]}</Badge>
                        <ApprovalBadge status={t.approvalStatus} waitingOn={t.waitingOn} />
                      </div>
                    </td>
                    {company && (
                      <td className="hidden max-w-48 truncate px-4 py-2.5 lg:table-cell">{t.project?.name ?? <span className="text-muted">Company (office)</span>}</td>
                    )}
                    <td className="max-w-56 truncate px-4 py-2.5">{t.party?.name ?? <span className="text-muted">{t.notes ?? "—"}</span>}</td>
                    <td className="hidden px-4 py-2.5 text-muted md:table-cell">{t.reference ?? "—"}</td>
                    <td className={cn("num whitespace-nowrap px-4 py-2.5 text-right font-medium", amountTone(t.type))}>{formatINR(t.total, true)}</td>
                    <td className="hidden px-2 py-2.5 text-xs text-muted sm:table-cell">
                      {t.attachmentCount > 0 && (
                        <span className="inline-flex items-center gap-0.5" title={`${t.attachmentCount} attachment(s)`}>
                          <Paperclip className="h-3.5 w-3.5" /> {t.attachmentCount}
                        </span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            {data.truncated && <p className="border-t border-line px-4 py-2 text-xs text-muted">Showing the latest 1,000 entries. Narrow the filters to see older ones.</p>}
          </div>
        )}
      </Card>

      <TransactionDetailDrawer
        scope={scope}
        transactionId={openId}
        onClose={() => setOpenId(null)}
        onEdit={(t) => {
          setOpenId(null);
          setEditing(t);
        }}
      />
      {projectId && (
        <>
          <MaterialBillDrawer
            open={material === "material_purchase" || !!billFrom}
            onClose={() => {
              setMaterial(null);
              setBillFrom(null);
            }}
            projectId={projectId}
            partyId={billFrom?.partyId}
            items={billFrom?.items}
          />
          <MaterialReturnDrawer open={material === "material_return"} onClose={() => setMaterial(null)} projectId={projectId} />
          <UnbilledItemsDrawer
            open={material === "unbilled"}
            onClose={() => setMaterial(null)}
            projectId={projectId}
            onNext={(partyId, items) => {
              setMaterial(null);
              setBillFrom({ partyId, items });
            }}
          />
        </>
      )}
      <TransactionFormDrawer
        scope={scope}
        type={newType}
        transaction={editing ?? undefined}
        onClose={() => {
          setNewType(null);
          setEditing(null);
        }}
      />
    </div>
  );
}

function Labelled({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <label className="text-xs text-muted">
      <span className="mb-1 block">{label}</span>
      {children}
    </label>
  );
}

function Stat({ label, value, tone, hint }: { label: string; value: number; tone?: string; hint?: string }) {
  return (
    <Card className="p-4">
      <p className="text-xs font-medium text-muted">{label}</p>
      <p className={cn("num mt-1.5 text-lg font-semibold", tone)} title={formatINR(value, true)}>
        {formatINRShort(value)}
      </p>
      {hint && <p className="mt-0.5 text-xs text-muted">{hint}</p>}
    </Card>
  );
}
