"use client";

import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useMemo, useState } from "react";
import { toast } from "sonner";
import { ArrowLeft, ArrowDownLeft, ArrowUpRight, Download, Link2, Pencil, Plus, Search, UserRound, Users } from "lucide-react";
import {
  BILL_PAYMENT_STATUS_LABELS,
  PARTY_STATUSES,
  PARTY_STATUS_LABELS,
  PARTY_TYPES,
  PARTY_TYPE_LABELS,
  partyTypeLabel,
  STAFF_PARTY_TYPES,
  STAFF_PAYMENT_TYPE_LABELS,
  type PartyStatus,
  type PartyType,
  type TransactionType,
} from "@offsite/shared";
import { api, downloadFile } from "@/lib/api";
import { useCompanyId, usePermission } from "@/lib/company";
import { formatDate, formatINR } from "@/lib/format";
import { useIsPhone } from "@/lib/use-is-phone";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { FilterBar } from "@/components/ui/filter-bar";
import { Input, Select } from "@/components/ui/form";
import { Avatar, Badge, Card, EmptyState, ErrorState, RowMenu, Spinner } from "@/components/ui/misc";
import { RequirePermission } from "@/components/common/guard";
import { PartyFormDrawer } from "@/features/parties/lazy";
import { useInvalidateParties, type Party } from "@/features/parties/api";
import { useCompanyLedger, useCompanyParties, type CompanyParty, type LedgerCategory, type LedgerEntry } from "@/features/finance/api";
import { PartyPaymentDrawer, TransactionDetailDrawer, TransactionFormDrawer } from "@/features/transactions/lazy";
import type { PaymentPrefill } from "@/features/transactions/transaction-form";
import { entryLabel, type TransactionDetail } from "@/features/transactions/api";

const COMPANY_SCOPE = { company: true } as const;

/** Avatar colour per party type, so the list reads at a glance. */
const TYPE_COLOR: Record<PartyType, string> = {
  client: "#0369a1",
  vendor: "#b45309",
  subcontractor: "#475569",
  labour_contractor: "#15803d",
  staff: "#7c3aed",
  worker: "#0f766e",
};
const TYPE_TONE: Record<PartyType, "blue" | "amber" | "brand" | "neutral" | "green"> = {
  client: "blue",
  vendor: "amber",
  subcontractor: "neutral",
  labour_contractor: "green",
  staff: "brand",
  worker: "green",
};
const STATUS_TONE: Record<PartyStatus, "green" | "red" | "amber" | "neutral"> = {
  advance_paid: "green",
  to_pay: "red",
  to_receive: "amber",
  advance_received: "green",
  settled: "neutral",
};
/** The four summary cards, as in the walkthrough: advances on the green side, dues on the red side. */
const CARDS: { status: Exclude<PartyStatus, "settled">; icon: typeof ArrowUpRight; className: string; tone: string }[] = [
  { status: "advance_paid", icon: ArrowUpRight, className: "bg-emerald-50/70 ring-emerald-200/70", tone: "text-emerald-800" },
  { status: "to_pay", icon: ArrowUpRight, className: "bg-red-50/70 ring-red-200/70", tone: "text-red-700" },
  { status: "to_receive", icon: ArrowDownLeft, className: "bg-red-50/70 ring-red-200/70", tone: "text-red-700" },
  { status: "advance_received", icon: ArrowDownLeft, className: "bg-emerald-50/70 ring-emerald-200/70", tone: "text-emerald-800" },
];

export default function FinancePartiesPage() {
  return (
    <RequirePermission module="companyFinance">
      <Parties />
    </RequirePermission>
  );
}

function Parties() {
  const companyId = useCompanyId();
  const canCreate = usePermission("companyFinance", "create");
  const canEdit = usePermission("companyFinance", "edit");
  const phone = useIsPhone();
  const q = useCompanyParties();
  /** A party type, or "role:<id>" for staff with that role. */
  const [type, setType] = useState("");
  const [status, setStatus] = useState<PartyStatus | "">("");
  const [search, setSearch] = useState("");
  const [form, setForm] = useState<{ party?: Party } | null>(null);
  // The open party is in the address (?party_id=…), so its ledger can be linked to and Back returns to the list.
  const router = useRouter();
  const pathname = usePathname();
  const selectedId = useSearchParams().get("party_id");
  const setSelectedId = (id: string | null) => router.push(id ? `${pathname}?party_id=${id}` : pathname, { scroll: false });
  const [activity, setActivity] = useState<"active" | "inactive" | "all">("active");
  const invalidate = useInvalidateParties();
  const [exporting, setExporting] = useState(false);

  const all = useMemo(() => q.data ?? [], [q.data]);
  const roles = useMemo(() => [...new Map(all.flatMap((p) => (p.role ? [[p.role.id, p.role] as const] : []))).values()].sort((a, b) => a.name.localeCompare(b.name)), [all]);
  const rows = useMemo(() => {
    const s = search.trim().toLowerCase();
    const digits = s.replace(/\D/g, "");
    const matches = (p: CompanyParty) => !s || p.name.toLowerCase().includes(s) || (digits.length >= 3 && (p.phone ?? "").replace(/\D/g, "").includes(digits));
    return all.filter((p) => (activity === "all" || p.active === (activity === "active")) && (!type || p.type === type || `role:${p.role?.id}` === type) && (!status || p.status === status) && matches(p));
  }, [all, activity, type, status, search]);
  const totals = useMemo(() => {
    const t: Record<PartyStatus, number> = { advance_paid: 0, to_pay: 0, to_receive: 0, advance_received: 0, settled: 0 };
    for (const p of all) t[p.status] += Math.abs(p.balance);
    return t;
  }, [all]);
  const selected = all.find((p) => p.id === selectedId) ?? null;

  async function exportXlsx() {
    setExporting(true);
    try {
      await downloadFile(`/companies/${companyId}/finance/parties/export`, "parties.xlsx");
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setExporting(false);
    }
  }

  async function setActive(p: CompanyParty, active: boolean) {
    try {
      await api(`/companies/${companyId}/parties/${p.id}/active`, { method: "PATCH", body: { active } });
      await invalidate();
      toast.success(active ? `${p.name} is active again` : `${p.name} marked inactive`);
    } catch (e) {
      toast.error((e as Error).message);
    }
  }

  const toPartyForm = (p: CompanyParty): Party => ({ ...p, openingBalance: p.openingBalance, memberId: p.member?.id ?? null });

  const narrow = !!selected;
  const clear = () => {
    setType("");
    setStatus("");
    setSearch("");
  };
  const searchBox = (
    <div className={cn("relative", narrow && "col-span-2")}>
      <Search className="pointer-events-none absolute left-2.5 top-2.5 h-4 w-4 text-muted" aria-hidden />
      <Input className={cn("pl-8", narrow || phone ? "w-full" : "w-60")} placeholder="Search parties" value={search} onChange={(e) => setSearch(e.target.value)} aria-label="Search parties" />
    </div>
  );
  const fields = (
    <>
      <Select className={narrow ? "w-full" : "w-40"} value={status} onChange={(e) => setStatus(e.target.value as PartyStatus | "")} aria-label="Payment type">
        <option value="">Payment type</option>
        {PARTY_STATUSES.map((s) => (
          <option key={s} value={s}>
            {PARTY_STATUS_LABELS[s]}
          </option>
        ))}
      </Select>
      <Select className={narrow ? "w-full" : "w-44"} value={type} onChange={(e) => setType(e.target.value)} aria-label="Party type">
        <option value="">Party type</option>
        {PARTY_TYPES.map((t) => (
          <option key={t} value={t}>
            {PARTY_TYPE_LABELS[t]}
          </option>
        ))}
        {roles.length > 0 && (
          <optgroup label="Team roles">
            {roles.map((r) => (
              <option key={r.id} value={`role:${r.id}`}>
                {r.name}
              </option>
            ))}
          </optgroup>
        )}
      </Select>
      {!narrow && (
        <Select className="w-32" value={activity} onChange={(e) => setActivity(e.target.value as typeof activity)} aria-label="Active or inactive">
          <option value="active">Active</option>
          <option value="inactive">Inactive</option>
          <option value="all">All</option>
        </Select>
      )}
      {!phone && (type || status || search) && (
        <Button variant="ghost" className={cn(narrow && "col-span-2")} onClick={clear}>
          Clear
        </Button>
      )}
    </>
  );
  const filters = narrow ? (
    <div className="grid grid-cols-2 gap-2">
      {searchBox}
      {fields}
    </div>
  ) : (
    <FilterBar
      search={searchBox}
      count={[type, status, activity !== "active"].filter(Boolean).length}
      onClear={() => {
        clear();
        setActivity("active");
      }}
      phoneClear
    >
      {fields}
    </FilterBar>
  );

  return (
    <div className="space-y-4">
      {!selected && (
        <div className="grid gap-3 phone:grid-cols-2 phone:gap-2 md:grid-cols-2 xl:grid-cols-4">
          {CARDS.map((c) => {
            const active = status === c.status;
            const Icon = c.icon;
            return (
              <button
                key={c.status}
                type="button"
                aria-pressed={active}
                onClick={() => setStatus(active ? "" : c.status)}
                className={cn(
                  "rounded-xl px-4 py-3.5 phone:px-3 phone:py-2.5 text-left ring-1 ring-inset transition-shadow hover:shadow-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500",
                  c.className,
                  active && "ring-2 ring-brand-500",
                )}
              >
                <span className={cn("flex items-center gap-1.5 text-[13px] font-medium", c.tone)}>
                  <Icon className="h-4 w-4" aria-hidden /> {PARTY_STATUS_LABELS[c.status]}
                </span>
                <span className="num mt-1 block text-xl font-semibold tracking-[-0.01em] phone:text-base">{q.data ? formatINR(totals[c.status], true) : "—"}</span>
              </button>
            );
          })}
        </div>
      )}

      {!selected && (
        <div className="flex flex-wrap items-center justify-between gap-3">
          {filters}
          <div className="flex gap-2 phone:w-full phone:*:grow">
            <Button variant="secondary" onClick={exportXlsx} loading={exporting}>
              <Download className="h-4 w-4" /> Export
            </Button>
            {canCreate && (
              <Button onClick={() => setForm({})}>
                <Plus className="h-4 w-4" /> New party
              </Button>
            )}
          </div>
        </div>
      )}

      {q.isLoading ? (
        <Card>
          <Spinner label="Loading parties" />
        </Card>
      ) : q.error ? (
        <Card>
          <ErrorState error={q.error} onRetry={() => q.refetch()} />
        </Card>
      ) : selected ? (
        <div className="grid gap-4 lg:grid-cols-[minmax(260px,340px)_1fr]">
          <div className="hidden space-y-3 lg:block">
            {filters}
            <Card className="max-h-[calc(100vh-220px)] overflow-y-auto">
              <ul>
                {rows.map((p) => (
                  <li key={p.id}>
                    <button
                      type="button"
                      onClick={() => setSelectedId(p.id)}
                      aria-current={p.id === selected.id ? "true" : undefined}
                      className={cn(
                        "flex w-full items-center gap-3 border-b border-line px-3 py-2.5 text-left last:border-0 hover:bg-surface/70",
                        p.id === selected.id && "bg-brand-50/70",
                      )}
                    >
                      <Avatar name={p.name} color={TYPE_COLOR[p.type]} size="sm" />
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-sm font-medium">{p.name}</span>
                        <span className="block text-xs text-muted">{partyTypeLabel(p)}</span>
                      </span>
                      <span className={cn("num whitespace-nowrap text-xs font-medium", balanceTone(p.status))}>{p.status === "settled" ? "—" : formatINR(Math.abs(p.balance))}</span>
                    </button>
                  </li>
                ))}
                {!rows.length && <li className="px-3 py-6 text-center text-sm text-muted">No parties match</li>}
              </ul>
            </Card>
          </div>
          <LedgerPanel
            key={selected.id}
            party={selected}
            onBack={() => setSelectedId(null)}
            onEdit={canEdit ? () => setForm({ party: toPartyForm(selected) }) : undefined}
          />
        </div>
      ) : (
        <Card>
          {!rows.length ? (
            <EmptyState icon={<Users className="h-5 w-5" />} title={all.length ? "No parties match" : "No parties yet"}>
              {all.length ? "Try a different search, status or type." : "Clients, suppliers, contractors, staff and workers appear here with their balances."}
            </EmptyState>
          ) : (
            <div className="overflow-x-auto">
              <table className="card-table w-full text-sm">
                <thead>
                  <tr className="border-b border-line text-left text-xs text-muted">
                    <th className="px-4 py-2.5 font-medium">Party details</th>
                    <th className="px-4 py-2.5 font-medium">Type</th>
                    <th className="px-4 py-2.5 text-right font-medium">Balance (₹)</th>
                    <th className="px-4 py-2.5 font-medium">Status</th>
                    <th className="w-12" />
                  </tr>
                </thead>
                <tbody>
                  {rows.map((p) => (
                    <tr
                      key={p.id}
                      tabIndex={0}
                      className="cursor-pointer border-b border-line last:border-0 hover:bg-surface/70 focus:bg-surface/70 focus:outline-none"
                      onClick={() => setSelectedId(p.id)}
                      onKeyDown={(e) => e.key === "Enter" && setSelectedId(p.id)}
                    >
                      <td data-cell="title" className="px-4 py-2.5">
                        <div className="flex items-center gap-3">
                          <Avatar name={p.name} color={TYPE_COLOR[p.type]} />
                          <div className="min-w-0">
                            <p className="truncate font-medium phone:whitespace-normal">
                              {p.name}
                              {!p.active && <span className="ml-1.5 text-xs font-normal text-muted">(inactive)</span>}
                            </p>
                            <p className="flex items-center gap-1 truncate text-xs text-muted">
                              {p.phone ?? (p.gstin ? `GSTIN ${p.gstin}` : "")}
                              {p.member && (
                                <span className="inline-flex items-center gap-0.5 text-brand-700" title={`Linked to ${p.member.name}'s login`}>
                                  {p.phone ? " · " : ""}
                                  <Link2 className="h-3 w-3" aria-hidden /> {p.member.name}
                                </span>
                              )}
                            </p>
                          </div>
                        </div>
                      </td>
                      <td data-cell="meta" className="px-4 py-2.5 phone:ml-12">
                        <Badge tone={TYPE_TONE[p.type]}>{partyTypeLabel(p)}</Badge>
                      </td>
                      <td data-cell="amount" className="num whitespace-nowrap px-4 py-2.5 text-right font-medium">{formatINR(Math.abs(p.balance), true)}</td>
                      <td data-cell="status" className="px-4 py-2.5">
                        <Badge tone={STATUS_TONE[p.status]}>{PARTY_STATUS_LABELS[p.status]}</Badge>
                      </td>
                      <td data-cell="menu" className="px-2" onClick={(e) => e.stopPropagation()}>
                        <RowMenu
                          items={[
                            { label: "Open ledger", onClick: () => setSelectedId(p.id) },
                            { label: "Edit party", onClick: () => setForm({ party: toPartyForm(p) }), hidden: !canEdit },
                            { label: p.active ? "Mark inactive" : "Mark active", onClick: () => setActive(p, !p.active), hidden: !canEdit },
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
      )}

      {(!q.isLoading || form) && <PartyFormDrawer open={!!form} party={form?.party} onClose={() => setForm(null)} onSaved={(p) => !form?.party && setSelectedId(p.id)} />}
    </div>
  );
}

function balanceTone(status: PartyStatus) {
  return status === "to_pay" || status === "to_receive" ? "text-red-700" : status === "settled" ? "text-muted" : "text-emerald-700";
}

interface LedgerAction {
  label: string;
  type: TransactionType;
  tone: "in" | "out" | "neutral";
  pettyCash?: boolean;
}

/** Which entries a party's ledger offers to add: payments both ways for everyone, then what fits the party type. */
function actionsFor(type: PartyType): LedgerAction[] {
  const extra: LedgerAction[] =
    type === "client"
      ? [{ label: "Sales invoice", type: "sales_invoice", tone: "neutral" }]
      : STAFF_PARTY_TYPES.includes(type)
        ? [{ label: "Site expense", type: "expense", tone: "neutral", pettyCash: true }]
        : [
            { label: "Other expense", type: "purchase", tone: "neutral" },
            { label: "Site expense", type: "expense", tone: "neutral" },
          ];
  return [{ label: "Payment in", type: "payment_in", tone: "in" }, { label: "Payment out", type: "payment_out", tone: "out" }, ...extra];
}

function LedgerPanel({ party, onBack, onEdit }: { party: CompanyParty; onBack: () => void; onEdit?: () => void }) {
  const companyId = useCompanyId();
  const canCreate = usePermission("companyFinance", "create");
  const q = useCompanyLedger(party.id);
  const data = q.data;
  // Opens on the first tab with entries, like a passbook; the person icon shows everything together.
  const [picked, setTab] = useState<LedgerCategory | "all" | null>(null);
  const tab = picked ?? data?.tabs[0]?.key ?? "all";
  const [openId, setOpenId] = useState<string | null>(null);
  const [editing, setEditing] = useState<TransactionDetail | null>(null);
  const [adding, setAdding] = useState<{ type: TransactionType; prefill: PaymentPrefill } | null>(null);
  const [exporting, setExporting] = useState(false);
  const staff = STAFF_PARTY_TYPES.includes(party.type);

  // A tab that disappeared (its last entry deleted) falls back to all.
  const activeTab = tab !== "all" && data && !data.tabs.some((t) => t.key === tab) ? "all" : tab;
  const entries = useMemo(() => (data?.entries ?? []).filter((e) => activeTab === "all" || e.category === activeTab), [data, activeTab]);

  async function exportLedger() {
    setExporting(true);
    try {
      await downloadFile(`/companies/${companyId}/finance/parties/${party.id}/ledger/export`, `${party.name}-ledger.xlsx`);
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setExporting(false);
    }
  }

  return (
    <Card className="flex min-h-[520px] flex-col overflow-hidden">
      <div className="flex flex-wrap items-start gap-3 border-b border-line px-4 py-4 phone:gap-x-2 phone:gap-y-2 phone:py-3 md:px-5">
        <button type="button" onClick={onBack} className="mt-2 rounded-md p-1 text-muted hover:bg-surface hover:text-text phone:-ml-2.5 phone:mt-0 phone:p-3" aria-label="Back to all parties">
          <ArrowLeft className="h-4 w-4" />
        </button>
        <Avatar name={party.name} color={TYPE_COLOR[party.type]} size="lg" />
        <div className="min-w-0 flex-1">
          <h2 className="truncate text-lg font-semibold tracking-[-0.01em]">{party.name}</h2>
          <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-muted">
            <Badge tone={TYPE_TONE[party.type]}>{partyTypeLabel(party)}</Badge>
            {party.phone && <span>{party.phone}</span>}
            {staff &&
              (party.member ? (
                <span className="inline-flex items-center gap-1 text-brand-700">
                  <Link2 className="h-3 w-3" aria-hidden /> Linked to {party.member.name}&rsquo;s login
                </span>
              ) : (
                <span title="Edit the party and pick its role and team member, or give it the same mobile number as their login">Not linked to a login</span>
              ))}
          </div>
        </div>
        <div className="text-right phone:order-last phone:flex phone:w-full phone:items-baseline phone:justify-between">
          <p className="num text-xl font-semibold tracking-[-0.01em]">{formatINR(Math.abs(data?.balance ?? party.balance), true)}</p>
          <p className={cn("text-xs font-medium", balanceTone(data?.status ?? party.status))}>{PARTY_STATUS_LABELS[data?.status ?? party.status]}</p>
        </div>
        <div className="flex gap-1">
          {onEdit && (
            <Button variant="ghost" size="icon" onClick={onEdit} aria-label="Edit party" title="Edit party">
              <Pencil className="h-4 w-4" />
            </Button>
          )}
          <Button variant="ghost" size="icon" onClick={exportLedger} loading={exporting} aria-label="Download ledger" title="Download ledger (Excel)">
            <Download className="h-4 w-4" />
          </Button>
        </div>
      </div>

      {q.isLoading ? (
        <Spinner label="Loading ledger" />
      ) : q.error || !data ? (
        <ErrorState error={q.error} onRetry={() => q.refetch()} />
      ) : (
        <>
          <dl className="grid gap-x-6 gap-y-2 border-b border-line bg-surface/50 px-5 py-2.5 text-sm sm:grid-cols-3">
            <div className="flex gap-1.5">
              <dt className="text-muted">Opening:</dt>
              <dd className="num">{formatINR(data.party.openingBalance, true)}</dd>
            </div>
            {data.staff && (
              <>
                <div className="flex gap-1.5">
                  <dt className="text-muted">Petty cash balance:</dt>
                  <dd className={cn("num font-medium", data.staff.pettyCash < 0 && "text-red-700")}>{formatINR(data.staff.pettyCash, true)}</dd>
                </div>
                <div className="flex gap-1.5">
                  <dt className="text-muted">Salary balance:</dt>
                  <dd className="num font-medium">{formatINR(data.staff.salary, true)}</dd>
                </div>
              </>
            )}
          </dl>

          {data.tabs.length > 0 && (
            <div className="flex gap-1 overflow-x-auto border-b border-line px-3" role="tablist" aria-label="Ledger sections">
              <button
                type="button"
                role="tab"
                aria-selected={activeTab === "all"}
                aria-label="All entries"
                title={`All ${data.entries.length} entries`}
                onClick={() => setTab("all")}
                className={cn("-mb-px border-b-2 px-3 transition-colors", activeTab === "all" ? "border-brand-600 text-brand-700" : "border-transparent text-muted hover:text-text")}
              >
                <UserRound className="h-5 w-5" aria-hidden />
              </button>
              {data.tabs.map((t) => (
                <LedgerTab key={t.key} active={activeTab === t.key} onClick={() => setTab(t.key)} label={t.label} sub={formatINR(t.total, true)} />
              ))}
            </div>
          )}

          <div className="flex-1 overflow-y-auto">
            {!entries.length ? (
              <EmptyState title="No transactions yet">{canCreate ? "Add one with the buttons below." : undefined}</EmptyState>
            ) : (
              <ul>
                {entries.map((e) => (
                  <LedgerRow key={e.id} entry={e} onOpen={() => setOpenId(e.id)} />
                ))}
              </ul>
            )}
          </div>
          <p className="border-t border-line px-5 py-2 text-xs text-muted">Newest first, every project and the office. Pending entries don&rsquo;t count in the balance until approved.</p>
        </>
      )}

      {canCreate && (
        <div className="flex flex-wrap gap-2 border-t border-line bg-surface/40 px-4 py-3 phone:*:grow sm:px-5">
          {actionsFor(party.type).map((a) => (
            <Button
              key={a.label}
              variant={a.tone === "neutral" ? "secondary" : "primary"}
              className={cn(a.tone === "in" && "bg-emerald-600 hover:bg-emerald-700", a.tone === "out" && "bg-red-600 hover:bg-red-700")}
              onClick={() => setAdding({ type: a.type, prefill: a.pettyCash ? { chargedToPartyId: party.id } : { partyId: party.id } })}
            >
              {a.tone === "out" ? "−" : "+"} {a.label}
            </Button>
          ))}
        </div>
      )}

      <TransactionDetailDrawer
        scope={COMPANY_SCOPE}
        transactionId={openId}
        onClose={() => setOpenId(null)}
        onEdit={(t) => {
          setOpenId(null);
          setEditing(t);
        }}
        onOpen={setOpenId}
        onPayOut={(bill) => {
          setOpenId(null);
          setAdding({
            type: bill.type === "sales_invoice" ? "payment_in" : "payment_out",
            prefill: {
              partyId: bill.party!.id,
              projectId: bill.project?.id ?? null,
              amount: bill.billPayment?.balanceDue ?? bill.total,
              billIds: [bill.id],
              notes: `${bill.type === "sales_invoice" ? "Received against invoice" : `Payment for ${entryLabel(bill).toLowerCase()}`}${bill.reference ? ` ${bill.reference}` : ""}`,
            },
          });
        }}
      />
      {editing?.type === "party_payment" ? (
        <PartyPaymentDrawer scope={COMPANY_SCOPE} transaction={editing} onClose={() => setEditing(null)} />
      ) : (
        <TransactionFormDrawer scope={COMPANY_SCOPE} type={null} transaction={editing ?? undefined} onClose={() => setEditing(null)} />
      )}
      {adding && <TransactionFormDrawer scope={COMPANY_SCOPE} type={adding.type} prefill={adding.prefill} onClose={() => setAdding(null)} />}
    </Card>
  );
}

function LedgerTab({ active, onClick, label, sub }: { active: boolean; onClick: () => void; label: string; sub: string }) {
  return (
    <button
      type="button"
      role="tab"
      aria-selected={active}
      onClick={onClick}
      className={cn(
        "-mb-px whitespace-nowrap border-b-2 px-3 pb-2 pt-2.5 text-left transition-colors",
        active ? "border-brand-600 text-brand-700" : "border-transparent text-muted hover:text-text",
      )}
    >
      <span className="block text-xs font-medium">{label}</span>
      <span className={cn("num block text-sm", active ? "font-semibold" : "text-text")}>{sub}</span>
    </button>
  );
}

function LedgerRow({ entry: e, onOpen }: { entry: LedgerEntry; onOpen: () => void }) {
  const d = new Date(`${e.date}T00:00:00`);
  const status =
    e.approvalStatus === "pending"
      ? { text: "Pending approval", className: "text-amber-700" }
      : e.billStatus
        ? { text: BILL_PAYMENT_STATUS_LABELS[e.billStatus], className: e.billStatus === "paid" ? "text-emerald-700" : e.billStatus === "partly_paid" ? "text-amber-700" : "text-red-700" }
        : e.staffPaymentType
          ? { text: STAFF_PAYMENT_TYPE_LABELS[e.staffPaymentType], className: "text-muted" }
          : null;
  return (
    <li>
      <button type="button" onClick={onOpen} className="flex w-full items-start gap-4 border-b border-line px-5 py-3 phone:gap-3 phone:px-4 text-left last:border-0 hover:bg-surface/70" title={`Open · ${formatDate(e.date)}`}>
        <span className="w-12 shrink-0 border-r border-line pr-3 text-center leading-tight">
          <span className="block text-base font-semibold">{d.getDate()}</span>
          <span className="block text-xs text-muted">{d.toLocaleString("en-IN", { month: "short" })}</span>
          <span className="block text-[11px] text-muted">{d.getFullYear()}</span>
        </span>
        <span className="min-w-0 flex-1">
          <span className="block truncate text-xs text-muted">{e.project?.name ?? "Company (office)"}</span>
          <span className="block truncate font-medium">{e.title}</span>
          {(e.number || e.notes || e.reference) && <span className="block truncate text-xs text-muted">{[e.number, e.reference, e.notes].filter(Boolean).join(" · ")}</span>}
        </span>
        <span className="shrink-0 text-right">
          <span className={cn("num block font-medium", e.approvalStatus === "pending" && "text-muted")}>{formatINR(e.total, true)}</span>
          {status && <span className={cn("block text-xs", status.className)}>{status.text}</span>}
        </span>
      </button>
    </li>
  );
}

