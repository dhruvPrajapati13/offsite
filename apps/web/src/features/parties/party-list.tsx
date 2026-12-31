"use client";

import { useMemo, useState } from "react";
import { Search } from "lucide-react";
import { PARTY_STATUSES, PARTY_STATUS_LABELS, PARTY_TYPES, PARTY_TYPE_LABELS, partyStatus, partyTypeLabel, type PartyStatus, type PartyType } from "@offsite/shared";
import { formatMoney } from "@/lib/format";
import { cn } from "@/lib/utils";
import { FilterBar, FilterField } from "@/components/ui/filter-bar";
import { Input, Select } from "@/components/ui/form";
import { Avatar, Badge, Card, RowMenu } from "@/components/ui/misc";
import type { Party } from "./api";

/** What the project's Party tab and Finance > Party share, so both read and filter the same. */
type ListedParty = Pick<Party, "id" | "name" | "type" | "role" | "phone" | "active"> & {
  /** null for people who can't see money. */
  balance: number | null;
};

/** Avatar colour per party type, so the list reads at a glance. */
export const TYPE_COLOR: Record<PartyType, string> = {
  client: "#0369a1",
  vendor: "#b45309",
  subcontractor: "#475569",
  labour_contractor: "#15803d",
  staff: "#7c3aed",
  worker: "#0f766e",
  other: "#64748b",
};
const TYPE_TONE: Record<PartyType, "blue" | "amber" | "brand" | "neutral" | "green"> = {
  client: "blue",
  vendor: "amber",
  subcontractor: "neutral",
  labour_contractor: "green",
  staff: "brand",
  worker: "green",
  other: "neutral",
};
const STATUS_TONE: Record<PartyStatus, "green" | "red" | "amber" | "neutral"> = {
  advance_paid: "green",
  to_pay: "red",
  to_receive: "amber",
  advance_received: "green",
  settled: "neutral",
};
const CARD_CLASS: Record<Exclude<PartyStatus, "settled">, string> = {
  advance_paid: "bg-emerald-50/70 ring-emerald-200/70 text-emerald-800",
  to_pay: "bg-red-50/70 ring-red-200/70 text-red-700",
  to_receive: "bg-red-50/70 ring-red-200/70 text-red-700",
  advance_received: "bg-emerald-50/70 ring-emerald-200/70 text-emerald-800",
};

const statusOf = (p: ListedParty) => partyStatus(p.balance ?? 0, p.type);
/** Without its sign, which the status says in words. */
const amount = (value: number) => formatMoney(Math.abs(value));

export function PartyTypeBadge({ party }: { party: Pick<Party, "type" | "role"> }) {
  return <Badge tone={TYPE_TONE[party.type]}>{partyTypeLabel(party)}</Badge>;
}

export function PartyBalance({ party }: { party: ListedParty }) {
  const status = statusOf(party);
  return (
    <span className="inline-flex items-center gap-2">
      <span className="num font-semibold">{amount(party.balance ?? 0)}</span>
      <Badge tone={STATUS_TONE[status]}>{PARTY_STATUS_LABELS[status]}</Badge>
    </span>
  );
}

const NO_FILTER = {
  search: "",
  /** A party type, or "role:<id>" for staff with that role. */
  type: "",
  status: "" as PartyStatus | "",
  activity: "active" as "active" | "inactive" | "all",
};
type PartyFilter = typeof NO_FILTER;

export function usePartyFilter<T extends ListedParty>(parties: T[]) {
  const [filter, setFilter] = useState(NO_FILTER);
  const rows = useMemo(() => {
    const words = filter.search.trim().toLowerCase();
    const digits = words.replace(/\D/g, "");
    return parties.filter(
      (p) =>
        (filter.activity === "all" || (p.active !== false) === (filter.activity === "active")) &&
        (!filter.type || p.type === filter.type || `role:${p.role?.id}` === filter.type) &&
        (!filter.status || statusOf(p) === filter.status) &&
        (!words || p.name.toLowerCase().includes(words) || (digits.length >= 3 && (p.phone ?? "").replace(/\D/g, "").includes(digits))),
    );
  }, [parties, filter]);
  return { rows, filter, set: (patch: Partial<PartyFilter>) => setFilter((f) => ({ ...f, ...patch })) };
}

export function PartyFilterBar({
  parties,
  filter,
  set,
  money,
  narrow,
}: {
  parties: ListedParty[];
  filter: PartyFilter;
  set: (patch: Partial<PartyFilter>) => void;
  /** They can see balances. */
  money: boolean;
  /** In the side column beside a ledger. */
  narrow?: boolean;
}) {
  const counted = parties.filter((p) => filter.activity === "all" || (p.active !== false) === (filter.activity === "active"));
  const roles = [...new Map(parties.flatMap((p) => (p.role ? [[p.role.id, p.role] as const] : []))).values()].sort((a, b) => a.name.localeCompare(b.name));
  return (
    <FilterBar
      search={
        <div className={cn("relative", narrow ? "min-w-0 grow" : "w-60")}>
          <Search className="pointer-events-none absolute left-2.5 top-2.5 h-4 w-4 text-muted" aria-hidden />
          <Input className="pl-8" placeholder="Search parties" value={filter.search} onChange={(e) => set({ search: e.target.value })} aria-label="Search parties" />
        </div>
      }
      count={[filter.type, filter.status, filter.activity !== "active"].filter(Boolean).length}
      onClear={() => set({ ...NO_FILTER, search: filter.search })}
    >
      <FilterField label="Party type">
        <Select value={filter.type} onChange={(e) => set({ type: e.target.value })}>
          <option value="">All ({counted.length})</option>
          {PARTY_TYPES.map((t) => (
            <option key={t} value={t}>
              {PARTY_TYPE_LABELS[t]} ({counted.filter((p) => p.type === t).length})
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
      </FilterField>
      {money && (
        <FilterField label="Status">
          <Select value={filter.status} onChange={(e) => set({ status: e.target.value as PartyStatus | "" })}>
            <option value="">Any status</option>
            {PARTY_STATUSES.map((s) => (
              <option key={s} value={s}>
                {PARTY_STATUS_LABELS[s]}
              </option>
            ))}
          </Select>
        </FilterField>
      )}
      <FilterField label="Active or inactive">
        <Select value={filter.activity} onChange={(e) => set({ activity: e.target.value as PartyFilter["activity"] })}>
          <option value="active">Active</option>
          <option value="inactive">Inactive</option>
          <option value="all">All</option>
        </Select>
      </FilterField>
    </FilterBar>
  );
}

/** Advance paid and To pay, and the client side of each only when there is some. A card filters the list. */
export function PartyTotals({ parties, picked, onPick }: { parties: ListedParty[]; picked: PartyStatus | ""; onPick: (status: PartyStatus | "") => void }) {
  const total = (status: PartyStatus) => parties.reduce((sum, p) => (statusOf(p) === status ? sum + Math.abs(p.balance ?? 0) : sum), 0);
  const cards = (["advance_paid", "to_pay", "to_receive", "advance_received"] as const).map((status) => ({ status, total: Math.round(total(status) * 100) / 100 }));
  return (
    <div className="flex gap-2 phone:order-first phone:grid phone:w-full phone:grid-cols-2">
      {cards
        .filter((c) => c.total || c.status === "advance_paid" || c.status === "to_pay" || c.status === picked)
        .map((c) => (
          <button
            key={c.status}
            type="button"
            aria-pressed={picked === c.status}
            onClick={() => onPick(picked === c.status ? "" : c.status)}
            className={cn(
              "min-w-36 rounded-xl px-4 py-2 text-left ring-1 ring-inset transition-shadow hover:shadow-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500 phone:min-w-0 phone:px-3 phone:py-2.5",
              CARD_CLASS[c.status],
              picked === c.status && "ring-2 ring-brand-500",
            )}
          >
            <span className="block text-[13px] font-medium">{PARTY_STATUS_LABELS[c.status]}</span>
            <span className="num block font-semibold text-text">{amount(c.total)}</span>
          </button>
        ))}
    </div>
  );
}

/** Name, type, balance and status; the rest is in the ledger a row opens. */
export function PartyTable<T extends ListedParty>({
  rows,
  money,
  onOpen,
  actions,
}: {
  rows: T[];
  money: boolean;
  onOpen?: (party: T) => void;
  actions: (party: T) => React.ComponentProps<typeof RowMenu>["items"];
}) {
  return (
    <Card>
      <div className="overflow-x-auto">
        <table className="card-table w-full text-sm">
          <thead>
            <tr className="border-b border-line text-left text-xs text-muted">
              <th className="px-4 py-2.5 font-medium">Party details</th>
              <th className="px-4 py-2.5 font-medium">Type</th>
              {money ? (
                <>
                  <th className="px-4 py-2.5 text-right font-medium">Balance (₹)</th>
                  <th className="px-4 py-2.5 font-medium">Status</th>
                </>
              ) : (
                <th className="px-4 py-2.5 font-medium">Phone</th>
              )}
              <th className="w-12" />
            </tr>
          </thead>
          <tbody>
            {rows.map((p) => {
              const status = statusOf(p);
              return (
                <tr
                  key={p.id}
                  tabIndex={onOpen && 0}
                  className={cn("border-b border-line last:border-0 hover:bg-surface/70", onOpen && "cursor-pointer focus:bg-surface/70 focus:outline-none")}
                  onClick={onOpen && (() => onOpen(p))}
                  onKeyDown={onOpen && ((e) => e.key === "Enter" && e.target === e.currentTarget && onOpen(p))}
                >
                  <td data-cell="title" className="px-4 py-3">
                    <div className="flex items-center gap-3">
                      <Avatar name={p.name} color={TYPE_COLOR[p.type]} />
                      <p className="min-w-0 truncate font-medium phone:whitespace-normal">
                        {p.name}
                        {p.active === false && <span className="ml-1.5 text-xs font-normal text-muted">(inactive)</span>}
                      </p>
                    </div>
                  </td>
                  <td data-cell="meta" className="px-4 py-3 phone:ml-12">
                    <PartyTypeBadge party={p} />
                  </td>
                  {money ? (
                    <>
                      <td data-cell="amount" className="num whitespace-nowrap px-4 py-3 text-right font-medium">{amount(p.balance ?? 0)}</td>
                      <td data-cell="status" className="px-4 py-3">
                        <Badge tone={STATUS_TONE[status]}>{PARTY_STATUS_LABELS[status]}</Badge>
                      </td>
                    </>
                  ) : (
                    <td data-cell={p.phone ? "status" : undefined} className="px-4 py-3 text-muted">{p.phone ?? "—"}</td>
                  )}
                  <td data-cell="menu" className="px-2" onClick={(e) => e.stopPropagation()}>
                    <RowMenu items={actions(p)} />
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </Card>
  );
}
