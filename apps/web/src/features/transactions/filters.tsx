"use client";

import { ALL_TRANSACTION_TYPES, APPROVAL_FILTERS, PARTY_TYPE_LABELS, PARTY_TYPES, partyTypeLabel, PAYMENT_MODE_LABELS, PAYMENT_MODES, transactionLabel, type TransactionKind } from "@offsite/shared";
import { FilterBar, FilterField } from "@/components/ui/filter-bar";
import { Input, Select } from "@/components/ui/form";
import { SearchSelect } from "@/components/ui/search-select";
import { useAccountOptions, useProjectOptions } from "@/features/finance/api";
import { useParties } from "@/features/parties/api";
import { useMasters } from "@/features/settings/api";
import { EMPTY_FILTERS, useEnteredBy, type TransactionFilters, type TxScope } from "./api";

const STATUS = { approved: "Approved", pending: "Pending approval", rejected: "Rejected" } as const;
/** The bills go by what they cover here, not by what one of them is for. */
const TYPE_OPTIONS: Partial<Record<TransactionKind, string>> = { purchase: "Purchase and expense bills", sales_invoice: "Sales invoices and material sales" };

interface Props {
  scope: TxScope;
  filters: TransactionFilters;
  onChange: (f: TransactionFilters) => void;
}

/** The filters of the transactions list. Its totals and its export follow them too. */
export function TransactionFilterBar(props: Props) {
  return (
    <FilterBar count={Object.values(props.filters).filter(Boolean).length} onClear={() => props.onChange(EMPTY_FILTERS)}>
      <Fields {...props} />
    </FilterBar>
  );
}

/** Apart from the bar, so the lists to pick from load only once the panel opens. */
function Fields({ scope, filters, onChange }: Props) {
  const company = !("projectId" in scope);
  const projects = useProjectOptions(company);
  const parties = useParties();
  const costCodes = useMasters("cost-codes");
  const people = useEnteredBy(scope);
  const accounts = useAccountOptions();
  const set = (k: keyof TransactionFilters) => (e: { target: { value: string } }) => onChange({ ...filters, [k]: e.target.value });
  return (
    <>
      <FilterField label="From" width="half">
        <Input type="date" value={filters.from} max={filters.to || undefined} onChange={set("from")} />
      </FilterField>
      <FilterField label="To" width="half">
        <Input type="date" value={filters.to} min={filters.from || undefined} onChange={set("to")} />
      </FilterField>
      {company && (
        <FilterField label="Project">
          <Select value={filters.projectId} onChange={set("projectId")}>
            <option value="">All projects and office</option>
            <option value="company">Company (office) only</option>
            {projects.data?.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
          </Select>
        </FilterField>
      )}
      <FilterField label="Type">
        <Select value={filters.type} onChange={set("type")}>
          <option value="">All types</option>
          {ALL_TRANSACTION_TYPES.map((t) => <option key={t} value={t}>{TYPE_OPTIONS[t] ?? transactionLabel({ type: t })}</option>)}
        </Select>
      </FilterField>
      <FilterField label="Status">
        <Select value={filters.status} onChange={set("status")}>
          <option value="">Any status</option>
          {APPROVAL_FILTERS.map((s) => <option key={s} value={s}>{STATUS[s]}</option>)}
        </Select>
      </FilterField>
      <FilterField label="Party" as="div">
        <SearchSelect
          aria-label="Party"
          value={filters.partyId ?? ""}
          placeholder="Any party"
          searchPlaceholder="Search parties"
          options={[{ value: "", label: "Any party" }, ...(parties.data ?? []).map((p) => ({ value: p.id, label: p.name, hint: partyTypeLabel(p) }))]}
          onChange={(value) => set("partyId")({ target: { value } })}
        />
      </FilterField>
      <FilterField label="Category">
        <Select value={filters.partyType} onChange={set("partyType")}>
          <option value="">Any category</option>
          {PARTY_TYPES.map((t) => <option key={t} value={t}>{PARTY_TYPE_LABELS[t]}</option>)}
        </Select>
      </FilterField>
      <FilterField label="Cost code">
        <Select value={filters.costCodeId} onChange={set("costCodeId")}>
          <option value="">Any cost code</option>
          {costCodes.data?.map((c) => <option key={c.id} value={c.id}>{c.code} · {c.name}</option>)}
        </Select>
      </FilterField>
      <FilterField label="Entered by">
        <Select value={filters.createdById} onChange={set("createdById")}>
          <option value="">Anyone</option>
          {people.data?.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
        </Select>
      </FilterField>
      <FilterField label="Method">
        <Select value={filters.paymentMode} onChange={set("paymentMode")}>
          <option value="">Any method</option>
          {PAYMENT_MODES.map((m) => <option key={m} value={m}>{PAYMENT_MODE_LABELS[m]}</option>)}
        </Select>
      </FilterField>
      <FilterField label="Account">
        <Select value={filters.accountId} onChange={set("accountId")}>
          <option value="">Any account</option>
          {accounts.data?.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
        </Select>
      </FilterField>
    </>
  );
}
