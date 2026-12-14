"use client";

import { useMemo, useState } from "react";
import { Plus, Search, Users } from "lucide-react";
import { PARTY_TYPES, PARTY_TYPE_LABELS, STAFF_PAYMENT_TYPE_LABELS, TRANSACTION_TYPE_LABELS, type PartyType } from "@offsite/shared";
import { usePermission } from "@/lib/company";
import { formatDate, formatINR } from "@/lib/format";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/form";
import { Drawer } from "@/components/ui/overlay";
import { Badge, Card, EmptyState, ErrorState, RowMenu, Spinner } from "@/components/ui/misc";
import { RequirePermission } from "@/components/common/guard";
import { PartyFormDrawer } from "@/features/parties/party-form";
import type { Party } from "@/features/parties/api";
import { useCompanyLedger, useCompanyParties, type CompanyParty } from "@/features/finance/api";

const TYPE_TONE: Record<PartyType, "blue" | "amber" | "brand" | "neutral" | "green"> = {
  client: "blue",
  vendor: "amber",
  subcontractor: "brand",
  labour_contractor: "neutral",
  staff: "green",
  worker: "green",
};

export default function FinancePartiesPage() {
  return (
    <RequirePermission module="finance">
      <Parties />
    </RequirePermission>
  );
}

function Parties() {
  const canCreate = usePermission("finance", "create");
  const canEdit = usePermission("finance", "edit");
  const q = useCompanyParties();
  const [type, setType] = useState<PartyType | "">("");
  const [search, setSearch] = useState("");
  const [onlyOpen, setOnlyOpen] = useState(false);
  const [form, setForm] = useState<{ party?: Party } | null>(null);
  const [ledgerOf, setLedgerOf] = useState<CompanyParty | null>(null);

  const rows = useMemo(() => {
    const s = search.trim().toLowerCase();
    return (q.data ?? []).filter((p) => (!type || p.type === type) && (!s || p.name.toLowerCase().includes(s)) && (!onlyOpen || p.balance !== 0));
  }, [q.data, type, search, onlyOpen]);
  const totals = useMemo(() => {
    const all = q.data ?? [];
    return {
      receive: all.filter((p) => p.balance > 0).reduce((s, p) => s + p.balance, 0),
      pay: -all.filter((p) => p.balance < 0).reduce((s, p) => s + p.balance, 0),
    };
  }, [q.data]);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <div className="relative">
            <Search className="pointer-events-none absolute left-2.5 top-2.5 h-4 w-4 text-muted" aria-hidden />
            <Input className="w-56 pl-8" placeholder="Search parties" value={search} onChange={(e) => setSearch(e.target.value)} aria-label="Search parties" />
          </div>
          <div className="flex flex-wrap gap-1.5" role="group" aria-label="Filter by party type">
            <Chip active={!type} onClick={() => setType("")}>
              All
            </Chip>
            {PARTY_TYPES.map((t) => (
              <Chip key={t} active={type === t} onClick={() => setType(t)}>
                {PARTY_TYPE_LABELS[t]}
              </Chip>
            ))}
          </div>
          <label className="ml-1 flex items-center gap-1.5 text-sm text-muted">
            <input type="checkbox" className="h-4 w-4 accent-brand-600" checked={onlyOpen} onChange={(e) => setOnlyOpen(e.target.checked)} /> With a balance
          </label>
        </div>
        {canCreate && (
          <Button onClick={() => setForm({})}>
            <Plus className="h-4 w-4" /> New party
          </Button>
        )}
      </div>

      {q.data && (
        <p className="text-sm text-muted">
          To receive <span className="num font-medium text-emerald-700">{formatINR(totals.receive)}</span> · To pay{" "}
          <span className="num font-medium text-red-700">{formatINR(totals.pay)}</span> <span className="text-xs">(all projects and office, approved entries)</span>
        </p>
      )}

      <Card>
        {q.isLoading ? (
          <Spinner label="Loading parties" />
        ) : q.error ? (
          <ErrorState error={q.error} onRetry={() => q.refetch()} />
        ) : !rows.length ? (
          <EmptyState icon={<Users className="h-5 w-5" />} title={q.data?.length ? "No parties match" : "No parties yet"}>
            {q.data?.length ? "Try a different search or type." : "Clients, vendors, subcontractors and labour contractors appear here with their balances."}
          </EmptyState>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-line text-left text-xs text-muted">
                  <th className="px-4 py-2.5 font-medium">Party</th>
                  <th className="hidden px-4 py-2.5 font-medium md:table-cell">Phone</th>
                  <th className="hidden px-4 py-2.5 text-right font-medium sm:table-cell">Projects</th>
                  <th className="hidden px-4 py-2.5 text-right font-medium lg:table-cell">Billed</th>
                  <th className="hidden px-4 py-2.5 text-right font-medium lg:table-cell">Paid</th>
                  <th className="px-4 py-2.5 text-right font-medium">Balance</th>
                  <th className="w-12" />
                </tr>
              </thead>
              <tbody>
                {rows.map((p) => (
                  <tr key={p.id} className="cursor-pointer border-b border-line last:border-0 hover:bg-surface/70" onClick={() => setLedgerOf(p)}>
                    <td className="px-4 py-2.5">
                      <p className="font-medium">{p.name}</p>
                      <Badge tone={TYPE_TONE[p.type]} className="mt-0.5">
                        {PARTY_TYPE_LABELS[p.type]}
                      </Badge>
                    </td>
                    <td className="hidden px-4 py-2.5 text-muted md:table-cell">{p.phone ?? "—"}</td>
                    <td className="num hidden px-4 py-2.5 text-right text-muted sm:table-cell">{p.projectCount}</td>
                    <td className="num hidden px-4 py-2.5 text-right lg:table-cell">{formatINR(p.billed)}</td>
                    <td className="num hidden px-4 py-2.5 text-right lg:table-cell">{formatINR(p.paid)}</td>
                    <td className="px-4 py-2.5 text-right">
                      <Balance value={p.balance} type={p.type} />
                    </td>
                    <td className="px-2" onClick={(e) => e.stopPropagation()}>
                      <RowMenu
                        items={[
                          { label: "Ledger", onClick: () => setLedgerOf(p) },
                          { label: "Edit party", onClick: () => setForm({ party: p }), hidden: !canEdit },
                        ]}
                      />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      <PartyFormDrawer open={!!form} party={form?.party} onClose={() => setForm(null)} />
      <LedgerDrawer party={ledgerOf} onClose={() => setLedgerOf(null)} />
    </div>
  );
}

/** Positive: they owe you. Negative: you owe them; for a client that's an advance received. */
function Balance({ value, type }: { value: number; type: PartyType }) {
  if (value === 0) return <span className="text-xs text-muted">Settled</span>;
  if (value < 0 && type === "client") return <span className="num whitespace-nowrap font-medium text-amber-700">Advance received {formatINR(-value)}</span>;
  if (value > 0 && type !== "client") return <span className="num whitespace-nowrap font-medium text-amber-700">Advance paid {formatINR(value)}</span>;
  return value > 0 ? (
    <span className="num whitespace-nowrap font-medium text-emerald-700">To receive {formatINR(value)}</span>
  ) : (
    <span className="num whitespace-nowrap font-medium text-red-700">To pay {formatINR(-value)}</span>
  );
}

function LedgerDrawer({ party, onClose }: { party: CompanyParty | null; onClose: () => void }) {
  const q = useCompanyLedger(party?.id ?? null);
  const data = q.data;
  return (
    <Drawer open={!!party} onClose={onClose} title={party ? `${party.name} — ledger` : "Ledger"} description="All projects and office, approved entries" width="max-w-3xl">
      {q.isLoading ? (
        <Spinner label="Loading ledger" />
      ) : q.error || !data ? (
        <ErrorState error={q.error} onRetry={() => q.refetch()} />
      ) : (
        <div className="space-y-4">
          <div className="flex items-center justify-between rounded-lg bg-surface px-4 py-3 text-sm">
            <span className="text-muted">Balance</span>
            <Balance value={data.balance} type={data.party.type} />
          </div>
          {data.staff && (
            <div className="grid grid-cols-2 gap-3 text-sm">
              <div className="rounded-lg border border-line px-4 py-3">
                <p className="text-xs text-muted">Petty cash balance</p>
                <p className="num mt-1 text-lg font-semibold">{formatINR(data.staff.pettyCash, true)}</p>
              </div>
              <div className="rounded-lg border border-line px-4 py-3">
                <p className="text-xs text-muted">Salary balance</p>
                <p className="num mt-1 text-lg font-semibold">{formatINR(data.staff.salary, true)}</p>
              </div>
            </div>
          )}
          {!data.entries.length ? (
            <EmptyState title="No transactions yet" />
          ) : (
            <div className="overflow-x-auto rounded-lg border border-line">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b border-line text-left text-xs text-muted">
                    <th className="px-3 py-2 font-medium">Date</th>
                    <th className="px-3 py-2 font-medium">Entry</th>
                    <th className="hidden px-3 py-2 font-medium sm:table-cell">Project</th>
                    <th className="px-3 py-2 text-right font-medium">Dr</th>
                    <th className="px-3 py-2 text-right font-medium">Cr</th>
                    <th className="px-3 py-2 text-right font-medium">Balance</th>
                  </tr>
                </thead>
                <tbody>
                  {data.entries.map((e) => (
                    <tr key={e.id} className="border-b border-line last:border-0">
                      <td className="whitespace-nowrap px-3 py-2 text-muted">{formatDate(e.date)}</td>
                      <td className="px-3 py-2">
                        {TRANSACTION_TYPE_LABELS[e.type]}
                        {e.staffPaymentType && <span className="text-muted"> · {STAFF_PAYMENT_TYPE_LABELS[e.staffPaymentType]}</span>}
                        {e.reference && <span className="text-muted"> · {e.reference}</span>}
                      </td>
                      <td className="hidden max-w-40 truncate px-3 py-2 text-muted sm:table-cell">{e.project?.name ?? "Company (office)"}</td>
                      <td className="num px-3 py-2 text-right">{e.debit ? formatINR(e.debit, true) : ""}</td>
                      <td className="num px-3 py-2 text-right">{e.credit ? formatINR(e.credit, true) : ""}</td>
                      <td className={cn("num px-3 py-2 text-right", e.balance < 0 ? "text-red-700" : e.balance > 0 ? "text-emerald-700" : "")}>
                        {formatINR(Math.abs(e.balance), true)} {e.balance > 0 ? "Dr" : e.balance < 0 ? "Cr" : ""}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          <p className="text-xs text-muted">Dr: sales invoices and payments you made. Cr: purchase bills and payments you received.</p>
        </div>
      )}
    </Drawer>
  );
}

function Chip({ active, onClick, children }: { active: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <button
      type="button"
      aria-pressed={active}
      onClick={onClick}
      className={cn(
        "inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-[13px] transition-colors",
        active ? "border-brand-300 bg-brand-50 font-medium text-brand-700" : "border-line bg-white text-text hover:bg-surface",
      )}
    >
      {children}
    </button>
  );
}
