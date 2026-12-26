"use client";

import { useQuery, useQueryClient } from "@tanstack/react-query";
import { SYSTEM_TRANSACTION_TYPES, transactionLabel, WRITE_OFF_TYPES, type BillPaymentStatus, type BillType, type ModuleKey, type PartyType, type StaffPaymentType, type TransactionKind, type TransactionType, type WriteOffKind } from "@offsite/shared";
import { api } from "@/lib/api";
import { pagedQuery, usePaged } from "@/lib/use-paged";
import { useCompanyId } from "@/lib/company";
import type { FileDto } from "@/features/site/attachments";
import type { ReceiptDoc } from "@/features/materials/api";

/**
 * Where transactions are listed and saved: one project's Transactions tab, or company Finance
 * (every project the member can open plus office entries).
 */
export type TxScope = { projectId: string } | { company: true };

export function txBase(companyId: string, scope: TxScope) {
  return "projectId" in scope ? `/companies/${companyId}/projects/${scope.projectId}/transactions` : `/companies/${companyId}/finance/transactions`;
}
/** Company Finance has its own permission; entries inside a project use project finance. */
export const moneyModule = (scope: TxScope): ModuleKey => ("projectId" in scope ? "finance" : "companyFinance");
const scopeKey = (scope: TxScope) => ("projectId" in scope ? scope.projectId : "company");

export interface TransactionItem {
  id: string;
  description: string;
  quantity: number;
  unit: string | null;
  rate: number;
  amount: number;
  /** Material bills: the material, line GST % and discount %. */
  materialId?: string | null;
  gstRate?: number;
  discount?: number;
}

export type ApprovalState = "approved" | "pending" | "rejected";

export interface BillPayment {
  /** Settled by approved payments, notes and write-offs. */
  settled: number;
  /** Part of an invoice the client keeps until it is released; not due yet. */
  retentionHeld: number;
  balanceDue: number;
  status: BillPaymentStatus;
  /** Every payment set against the bill, pending ones included. */
  payments: { id: string; type: TransactionKind; number: string | null; date: string; reference: string | null; paymentMode: string | null; approvalStatus: ApprovalState; amount: number }[];
}

/** A purchase bill (or sales invoice) of a party with something left to settle (pending payments count as settled here). */
export interface OpenBill {
  id: string;
  date: string;
  reference: string | null;
  project: { id: string; name: string } | null;
  isMaterial: boolean;
  approvalStatus: ApprovalState;
  total: number;
  settled: number;
  balanceDue: number;
  /** Asked for in payment requests not paid yet. */
  requested: number;
}

/** Open bills of a party, for a payment to settle (purchase bills for a payment out, invoices for a payment in). In company Finance, projectId narrows to one project. */
export function useOpenBills(scope: TxScope, partyId: string, opts: { projectId?: string; excludePaymentId?: string; type?: BillType } = {}) {
  const companyId = useCompanyId();
  const params = new URLSearchParams({ partyId });
  if (opts.type) params.set("type", opts.type);
  if (opts.excludePaymentId) params.set("excludePaymentId", opts.excludePaymentId);
  if (opts.projectId && !("projectId" in scope)) params.set("projectId", opts.projectId);
  return useQuery({
    queryKey: ["transactions", companyId, scopeKey(scope), "open-bills", partyId, opts.type ?? "purchase", opts.projectId ?? "", opts.excludePaymentId ?? ""],
    queryFn: () => api<OpenBill[]>(`${txBase(companyId, scope)}/open-bills?${params}`),
    enabled: !!partyId,
  });
}

/** Badge tone for a bill's payment status. */
export const BILL_STATUS_TONE: Record<BillPaymentStatus, "green" | "amber" | "red"> = { paid: "green", partly_paid: "amber", unpaid: "red" };

export interface Transaction {
  version: number;
  id: string;
  type: TransactionKind;
  /** Payments in and out: the payment number. */
  number: string | null;
  date: string;
  project: { id: string; name: string } | null;
  party: { id: string; name: string; type: PartyType; role?: { name: string } | null } | null;
  /** "Others": people not kept as parties (party is null). */
  otherParty: boolean;
  account: { id: string; name: string } | null;
  costCodeId: string | null;
  paymentMode: string | null;
  /** Payment in/out with a staff or worker party. */
  staffPaymentType: StaffPaymentType | null;
  /** Who paid when no company account moved: a staff/worker party's petty cash, or the payer of a party to party payment. */
  chargedTo?: { id: string; name: string; type: PartyType } | null;
  task?: { id: string; name: string } | null;
  /** The date on a cheque, which can be ahead of the entry's. */
  chequeDate?: string | null;
  /** Bills: when they are due. */
  dueDate?: string | null;
  /** Equipment expense: the days it was hired for. */
  periodFrom?: string | null;
  periodTo?: string | null;
  reference: string | null;
  notes: string | null;
  subtotal: number;
  gstRate: number;
  cgst: number;
  sgst: number;
  igst: number;
  interState: boolean;
  total: number;
  /** Sales invoice raised from a BOQ; changed there. */
  boqId?: string | null;
  /** Subcontractor bill raised from a work order; changed there. */
  workOrderId?: string | null;
  /** The machine an expense or purchase bill is for. */
  equipment?: { id: string; name: string; code: string } | null;
  writeOffKind?: WriteOffKind | null;
  approvalStatus: ApprovalState;
  /** Made in the Material section; changed or deleted there. */
  isMaterial?: boolean;
  extras?: { charges: number; discount: number; deduction: number; roundOff: number; paidAmount?: number; deductionNote?: string | null } | null;
  items: TransactionItem[];
  /** Purchase bills and sales invoices: what is paid against it and what is still due. */
  billPayment: BillPayment | null;
  /** Payments: the bills it settles. */
  settles: { billId: string; billType: BillType; reference: string | null; date: string; billTotal: number; amount: number }[];
  /**
   * Set when the person looking is on the other end of the payment: the type from their side. Whoever gives sees
   * a payment out, whoever receives sees a payment in.
   */
  myType?: "payment_in" | "payment_out" | null;
  /** Someone else's entry about their money: shown, but not theirs to change. */
  viewOnly?: boolean;
  createdById: string | null;
  createdByName: string | null;
  createdAt: string;
}

export interface TransactionRow extends Transaction {
  attachmentCount: number;
  /** Who the entry is waiting on, while pending. */
  waitingOn: string | null;
}

export interface TransactionDetail extends Transaction {
  attachments: FileDto[];
  /** Material purchase bill: the receipts (GRNs) it bills, with their delivery challans and site photos. */
  receipts?: ReceiptDoc[];
}

export interface TransactionSummary {
  moneyIn: number;
  moneyOut: number;
  net: number;
  purchases: number;
  sales: number;
  expenses: number;
  salaries?: number;
  inputGst: number;
  outputGst: number;
}

export interface TransactionFilters {
  type?: TransactionKind | "";
  from?: string;
  to?: string;
  /** Company Finance only: a project id, or "company" for office entries. */
  projectId?: string;
  status?: ApprovalState | "";
  partyId?: string;
  /** Category: the kind of party. */
  partyType?: PartyType | "";
  costCodeId?: string;
  /** The user who entered it. */
  createdById?: string;
  paymentMode?: string;
  accountId?: string;
}

export const EMPTY_FILTERS: TransactionFilters = { type: "", from: "", to: "", projectId: "", status: "", partyId: "", partyType: "", costCodeId: "", createdById: "", paymentMode: "", accountId: "" };

export function transactionQuery(filters: TransactionFilters) {
  const params = new URLSearchParams();
  for (const [k, v] of Object.entries(filters)) if (v) params.set(k, v);
  const s = params.toString();
  return s ? `?${s}` : "";
}

interface TransactionPage {
  items: TransactionRow[];
  summary: TransactionSummary | null;
  ownOnly: boolean;
}

const transactionList = (companyId: string, scope: TxScope, filters: TransactionFilters) => ({
  queryKey: ["transactions", companyId, scopeKey(scope), filters],
  path: `${txBase(companyId, scope)}${transactionQuery(filters)}`,
});

/** The list's first page, for loading it ahead of time. */
export function transactionsQuery(companyId: string, scope: TxScope, filters: TransactionFilters) {
  const { queryKey, path } = transactionList(companyId, scope, filters);
  return pagedQuery<TransactionPage>(queryKey, path);
}

export function useTransactions(scope: TxScope, filters: TransactionFilters) {
  return usePaged({
    ...transactionList(useCompanyId(), scope, filters),
    rows: (page: TransactionPage) => page.items,
    keep: true,
  });
}

export function useTransaction(scope: TxScope, id: string | null) {
  const companyId = useCompanyId();
  return useQuery({
    queryKey: ["transactions", companyId, scopeKey(scope), "detail", id],
    queryFn: () => api<TransactionDetail>(`${txBase(companyId, scope)}/${id}`),
    enabled: !!id,
    retry: false,
  });
}

/** The people who entered something here, for the "Entered by" filter. */
export function useEnteredBy(scope: TxScope, enabled: boolean) {
  const companyId = useCompanyId();
  return useQuery({
    queryKey: ["transactions", companyId, scopeKey(scope), "entered-by"],
    queryFn: () => api<{ id: string; name: string }[]>(`${txBase(companyId, scope)}/entered-by`),
    enabled,
    staleTime: 60_000,
  });
}

/** A bill, and the payments and notes of its party that settle it or still could. */
export interface SettlementOptions {
  bill: { id: string; version: number; type: BillType; approvalStatus: ApprovalState; total: number; retentionHeld: number };
  payments: {
    id: string; type: TransactionKind; number: string | null; date: string; reference: string | null; paymentMode: string | null; approvalStatus: ApprovalState; total: number;
    /** Of it on this bill now, and the most that can be: what no other bill uses. */
    amount: number;
    available: number;
    /** A note counts in full or not at all. */
    whole: boolean;
    /** A write-off: undone by deleting it. */
    locked: boolean;
  }[];
}
export function useSettlementOptions(scope: TxScope, billId: string) {
  const companyId = useCompanyId();
  return useQuery({
    queryKey: ["transactions", companyId, scopeKey(scope), "settlements", billId],
    queryFn: () => api<SettlementOptions>(`${txBase(companyId, scope)}/${billId}/settlements`),
    retry: false,
    // Always what is free now, never what was free when it was last opened.
    gcTime: 0,
  });
}

/** The number a new payment or note gets. */
export function useNextPaymentNumber(type: TransactionType, enabled: boolean) {
  const companyId = useCompanyId();
  return useQuery({
    queryKey: ["transactions", companyId, "next-number", type],
    queryFn: () => api<{ number: string }>(`/companies/${companyId}/finance/transactions/next-number?type=${type}`),
    enabled,
  });
}

/** After a money change: transactions, party balances/ledgers, project totals, Finance figures, and the stock and BOQ bills behind an entry. */
export function useInvalidateMoney() {
  const qc = useQueryClient();
  const companyId = useCompanyId();
  return () =>
    Promise.all([
      qc.invalidateQueries({ queryKey: ["transactions", companyId] }),
      qc.invalidateQueries({ queryKey: ["parties", companyId] }),
      qc.invalidateQueries({ queryKey: ["projects", companyId] }),
      qc.invalidateQueries({ queryKey: ["finance", companyId] }),
      qc.invalidateQueries({ queryKey: ["approvals", companyId] }),
      qc.invalidateQueries({ queryKey: ["materials", companyId] }),
      qc.invalidateQueries({ queryKey: ["boq", companyId] }),
    ]);
}

/** The type as it reads to the person looking. */
export const shownType = (t: Pick<Transaction, "type" | "myType">): TransactionKind => t.myType ?? t.type;

/** What the entry is called for the person looking: "Material purchase", "Equipment expense", "Payment in", ... */
export const entryLabel = (t: Pick<Transaction, "type" | "myType" | "isMaterial" | "workOrderId" | "equipment">) => transactionLabel({ ...t, type: shownType(t) });

/** Entries posted by Payroll: shown everywhere, edited only in Payroll. */
export const isSystemType = (t: TransactionKind) => (SYSTEM_TRANSACTION_TYPES as readonly string[]).includes(t);

/** Changed or removed as a whole, never edited. */
export const isWriteOff = (t: TransactionKind) => (WRITE_OFF_TYPES as readonly string[]).includes(t);

/** Money moving in reads green; money out stays in text ink (paying is normal, not an error). Bills don't move money. */
export function amountTone(t: TransactionKind) {
  if (t === "payment_in" || t === "material_return") return "text-money-in";
  if (t === "payment_out" || t === "expense" || t === "salary" || t === "salary_advance") return "text-text";
  return "text-text-2";
}

/** Badge tone per type: money in green, money out red, bills amber/blue. */
export const TYPE_TONE: Record<TransactionKind, "green" | "red" | "amber" | "blue" | "neutral"> = {
  payment_in: "green",
  payment_out: "red",
  expense: "red",
  purchase: "amber",
  sales_invoice: "blue",
  salary: "neutral",
  salary_advance: "neutral",
  material_return: "green",
  material_transfer: "neutral",
  debit_note: "green",
  credit_note: "amber",
  party_payment: "blue",
  write_off_payable: "neutral",
  write_off_receivable: "neutral",
};

export const NEW_TITLES: Record<TransactionType, string> = {
  payment_in: "Payment in",
  payment_out: "Payment out",
  purchase: "Other expense",
  expense: "Site expense",
  sales_invoice: "New sales invoice",
  debit_note: "New debit note",
  credit_note: "New credit note",
  party_payment: "Party to party",
};
