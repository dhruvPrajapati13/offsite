"use client";

import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useMemo, useState } from "react";
import { toast } from "sonner";
import { ArrowLeft, Download, Link2, Pencil, Plus, UserRound, Users } from "lucide-react";
import {
  BILL_PAYMENT_STATUS_LABELS,
  PARTY_STATUS_LABELS,
  partyTypeLabel,
  STAFF_PARTY_TYPES,
  STAFF_PAYMENT_TYPE_LABELS,
  type PartyStatus,
  type PartyType,
  type TransactionType,
} from "@offsite/shared";
import { api, downloadFile } from "@/lib/api";
import { useCompanyId, usePermission, useProjectFinanceOnly } from "@/lib/company";
import { formatDate, formatINR } from "@/lib/format";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Avatar, Card, EmptyState, ErrorState, Spinner } from "@/components/ui/misc";
import { RequirePermission } from "@/components/common/guard";
import { ProjectPickerDialog } from "@/features/finance/project-picker";
import { PartyFormDrawer } from "@/features/parties/lazy";
import { useInvalidateParties, type Party } from "@/features/parties/api";
import { PartyFilterBar, PartyTable, PartyTotals, PartyTypeBadge, TYPE_COLOR, usePartyFilter } from "@/features/parties/party-list";
import { useCompanyLedger, useCompanyParties, type CompanyParty, type LedgerCategory, type LedgerEntry } from "@/features/finance/api";
import { PartyPaymentDrawer, TransactionDetailDrawer, TransactionFormDrawer } from "@/features/transactions/lazy";
import type { PaymentPrefill } from "@/features/transactions/transaction-form";
import { entryLabel, type TransactionDetail } from "@/features/transactions/api";

const COMPANY_SCOPE = { company: true } as const;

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
  const q = useCompanyParties();
  const scoped = useProjectFinanceOnly();
  const [picking, setPicking] = useState(false);
  const [form, setForm] = useState<{ party?: Party; projectId?: string } | null>(null);
  // The open party is in the address (?party_id=…), so its ledger can be linked to and Back returns to the list.
  const router = useRouter();
  const pathname = usePathname();
  const selectedId = useSearchParams().get("party_id");
  const setSelectedId = (id: string | null) => router.push(id ? `${pathname}?party_id=${id}` : pathname, { scroll: false });
  const invalidate = useInvalidateParties();
  const [exporting, setExporting] = useState(false);

  const all = useMemo(() => q.data ?? [], [q.data]);
  const { rows, filter, set } = usePartyFilter(all);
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

  return (
    <div className="space-y-4">
      {!selected && (
        <div className="flex flex-wrap items-center gap-3">
          <PartyFilterBar parties={all} filter={filter} set={set} money />
          <div className="ml-auto flex gap-2 phone:w-full phone:*:grow">
            <Button variant="secondary" onClick={exportXlsx} loading={exporting}>
              <Download className="h-4 w-4" /> Export
            </Button>
            {canCreate && (
              <Button onClick={() => scoped ? setPicking(true) : setForm({})}>
                <Plus className="h-4 w-4" /> New party
              </Button>
            )}
          </div>
          {q.data && <PartyTotals parties={all} picked={filter.status} onPick={(status) => set({ status })} />}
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
            <PartyFilterBar parties={all} filter={filter} set={set} money narrow />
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
      ) : !rows.length ? (
        <Card>
          <EmptyState icon={<Users className="h-5 w-5" />} title={all.length ? "No parties match" : "No parties yet"}>
            {all.length ? "Try a different search, status or type." : "Clients, suppliers, contractors, staff and workers appear here with their balances."}
          </EmptyState>
        </Card>
      ) : (
        <PartyTable
          rows={rows}
          money
          onOpen={(p) => setSelectedId(p.id)}
          actions={(p) => [
            { label: "Open ledger", onClick: () => setSelectedId(p.id) },
            { label: "Edit party", onClick: () => setForm({ party: toPartyForm(p) }), hidden: !canEdit },
            { label: p.active ? "Mark inactive" : "Mark active", onClick: () => setActive(p, !p.active), hidden: !canEdit },
          ]}
        />
      )}

      {picking && (
        <ProjectPickerDialog projectOnly forParty onClose={() => setPicking(false)} onPick={(projectId) => {
          setPicking(false);
          if (projectId) setForm({ projectId });
        }} />
      )}
      {(!q.isLoading || form) && (
        <PartyFormDrawer open={!!form} party={form?.party} onClose={() => setForm(null)} onSaved={async (p) => {
          if (form?.party) return;
          if (form?.projectId) {
            try {
              await api(`/companies/${companyId}/projects/${form.projectId}/parties`, { method: "POST", body: { partyId: p.id } });
              await invalidate();
            } catch (e) {
              toast.error((e as Error).message);
              return;
            }
          }
          setSelectedId(p.id);
        }} />
      )}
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
  const scoped = useProjectFinanceOnly();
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
            <PartyTypeBadge party={party} />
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
          <p className="border-t border-line px-5 py-2 text-xs text-muted">Newest first, {scoped ? "assigned projects only" : "every project and the office"}. Pending entries don&rsquo;t count in the balance until approved.</p>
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
        linkParty={false}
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

