"use client";

import { useState } from "react";
import { SlidersHorizontal } from "lucide-react";
import { ALL_TRANSACTION_TYPES, APPROVAL_FILTERS, PARTY_TYPE_LABELS, PARTY_TYPES, partyTypeLabel, PAYMENT_MODE_LABELS, PAYMENT_MODES, transactionLabel, type TransactionKind } from "@offsite/shared";
import { useIsPhone } from "@/lib/use-is-phone";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { FilterBar } from "@/components/ui/filter-bar";
import { Input, Select } from "@/components/ui/form";
import { SearchSelect } from "@/components/ui/search-select";
import { useAccountOptions, useProjectOptions } from "@/features/finance/api";
import { useParties } from "@/features/parties/api";
import { useMasters } from "@/features/settings/api";
import { EMPTY_FILTERS, useEnteredBy, type TransactionFilters, type TxScope } from "./api";

const MORE = ["partyId", "partyType", "costCodeId", "createdById", "paymentMode", "accountId"] as const;
const STATUS = { approved: "Approved", pending: "Pending approval", rejected: "Rejected" } as const;
/** The bills go by what they cover here, not by what one of them is for. */
const TYPE_OPTIONS: Partial<Record<TransactionKind, string>> = { purchase: "Purchase and expense bills", sales_invoice: "Sales invoices and material sales" };

/** The filters of the transactions list. Its totals and its export follow them too. */
export function TransactionFilterBar({ scope, filters, onChange }: { scope: TxScope; filters: TransactionFilters; onChange: (f: TransactionFilters) => void }) {
  const company = !("projectId" in scope);
  const phone = useIsPhone();
  const used = MORE.filter((k) => filters[k]).length;
  const [open, setOpen] = useState(used > 0);
  const projects = useProjectOptions(company);
  const set = (k: keyof TransactionFilters) => (e: { target: { value: string } }) => onChange({ ...filters, [k]: e.target.value });
  const more = <MoreFilters scope={scope} filters={filters} set={set} />;
  return (
    <>
      <FilterBar count={Object.values(filters).filter(Boolean).length} onClear={() => onChange(EMPTY_FILTERS)}>
        {company && (
          <Labelled label="Project">
            <Select className="w-52" value={filters.projectId} onChange={set("projectId")}>
              <option value="">All projects and office</option>
              <option value="company">Company (office) only</option>
              {projects.data?.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
            </Select>
          </Labelled>
        )}
        <Labelled label="Type">
          <Select className="w-44" value={filters.type} onChange={set("type")}>
            <option value="">All types</option>
            {ALL_TRANSACTION_TYPES.map((t) => <option key={t} value={t}>{TYPE_OPTIONS[t] ?? transactionLabel({ type: t })}</option>)}
          </Select>
        </Labelled>
        <Labelled label="Status">
          <Select className="w-36" value={filters.status} onChange={set("status")}>
            <option value="">Any status</option>
            {APPROVAL_FILTERS.map((s) => <option key={s} value={s}>{STATUS[s]}</option>)}
          </Select>
        </Labelled>
        <Labelled label="From" className="half"><Input type="date" className="w-40" value={filters.from} max={filters.to || undefined} onChange={set("from")} /></Labelled>
        <Labelled label="To" className="half"><Input type="date" className="w-40" value={filters.to} min={filters.from || undefined} onChange={set("to")} /></Labelled>
        {phone ? (
          more
        ) : (
          <Button variant="secondary" aria-expanded={open} onClick={() => setOpen(!open)}>
            <SlidersHorizontal className="h-4 w-4" /> More filters
            {used > 0 && <span className="rounded-full bg-brand-600 px-1.5 text-xs text-white">{used}</span>}
          </Button>
        )}
      </FilterBar>
      {!phone && open && <div className="mt-2 flex flex-wrap items-end gap-2">{more}</div>}
    </>
  );
}

function MoreFilters({ scope, filters, set }: { scope: TxScope; filters: TransactionFilters; set: (k: keyof TransactionFilters) => (e: { target: { value: string } }) => void }) {
  const parties = useParties();
  const costCodes = useMasters("cost-codes");
  const people = useEnteredBy(scope, true);
  const accounts = useAccountOptions();
  return (
    <>
      <Labelled label="Party" as="div">
        <SearchSelect
          aria-label="Party"
          className="w-56"
          value={filters.partyId ?? ""}
          placeholder="Any party"
          searchPlaceholder="Search parties"
          options={[{ value: "", label: "Any party" }, ...(parties.data ?? []).map((p) => ({ value: p.id, label: p.name, hint: partyTypeLabel(p) }))]}
          onChange={(value) => set("partyId")({ target: { value } })}
        />
      </Labelled>
      <Labelled label="Category">
        <Select className="w-44" value={filters.partyType} onChange={set("partyType")}>
          <option value="">Any category</option>
          {PARTY_TYPES.map((t) => <option key={t} value={t}>{PARTY_TYPE_LABELS[t]}</option>)}
        </Select>
      </Labelled>
      <Labelled label="Cost code">
        <Select className="w-44" value={filters.costCodeId} onChange={set("costCodeId")}>
          <option value="">Any cost code</option>
          {costCodes.data?.map((c) => <option key={c.id} value={c.id}>{c.code} · {c.name}</option>)}
        </Select>
      </Labelled>
      <Labelled label="Entered by">
        <Select className="w-40" value={filters.createdById} onChange={set("createdById")}>
          <option value="">Anyone</option>
          {people.data?.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
        </Select>
      </Labelled>
      <Labelled label="Method">
        <Select className="w-36" value={filters.paymentMode} onChange={set("paymentMode")}>
          <option value="">Any method</option>
          {PAYMENT_MODES.map((m) => <option key={m} value={m}>{PAYMENT_MODE_LABELS[m]}</option>)}
        </Select>
      </Labelled>
      <Labelled label="Account">
        <Select className="w-44" value={filters.accountId} onChange={set("accountId")}>
          <option value="">Any account</option>
          {accounts.data?.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
        </Select>
      </Labelled>
    </>
  );
}

function Labelled({ label, as: Tag = "label", className, children }: { label: string; as?: "label" | "div"; className?: string; children: React.ReactNode }) {
  return (
    <Tag className={cn("text-xs text-muted", className)}>
      <span className="mb-1 block">{label}</span>
      {children}
    </Tag>
  );
}
