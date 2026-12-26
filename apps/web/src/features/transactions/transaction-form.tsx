"use client";

import { useEffect, useMemo, useState } from "react";
import { useFieldArray, useForm, useWatch } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { toast } from "sonner";
import { CloudUpload, Pencil, Plus, Trash2 } from "lucide-react";
import {
  computeTransactionTotals,
  GST_RATES,
  GST_TYPES,
  ITEMISED_TYPES,
  NOTE_TYPES,
  NUMBERED_TYPES,
  isInterState,
  OTHER_PARTY_LABEL,
  OTHER_PARTY_TYPES,
  PARTY_REQUIRED_TYPES,
  PARTY_TYPE_LABELS,
  partyTypeLabel,
  PAYMENT_MODES,
  PAYMENT_MODE_LABELS,
  PETTY_CASH_SPEND_TYPES,
  SETTLES,
  STAFF_PARTY_TYPES,
  STAFF_PAYMENT_TYPES,
  STAFF_PAYMENT_TYPE_LABELS,
  TRANSACTION_TYPE_LABELS,
  companyTransactionSchema,
  type CompanyTransactionInput,
  type PartyType,
  type TransactionType,
} from "@offsite/shared";
import { api } from "@/lib/api";
import { useCompanyId, usePermission } from "@/lib/company";
import { formatDate, formatINR } from "@/lib/format";
import { handleFormError } from "@/lib/forms";
import { Button } from "@/components/ui/button";
import { Field, Input, Select, Textarea } from "@/components/ui/form";
import { Badge } from "@/components/ui/misc";
import { cn } from "@/lib/utils";
import { Drawer } from "@/components/ui/overlay";
import { SearchSelect, type SearchOption } from "@/components/ui/search-select";
import { AutoNumberField } from "@/components/common/auto-number-field";
import { MoreDetails } from "@/components/common/more-details";
import { useCompanyProfile, useMasters } from "@/features/settings/api";
import { OTHER_PARTY, pickable, useInvalidateParties, useParties, useTeamWithoutParty } from "@/features/parties/api";
import { PartyFormDrawer } from "@/features/parties/party-form";
import { AttachmentPicker, type FileDto } from "@/features/site/attachments";
import { useAccountOptions, usePettyCashOptions, useProjectOptions } from "@/features/finance/api";
import { ProjectPickerDialog } from "@/features/finance/project-picker";
import { useProject } from "@/features/projects/api";
import { EquipmentSelect } from "@/features/equipment/equipment-select";
import { DeleteTransactionDialog, useCanDeleteTransaction } from "./delete-transaction";
import { NEW_TITLES, txBase, useInvalidateMoney, useNextPaymentNumber, useOpenBills, type OpenBill, type TransactionDetail, type TxScope } from "./api";

/** Party types listed first in the picker for each transaction type. */
const PREFERRED_PARTIES: Record<TransactionType, PartyType[]> = {
  payment_in: ["client"],
  sales_invoice: ["client"],
  purchase: ["vendor", "subcontractor"],
  payment_out: ["vendor", "subcontractor", "labour_contractor", "staff", "worker"],
  expense: ["vendor", "subcontractor", "labour_contractor"],
  debit_note: ["vendor", "subcontractor"],
  credit_note: ["client"],
};
const COST_CODE_TYPES: TransactionType[] = ["expense", "purchase", "payment_out", "debit_note"];
const MODE_TYPES: TransactionType[] = ["payment_in", "payment_out", "expense"];
/** Option value of a team member who has no party yet. */
const TEAM = "member:";
/** Payment out picks its method from these, as radio buttons. */
const PAYOUT_METHODS: readonly (typeof PAYMENT_MODES)[number][] = ["cash", "bank_transfer", "cheque"];

function todayIso() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

const emptyItem = { description: "", quantity: "1", unit: "", rate: "" };

/**
 * A new entry started from somewhere else: a payment out from a purchase bill (party, amount due, the bill to settle),
 * or an entry from a party's ledger (the party, or for a site expense the staff member whose petty cash pays it).
 */
export interface PaymentPrefill {
  partyId?: string;
  /** null: an office entry. Left out in company Finance, the project is asked for first. */
  projectId?: string | null;
  amount?: number;
  billIds?: string[];
  notes?: string;
  /** Paid out of this staff/worker party's petty cash. */
  chargedToPartyId?: string;
}

function defaults(type: TransactionType, t?: TransactionDetail, projectId?: string, prefill?: PaymentPrefill): CompanyTransactionInput {
  if (!t) {
    return {
      type,
      number: "",
      projectId: prefill?.projectId ?? projectId ?? "",
      accountId: "",
      date: todayIso(),
      partyId: prefill?.partyId ?? "",
      otherParty: false,
      costCodeId: "",
      paymentMode: "",
      staffPaymentType: "petty_cash",
      equipmentId: "",
      chargedToPartyId: prefill?.chargedToPartyId ?? "",
      reference: "",
      notes: prefill?.notes ?? "",
      amount: prefill?.amount != null ? String(prefill.amount) : "",
      gstRate: 0,
      interState: null,
      items: ITEMISED_TYPES.includes(type) ? [emptyItem] : [],
      attachmentIds: [],
    };
  }
  return {
    type: t.type as TransactionType,
    number: t.number ?? "",
    projectId: t.project?.id ?? "",
    accountId: t.account?.id ?? "",
    date: t.date,
    partyId: t.party?.id ?? "",
    otherParty: t.otherParty,
    costCodeId: t.costCodeId ?? "",
    paymentMode: (t.paymentMode ?? "") as CompanyTransactionInput["paymentMode"],
    staffPaymentType: t.staffPaymentType ?? "petty_cash",
    chargedToPartyId: t.chargedTo?.id ?? "",
    equipmentId: t.equipment?.id ?? "",
    reference: t.reference ?? "",
    notes: t.notes ?? "",
    amount: ITEMISED_TYPES.includes(t.type as TransactionType) ? "" : String(t.subtotal),
    gstRate: t.gstRate,
    interState: t.interState,
    items: t.items.map((i) => ({ description: i.description, quantity: String(i.quantity), unit: i.unit ?? "", rate: String(i.rate) })),
    attachmentIds: [],
  };
}

interface Props {
  /** A project's tab, or company Finance (where a new entry picks its project, or none for office entries). */
  scope: TxScope;
  /** Type for a new transaction; ignored when editing. */
  type: TransactionType | null;
  transaction?: TransactionDetail;
  /** New payment out from a bill ("+ Payment out"). */
  prefill?: PaymentPrefill;
  onClose: () => void;
  onSaved?: (t: TransactionDetail) => void;
}

/** Create or edit a transaction in a drawer. Mounts fresh each time it opens. */
export function TransactionFormDrawer(props: Props) {
  return props.type || props.transaction ? <TransactionEntry key={props.transaction?.id ?? props.type} {...props} /> : null;
}

/** A new entry in company Finance picks its project first (or skips it, for the office); then the form opens. */
function TransactionEntry(props: Props) {
  const [projectId, setProjectId] = useState(props.prefill?.projectId);
  if (!props.transaction && !("projectId" in props.scope) && projectId === undefined) {
    return <ProjectPickerDialog onPick={setProjectId} onClose={props.onClose} />;
  }
  return <TransactionForm {...props} prefill={projectId === undefined ? props.prefill : { ...props.prefill, projectId }} />;
}

function TransactionForm({ scope, type: newType, transaction, prefill, onClose, onSaved }: Props) {
  const companyId = useCompanyId();
  const type = (transaction?.type ?? newType)! as TransactionType;
  const editing = !!transaction;
  /** A debit or credit note corrects one bill; its whole total goes against it. */
  const note = NOTE_TYPES.includes(type);
  /** Payments in and out: numbered, with their own layout. */
  const numbered = NUMBERED_TYPES.includes(type) && !note;
  const companyScope = !("projectId" in scope);
  const invalidate = useInvalidateMoney();
  const parties = useParties();
  const costCodes = useMasters("cost-codes");
  const accounts = useAccountOptions();
  const projects = useProjectOptions(companyScope && !editing);
  const scopeProject = useProject("projectId" in scope ? scope.projectId : "");
  const nextNumber = useNextPaymentNumber(type, (numbered || note) && !transaction?.number);
  const [files, setFiles] = useState<FileDto[]>(transaction?.attachments ?? []);
  const [newParty, setNewParty] = useState(false);
  const [addingMember, setAddingMember] = useState(false);
  const invalidateParties = useInvalidateParties();
  // Started from a party: its name shows, with a pencil to pick another.
  const [partyLocked, setPartyLocked] = useState(!!prefill?.partyId);
  const [moreToggled, setMoreToggled] = useState<boolean | null>(null);
  const canDeleteTx = useCanDeleteTransaction(scope);
  const [confirmDelete, setConfirmDelete] = useState(false);

  const form = useForm({
    // One schema for both places: a project's tab ignores projectId (the project comes from the URL).
    resolver: zodResolver(companyTransactionSchema),
    defaultValues: defaults(type, transaction, "projectId" in scope ? scope.projectId : undefined, prefill),
  });
  // The bills this payment settles (picked here; amounts are split oldest bill first).
  const [billIds, setBillIds] = useState<string[]>(prefill?.billIds ?? transaction?.settles.map((x) => x.billId) ?? []);
  const { errors, isSubmitting } = form.formState;
  const r = form.register;
  const items = useFieldArray({ control: form.control, name: "items" });
  const [amount, gstRate, chosenGst, watchedItems, chosenProject, partyId, paymentMode, staffPaymentType, chargedToPartyId, otherParty, number, accountId, notes, equipmentId] = useWatch({
    control: form.control,
    name: ["amount", "gstRate", "interState", "items", "projectId", "partyId", "paymentMode", "staffPaymentType", "chargedToPartyId", "otherParty", "number", "accountId", "notes", "equipmentId"],
  });
  const settleProject = "projectId" in scope ? scope.projectId : editing ? transaction?.project?.id : chosenProject || undefined;
  const openBills = useOpenBills(scope, SETTLES[type] ? partyId ?? "" : "", { type: SETTLES[type], projectId: settleProject, excludePaymentId: transaction?.id });
  // Attachments are uploaded against a project (or the company), so they follow the chosen project.
  const attachProjectId = "projectId" in scope ? scope.projectId : editing ? transaction?.project?.id ?? null : chosenProject || null;

  const projectName =
    "projectId" in scope
      ? scopeProject.data?.name
      : editing
        ? transaction?.project?.name ?? "Company (office)"
        : chosenProject
          ? projects.data?.find((p) => p.id === chosenProject)?.name
          : "Company (office)";

  const itemised = ITEMISED_TYPES.includes(type);
  const hasGst = GST_TYPES.includes(type);
  const rate = Number(gstRate) || 0;
  const company = useCompanyProfile();
  const autoInterState = isInterState(company.data?.gstin, parties.data?.find((p) => p.id === partyId)?.gstin);
  const interState = chosenGst ?? autoInterState;
  const totals = computeTransactionTotals({
    type,
    amount: amount as number | string | null | undefined,
    gstRate: rate,
    interState,
    items: (watchedItems ?? []).map((i) => ({ quantity: i.quantity, rate: i.rate })),
  });
  const settling = note ? totals.total : Number(amount) || 0;
  const allocation = useMemo(() => allocate(openBills.data ?? [], billIds, settling), [openBills.data, billIds, settling]);

  const preferred = PREFERRED_PARTIES[type];
  const partyList = pickable(parties.data, partyId, transaction?.party?.id);
  const firstParties = partyList.filter((p) => preferred.includes(p.type));
  const canBeOther = OTHER_PARTY_TYPES.includes(type);
  // Payments: everyone on the project can be picked; their party is added the first time.
  const team = useTeamWithoutParty(settleProject, numbered);
  async function pickMember(memberId: string) {
    setAddingMember(true);
    try {
      const { id } = await api<{ id: string }>(`/companies/${companyId}/parties/team-members`, { method: "POST", body: { memberId } });
      await invalidateParties();
      pickParty(id);
    } catch (err) {
      toast.error((err as Error).message);
    } finally {
      setAddingMember(false);
    }
  }
  /** Picks a party, "Others" (no party record), or nothing. */
  function pickParty(value: string) {
    const other = value === OTHER_PARTY;
    form.setValue("otherParty", other, { shouldDirty: true });
    form.setValue("partyId", other ? "" : value, { shouldDirty: true, shouldValidate: !!value || form.formState.isSubmitted });
    setBillIds([]);
  }
  // Staff and workers are paid petty cash or salary; they have no bills to settle.
  const party = partyList.find((p) => p.id === partyId);
  const staffParty = !!party && STAFF_PARTY_TYPES.includes(party.type) && (type === "payment_out" || type === "payment_in");
  const otherParties = partyList.filter((p) => !preferred.includes(p.type));
  const partyOptions: SearchOption[] = [
    { value: "", label: PARTY_REQUIRED_TYPES.includes(type) ? "Pick a party" : "No party" },
    ...(canBeOther ? [{ value: OTHER_PARTY, label: `${OTHER_PARTY_LABEL} (one-day workers etc.)` }] : []),
    ...(team.data ?? []).map((m) => ({ value: TEAM + m.memberId, label: m.name, hint: m.role, group: settleProject ? "Project team" : "Team" })),
    ...firstParties.map((pt) => ({ value: pt.id, label: pt.name, hint: pt.role?.name, group: preferred.map((t) => PARTY_TYPE_LABELS[t]).join(" / ") })),
    ...otherParties.map((pt) => ({ value: pt.id, label: pt.name, hint: partyTypeLabel(pt), group: "Other parties" })),
  ];

  // Expenses and payments out can be paid out of the petty cash a staff member or worker holds.
  // Finance viewers pick anyone's; others (e.g. a site supervisor) only their own, linked by mobile number.
  const canViewFinance = usePermission("finance", "view");
  const canSpendPetty = PETTY_CASH_SPEND_TYPES.includes(type);
  const mine = usePettyCashOptions(canSpendPetty && !canViewFinance);
  const holders = useMemo(() => {
    if (!canSpendPetty) return [];
    const list = canViewFinance
      ? pickable(parties.data, transaction?.chargedTo?.id, prefill?.chargedToPartyId).filter((p) => STAFF_PARTY_TYPES.includes(p.type)).map((p) => ({ id: p.id, name: p.name }))
      : (mine.data ?? []).map((a) => ({ id: a.id, name: `${a.name} · ${formatINR(a.pettyCash)} with you` }));
    // Keep the current holder listed when editing, even if it isn't offered any more.
    if (transaction?.chargedTo && !list.some((h) => h.id === transaction.chargedTo!.id)) list.unshift({ id: transaction.chargedTo.id, name: transaction.chargedTo.name });
    return list;
  }, [canSpendPetty, canViewFinance, parties.data, mine.data, transaction, prefill?.chargedToPartyId]);
  const paidFromPetty = !!chargedToPartyId;
  // Someone who holds petty cash and can't see Finance is almost always spending it: start there.
  const holderCount = holders.length;
  useEffect(() => {
    if (!editing && !prefill?.partyId && !canViewFinance && holderCount > 0 && !form.getValues("chargedToPartyId")) {
      form.setValue("chargedToPartyId", holders[0].id);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [holderCount]);

  const onSubmit = form.handleSubmit(async (values) => {
    try {
      const base = txBase(companyId, scope);
      const settlements = note ? billIds.map((billId) => ({ billId, amount: totals.total })) : SETTLES[type] && !staffParty ? allocation.lines.filter((l) => l.amount > 0).map((l) => ({ billId: l.bill.id, amount: l.amount })) : [];
      const body = { ...values, date: form.getValues("date"), settlements, attachmentIds: files.map((f) => f.id) };
      const saved = await api<TransactionDetail>(editing ? `${base}/${transaction!.id}` : base, {
        method: editing ? "PATCH" : "POST",
        version: editing ? transaction!.version : undefined,
        body,
      });
      await invalidate();
      toast.success(editing ? "Transaction updated" : `${TRANSACTION_TYPE_LABELS[type]} saved`);
      onSaved?.(saved);
      onClose();
    } catch (err) {
      handleFormError(err, form.setError);
    }
  });

  const itemsError = errors.items?.message ?? errors.items?.root?.message;

  // What a payment rarely needs sits under "More details"; it opens by itself when something in there matters.
  const moreOpen = moreToggled ?? (paidFromPetty || !!transaction?.account || !!transaction?.notes || !!errors.chargedToPartyId || !!errors.accountId || !!errors.notes);
  const accountName = accounts.data?.find((a) => a.id === accountId)?.name;
  const moreSummary = [
    paidFromPetty
      ? `Paid from petty cash of ${holders.find((h) => h.id === chargedToPartyId)?.name ?? "staff"}`
      : accounts.data?.length
        ? `${type === "payment_in" ? "Received in" : "Paid from"}: ${accountName ?? "not specified"}`
        : "",
    notes?.trim() ? "Notes added" : "",
  ]
    .filter(Boolean)
    .join(" · ");
  // Payment out offers the three usual ways; an entry saved with another keeps it.
  const methods = type === "payment_out" ? PAYMENT_MODES.filter((m) => PAYOUT_METHODS.includes(m) || m === transaction?.paymentMode) : PAYMENT_MODES;

  const dateField = (
    <Field label={numbered ? "Payment date" : "Date"} required error={errors.date?.message}>
      {(p) => <Input {...p} type="date" max={todayIso()} {...r("date")} />}
    </Field>
  );
  const canTagEquipment = usePermission("equipment") && (type === "expense" || type === "purchase");
  const referenceField = (
    <Field label={numbered ? "Reference no." : "Reference"} error={errors.reference?.message} hint={note ? "Why, or the party’s own note number" : itemised ? "Bill or invoice number" : "Cheque, UTR or receipt no."}>
      {(p) => <Input {...p} {...r("reference")} />}
    </Field>
  );
  const partyField = (
    <Field
      label={numbered ? "Party name" : "Party"}
      required={PARTY_REQUIRED_TYPES.includes(type)}
      error={errors.partyId?.message}
      className="col-span-2"
      hint={
        otherParty
          ? `For one-day workers and others you don’t keep as a party. No balance is kept${type === "payment_out" ? "; it counts as an expense" : ""}. Add details in Notes if you need them.`
          : undefined
      }
    >
      {(p) => partyLocked && party ? (
        <div className="relative">
          <Input {...p} readOnly value={party.name} className="pr-10" />
          <button
            type="button"
            aria-label="Change party"
            title="Change party"
            onClick={() => setPartyLocked(false)}
            className="absolute right-1 top-1 rounded-md p-1.5 text-muted hover:bg-ink-50 hover:text-text"
          >
            <Pencil className="h-4 w-4" />
          </button>
        </div>
      ) : (
        <div className="flex gap-2">
          <SearchSelect
            {...p}
            value={otherParty ? OTHER_PARTY : partyId ?? ""}
            disabled={addingMember}
            options={partyOptions}
            placeholder={PARTY_REQUIRED_TYPES.includes(type) ? "Pick a party" : "No party"}
            searchPlaceholder="Search parties"
            onChange={(v) => (v.startsWith(TEAM) ? void pickMember(v.slice(TEAM.length)) : pickParty(v))}
            className="flex-1"
          />
          <Button variant="secondary" onClick={() => setNewParty(true)}>
            <Plus className="h-4 w-4" /> New party
          </Button>
        </div>
      )}
    </Field>
  );
  const costCodeField = COST_CODE_TYPES.includes(type) && (
    <Field label={numbered ? "Add cost code" : "Cost code"} error={errors.costCodeId?.message}>
      {(p) => (
        <Select {...p} {...r("costCodeId")}>
          <option value="">{numbered ? "Select cost code" : "None"}</option>
          {costCodes.data?.map((c) => (
            <option key={c.id} value={c.id}>
              {c.code} · {c.name}
            </option>
          ))}
        </Select>
      )}
    </Field>
  );
  const paidByField = canSpendPetty && holders.length > 0 && (
    <fieldset className="col-span-2">
      <legend className="mb-1.5 text-[13px] font-medium">Paid by</legend>
      <div className="flex flex-wrap gap-2">
        {(["company", "petty"] as const).map((k) => {
          const active = k === "petty" ? paidFromPetty : !paidFromPetty;
          return (
            <label
              key={k}
              className={cn(
                "flex cursor-pointer items-center gap-2 rounded-lg px-3 py-2 text-sm ring-1 ring-inset",
                active ? "bg-brand-50 text-brand-700 ring-brand-300" : "ring-line hover:bg-surface",
              )}
            >
              <input
                type="radio"
                name="paidBy"
                className="accent-brand-600"
                checked={active}
                onChange={() => form.setValue("chargedToPartyId", k === "petty" ? holders[0].id : "", { shouldDirty: true })}
              />
              {k === "petty" ? (canViewFinance ? "Someone’s petty cash" : "My petty cash") : "Company account"}
            </label>
          );
        })}
      </div>
      {paidFromPetty && (
        <div className="mt-2">
          <Select aria-label="Whose petty cash" {...r("chargedToPartyId")}>
            {holders.map((h) => (
              <option key={h.id} value={h.id}>
                {h.name}
              </option>
            ))}
          </Select>
          <p className="mt-1 text-xs text-muted">Comes out of the petty cash they hold. No company bank or cash account moves; Admins are told.</p>
        </div>
      )}
      {errors.chargedToPartyId?.message && <p className="mt-1 text-xs text-red-600">{errors.chargedToPartyId.message}</p>}
    </fieldset>
  );
  const accountField = MODE_TYPES.includes(type) && !paidFromPetty && (accounts.data?.length ?? 0) > 0 && (
    <Field label={type === "payment_in" ? "Received in" : "Paid from"} error={errors.accountId?.message} hint="Bank or cash account">
      {(p) => (
        <Select {...p} {...r("accountId")}>
          <option value="">Not specified</option>
          {accounts.data?.map((a) => (
            <option key={a.id} value={a.id}>
              {a.name}
            </option>
          ))}
        </Select>
      )}
    </Field>
  );
  const staffTypeField = staffParty && (
    <fieldset className="col-span-2">
      <legend className="mb-1.5 text-[13px] font-medium">Payment type</legend>
      <div className="flex flex-wrap gap-2">
        {STAFF_PAYMENT_TYPES.map((k) => (
          <label
            key={k}
            className={cn(
              "flex cursor-pointer items-center gap-2 rounded-lg px-3 py-2 text-sm ring-1 ring-inset",
              staffPaymentType === k ? "bg-brand-50 text-brand-700 ring-brand-300" : "ring-line hover:bg-surface",
            )}
          >
            <input type="radio" value={k} className="accent-brand-600" {...r("staffPaymentType")} />
            {STAFF_PAYMENT_TYPE_LABELS[k]}
          </label>
        ))}
      </div>
      <p className="mt-1 text-xs text-muted">
        {staffPaymentType === "salary"
          ? type === "payment_in" ? "Salary paid earlier, returned." : "Paid as salary."
          : type === "payment_in" ? "Unspent petty cash returned by them." : "Given for site expenses; it stays with them as petty cash."}
      </p>
    </fieldset>
  );
  // A receipt from a party with no open invoice needs no list; a payment out says there is nothing to settle.
  const settleBills = SETTLES[type] && !!partyId && !staffParty && (type !== "payment_in" || !!openBills.data?.length) && (
    <SettleBills
      invoices={SETTLES[type] === "sales_invoice"}
      note={note}
      loading={openBills.isLoading}
      allocation={allocation}
      selected={billIds}
      error={(errors as { settlements?: { message?: string } }).settlements?.message}
      onToggle={(id) => {
        if (note) return setBillIds(billIds.includes(id) ? [] : [id]);
        const next = billIds.includes(id) ? billIds.filter((b) => b !== id) : [...billIds, id];
        setBillIds(next);
        // With no amount yet, pay what the picked bills owe.
        if (!(Number(amount) > 0)) {
          const due = (openBills.data ?? []).filter((b) => next.includes(b.id)).reduce((s, b) => s + b.balanceDue, 0);
          if (due > 0) form.setValue("amount", String(Math.round(due * 100) / 100), { shouldValidate: true });
        }
      }}
    />
  );
  const notesField = (
    <Field label="Notes" error={errors.notes?.message}>
      {(p) => <Textarea {...p} rows={2} {...r("notes")} />}
    </Field>
  );

  return (
    <>
      <Drawer
        open
        onClose={onClose}
        title={editing ? `Edit ${TRANSACTION_TYPE_LABELS[type].toLowerCase()}` : NEW_TITLES[type]}
        description={projectName}
        width={itemised ? "max-w-3xl" : "max-w-xl"}
        headerActions={
          <>
            {editing && canDeleteTx(transaction) && (
              <Button variant="ghost" onClick={() => setConfirmDelete(true)} aria-label="Delete transaction" title="Delete" className="text-red-700 hover:bg-red-50">
                <Trash2 className="h-4 w-4" />
              </Button>
            )}
            <Button variant="ghost" onClick={onClose}>
              Cancel
            </Button>
            <Button onClick={onSubmit} loading={isSubmitting}>
              Save
            </Button>
          </>
        }
      >
        <form onSubmit={onSubmit} className="space-y-6" noValidate>
          {numbered ? (
            <>
              <section className="grid grid-cols-2 gap-4">
                <AutoNumberField
                  label="Payment number"
                  required
                  error={errors.number?.message}
                  value={number ?? ""}
                  suggested={transaction?.number ?? nextNumber.data?.number}
                  onChange={(v) => {
                    form.setValue("number", v, { shouldDirty: true });
                    form.clearErrors("number");
                  }}
                />
                {dateField}
                {partyField}
                <Field label="Amount (₹)" required error={errors.amount?.message} className="col-span-2">
                  {(p) => <Input {...p} inputMode="decimal" placeholder="0" {...r("amount")} />}
                </Field>
              </section>
              {settleBills}
              <section className="grid grid-cols-2 gap-4">
                {staffTypeField}
                <fieldset className="col-span-2">
                  <legend className="mb-1.5 text-[13px] font-medium">Payment method{paymentMode ? `: ${PAYMENT_MODE_LABELS[paymentMode]}` : ""}</legend>
                  <div className="flex flex-wrap gap-2">
                    {methods.map((m) => (
                      <label
                        key={m}
                        className={cn(
                          "flex cursor-pointer items-center gap-2 rounded-lg px-3 py-2 text-sm ring-1 ring-inset",
                          paymentMode === m ? "bg-brand-50 text-brand-700 ring-brand-300" : "ring-line hover:bg-surface",
                        )}
                      >
                        <input type="radio" value={m} className="accent-brand-600" {...r("paymentMode")} />
                        {PAYMENT_MODE_LABELS[m]}
                      </label>
                    ))}
                  </div>
                  {errors.paymentMode?.message && <p className="mt-1 text-xs text-red-600">{errors.paymentMode.message}</p>}
                </fieldset>
                <div className="col-span-2">{costCodeField}</div>
                <div className="col-span-2">{referenceField}</div>
              </section>
              <MoreDetails open={moreOpen} onToggle={() => setMoreToggled(!moreOpen)} summary={moreSummary}>
                <div className="grid grid-cols-2 gap-4">
                  {paidByField}
                  <div className="col-span-2">{accountField}</div>
                  <div className="col-span-2">{notesField}</div>
                </div>
              </MoreDetails>
              <AttachmentPicker
                companyId={companyId}
                projectId={attachProjectId}
                value={files}
                onChange={setFiles}
                trigger={(pick, busy, full) => (
                  <button
                    type="button"
                    onClick={pick}
                    disabled={busy || full}
                    className="flex w-full items-center justify-center gap-2 rounded-lg border border-dashed border-line-strong bg-surface px-4 py-5 text-sm text-muted transition-colors hover:border-brand-500 hover:text-brand-700 disabled:opacity-60"
                  >
                    {busy ? "Uploading…" : "Upload files"} <CloudUpload className="h-5 w-5 text-brand-700" aria-hidden />
                  </button>
                )}
              />
            </>
          ) : (
            <>
              <section className="grid grid-cols-2 gap-4">
                {note && (
                  <AutoNumberField
                    label="Note number"
                    required
                    className="col-span-2"
                    error={errors.number?.message}
                    value={number ?? ""}
                    suggested={transaction?.number ?? nextNumber.data?.number}
                    onChange={(v) => {
                      form.setValue("number", v, { shouldDirty: true });
                      form.clearErrors("number");
                    }}
                  />
                )}
                {dateField}
                {referenceField}
                {partyField}
                {costCodeField}
                {canTagEquipment && (
                  <Field label="Equipment" error={errors.equipmentId?.message} hint="When this is spent on a machine">
                    {(p) => <EquipmentSelect {...p} value={equipmentId ?? ""} onChange={(v) => form.setValue("equipmentId", v, { shouldDirty: true })} current={transaction?.equipment} />}
                  </Field>
                )}
                {paidByField}
                {accountField}
                {MODE_TYPES.includes(type) && !numbered && (
                  <Field label="Payment mode" error={errors.paymentMode?.message}>
                    {(p) => (
                      <Select {...p} {...r("paymentMode")}>
                        <option value="">Not specified</option>
                        {PAYMENT_MODES.map((m) => (
                          <option key={m} value={m}>
                            {PAYMENT_MODE_LABELS[m]}
                          </option>
                        ))}
                      </Select>
                    )}
                  </Field>
                )}
              </section>

              <section className="space-y-4 border-t border-line pt-5">
                {itemised ? (
                  <div>
                    <div className="mb-2 flex items-center justify-between">
                      <h3 className="text-[13px] font-medium">Items</h3>
                      <Button variant="secondary" size="sm" onClick={() => items.append(emptyItem)}>
                        <Plus className="h-3.5 w-3.5" /> Add item
                      </Button>
                    </div>
                    <div className="overflow-x-auto">
                      <table className="w-full min-w-[560px] text-sm">
                        <thead>
                          <tr className="text-left text-xs text-muted">
                            <th className="pb-1.5 font-medium">Description</th>
                            <th className="w-20 pb-1.5 font-medium">Qty</th>
                            <th className="w-20 pb-1.5 font-medium">Unit</th>
                            <th className="w-28 pb-1.5 font-medium">Rate (₹)</th>
                            <th className="w-28 pb-1.5 text-right font-medium">Amount</th>
                            <th className="w-8" />
                          </tr>
                        </thead>
                        <tbody>
                          {items.fields.map((f, i) => {
                            const e = errors.items?.[i];
                            return (
                              <tr key={f.id} className="align-top">
                                <td className="py-1 pr-2">
                                  <Input aria-label={`Item ${i + 1} description`} aria-invalid={!!e?.description} {...r(`items.${i}.description`)} />
                                  {e?.description && <p className="mt-0.5 text-xs text-red-600">{e.description.message}</p>}
                                </td>
                                <td className="py-1 pr-2">
                                  <Input aria-label={`Item ${i + 1} quantity`} inputMode="decimal" aria-invalid={!!e?.quantity} {...r(`items.${i}.quantity`)} />
                                  {e?.quantity && <p className="mt-0.5 text-xs text-red-600">{e.quantity.message}</p>}
                                </td>
                                <td className="py-1 pr-2">
                                  <Input aria-label={`Item ${i + 1} unit`} {...r(`items.${i}.unit`)} />
                                </td>
                                <td className="py-1 pr-2">
                                  <Input aria-label={`Item ${i + 1} rate`} inputMode="decimal" aria-invalid={!!e?.rate} {...r(`items.${i}.rate`)} />
                                  {e?.rate && <p className="mt-0.5 text-xs text-red-600">{e.rate.message}</p>}
                                </td>
                                <td className="num py-1 pt-2 text-right">{formatINR(totals.items[i]?.amount ?? 0, true)}</td>
                                <td className="py-1 pl-1">
                                  <Button variant="ghost" size="icon" onClick={() => items.remove(i)} aria-label={`Remove item ${i + 1}`} disabled={items.fields.length === 1}>
                                    <Trash2 className="h-4 w-4" />
                                  </Button>
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                    {itemsError && <p className="mt-1 text-xs text-red-600">{itemsError}</p>}
                  </div>
                ) : (
                  <Field label={hasGst ? "Amount before GST (₹)" : "Amount (₹)"} required error={errors.amount?.message}>
                    {(p) => <Input {...p} inputMode="decimal" placeholder="0" {...r("amount")} />}
                  </Field>
                )}

                <div className="grid gap-4 sm:grid-cols-2">
                  {hasGst ? (
                    <Field label="GST rate" error={errors.gstRate?.message} hint={interState ? "Charged as IGST" : "Split equally into CGST and SGST"}>
                      {(p) => (
                        <Select {...p} {...r("gstRate")}>
                          {GST_RATES.map((g) => (
                            <option key={g} value={g}>
                              {g === 0 ? "No GST" : `${g}%`}
                            </option>
                          ))}
                        </Select>
                      )}
                    </Field>
                  ) : (
                    <div />
                  )}
                  {hasGst && rate > 0 && (
                    <Field label="GST type">
                      {(p) => (
                        <Select {...p} value={chosenGst == null ? "auto" : chosenGst ? "igst" : "split"} onChange={(e) => form.setValue("interState", e.target.value === "auto" ? null : e.target.value === "igst", { shouldDirty: true })}>
                          <option value="auto">From GST numbers ({autoInterState ? "IGST" : "CGST + SGST"})</option>
                          <option value="split">CGST + SGST (same state)</option>
                          <option value="igst">IGST (another state)</option>
                        </Select>
                      )}
                    </Field>
                  )}
                  <dl className="space-y-1 rounded-lg bg-surface px-4 py-3 text-sm">
                    <TotalRow label="Subtotal">{formatINR(totals.subtotal, true)}</TotalRow>
                    {hasGst && interState && <TotalRow label={`IGST (${rate}%)`}>{formatINR(totals.igst, true)}</TotalRow>}
                    {hasGst && !interState && (
                      <>
                        <TotalRow label={`CGST (${rate / 2}%)`}>{formatINR(totals.cgst, true)}</TotalRow>
                        <TotalRow label={`SGST (${rate / 2}%)`}>{formatINR(totals.sgst, true)}</TotalRow>
                      </>
                    )}
                    <div className="flex justify-between border-t border-line pt-1.5 font-semibold">
                      <dt>Total</dt>
                      <dd className="num">{formatINR(totals.total, true)}</dd>
                    </div>
                  </dl>
                </div>
              </section>

              {note && settleBills}
              <section className="space-y-4 border-t border-line pt-5">
                {notesField}
                <div>
                  <p className="mb-1.5 text-[13px] font-medium">Attachments</p>
                  <AttachmentPicker companyId={companyId} projectId={attachProjectId} value={files} onChange={setFiles} label="Attach bill or receipt" />
                </div>
              </section>
            </>
          )}
          <button type="submit" hidden />
        </form>
      </Drawer>
      {editing && (
        <DeleteTransactionDialog scope={scope} transaction={confirmDelete ? transaction! : null} onClose={() => setConfirmDelete(false)} onDeleted={onClose} />
      )}
      <PartyFormDrawer
        open={newParty}
        onClose={() => setNewParty(false)}
        defaultType={preferred[0]}
        onSaved={(p) => pickParty(p.id)}
      />
    </>
  );
}

function TotalRow({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex justify-between text-muted">
      <dt>{label}</dt>
      <dd className="num text-text">{children}</dd>
    </div>
  );
}

interface Allocation {
  lines: { bill: OpenBill; amount: number }[];
  settled: number;
  /** Paid above what the picked bills owe: stays with the party as an advance. */
  advance: number;
}

/** Splits the amount paid over the picked bills, oldest first. */
function allocate(bills: OpenBill[], picked: string[], amount: number): Allocation {
  let left = Math.round(amount * 100) / 100;
  const lines = bills.map((bill) => {
    if (!picked.includes(bill.id) || left <= 0) return { bill, amount: 0 };
    const a = Math.min(left, bill.balanceDue);
    left = Math.round((left - a) * 100) / 100;
    return { bill, amount: a };
  });
  const settled = Math.round(lines.reduce((s, l) => s + l.amount, 0) * 100) / 100;
  return { lines, settled, advance: Math.max(0, Math.round((amount - settled) * 100) / 100) };
}

/** "Settle bills": the party's open purchase bills, each with what this payment puts against it. */
function SettleBills({
  loading,
  invoices,
  note,
  allocation,
  selected,
  error,
  onToggle,
}: {
  loading: boolean;
  /** Sales invoices a receipt settles, rather than purchase bills. */
  invoices: boolean;
  /** A note: one bill, for the note's whole total. */
  note: boolean;
  allocation: Allocation;
  selected: string[];
  error?: string;
  onToggle: (billId: string) => void;
}) {
  return (
    <section className="space-y-2 border-t border-line pt-5">
      <div>
        <h3 className="text-[13px] font-medium">{note ? (invoices ? "Invoice it corrects" : "Bill it corrects") : invoices ? "Settle invoices" : "Settle bills"}</h3>
        <p className="text-xs text-muted">{note ? "Pick one, and the note lowers what is due on it. Leave it empty to keep the note on the party’s account." : invoices ? "Pick the invoices this receipt is for. The amount goes to the oldest invoice first." : "Pick the party’s outstanding bills this payment settles. The amount goes to the oldest bill first."}</p>
      </div>
      {loading ? (
        <p className="text-xs text-muted">Loading bills…</p>
      ) : !allocation.lines.length ? (
        <p className="rounded-lg bg-surface px-3 py-2 text-xs text-muted">{note ? `No open ${invoices ? "invoices" : "bills"} for this party. The note is kept on their account.` : "No outstanding bills for this party. The payment is kept as an advance."}</p>
      ) : (
        <ul className="divide-y divide-line rounded-lg border border-line">
          {allocation.lines.map(({ bill, amount }) => {
            const checked = selected.includes(bill.id);
            return (
              <li key={bill.id}>
                <label className="flex cursor-pointer items-start gap-3 px-3 py-2.5 hover:bg-surface/70">
                  <input type="checkbox" className="mt-1 accent-brand-600" checked={checked} onChange={() => onToggle(bill.id)} />
                  <span className="min-w-0 flex-1">
                    <span className="flex flex-wrap items-center gap-1.5 text-sm">
                      {invoices ? "Sales invoice" : bill.isMaterial ? "Material purchase" : "Purchase bill"}
                      {bill.reference && <span className="text-muted">#{bill.reference}</span>}
                      {bill.approvalStatus === "pending" && <Badge tone="amber">Pending approval</Badge>}
                    </span>
                    <span className="block text-xs text-muted">
                      {formatDate(bill.date)}
                      {bill.project ? ` · ${bill.project.name}` : ""} · {invoices ? "Total" : "Bill"} {formatINR(bill.total, true)}
                    </span>
                  </span>
                  <span className="text-right text-sm">
                    {checked && amount > 0 ? (
                      <>
                        <span className="num block text-xs text-muted line-through">{formatINR(bill.balanceDue, true)}</span>
                        <span className="num block font-medium">{formatINR(Math.round((bill.balanceDue - amount) * 100) / 100, true)}</span>
                        <span className="block text-xs text-muted">due after this {note ? "note" : "payment"}</span>
                        <span className="num block text-xs font-medium text-brand-700">{formatINR(amount, true)} settled</span>
                      </>
                    ) : (
                      <>
                        <span className="num block">{formatINR(bill.balanceDue, true)}</span>
                        <span className="block text-xs text-muted">due</span>
                      </>
                    )}
                  </span>
                </label>
              </li>
            );
          })}
        </ul>
      )}
      {note && selected.length > 0 && allocation.advance > 0 && <p className="text-xs text-red-600">The note is {formatINR(allocation.advance, true)} more than what is due on this {invoices ? "invoice" : "bill"}.</p>}
      {!note && (allocation.settled > 0 || allocation.advance > 0) && (
        <p className="text-xs text-muted">
          {formatINR(allocation.settled, true)} settles {invoices ? "invoices" : "bills"}
          {allocation.advance > 0 && ` · ${formatINR(allocation.advance, true)} kept as an advance`}
        </p>
      )}
      {error && <p className="text-xs text-red-600">{error}</p>}
    </section>
  );
}
