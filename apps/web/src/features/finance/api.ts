"use client";

import { useQuery, useQueryClient } from "@tanstack/react-query";
import type { AccountType, BillPaymentStatus, PartyStatus, PartyType, PaymentRequestKind, PaymentRequestStatus, requestApproval, requestSettlement, StaffPaymentType, TransactionKind } from "@offsite/shared";
import { api } from "@/lib/api";
import { usePaged } from "@/lib/use-paged";
import { useCompany, useCompanyId, usePermission, useProjectFinanceOnly } from "@/lib/company";
import type { FileDto } from "@/features/site/attachments";

export interface AccountRow {
  version: number;
  id: string;
  name: string;
  type: AccountType;
  bankName: string | null;
  accountNumber: string | null;
  ifsc: string | null;
  holderName: string | null;
  bankAddress: string | null;
  iban: string | null;
  upiId: string | null;
  /** How far below zero the bank lets it go; null: none agreed. */
  overdraftLimit: number | null;
  openingBalance: number;
  moneyIn: number;
  moneyOut: number;
  balance: number;
  /** Past its overdraft limit by this much; 0 when it isn't. */
  overLimit: number;
}

export interface StatementEntry {
  id: string;
  kind: "transaction" | "transfer";
  date: string;
  description: string;
  projectName: string | null;
  reference: string | null;
  moneyIn: number;
  moneyOut: number;
  balance: number;
}

export interface Statement {
  account: { id: string; name: string; type: AccountType };
  from: string | null;
  to: string | null;
  openingBalance: number;
  closingBalance: number;
  totalIn: number;
  totalOut: number;
  entries: StatementEntry[];
}

export interface TransferRow {
  id: string;
  date: string;
  amount: number;
  from: { id: string; name: string };
  to: { id: string; name: string };
  reference: string | null;
  notes: string | null;
  createdByName: string | null;
}

export interface FinanceOverview {
  accounts: { id: string; name: string; type: AccountType; balance: number; overLimit: number }[];
  cash: number;
  bank: number;
  cashAndBank: number;
  receivables: number;
  payables: number;
  netPosition: number;
  thisMonth: { moneyIn: number; moneyOut: number; since: string };
  months: { month: string; moneyIn: number; moneyOut: number }[];
  paymentRequests: { pendingCount: number; pendingAmount: number; toPayCount: number; toPayAmount: number };
  transactionsAwaitingApproval: number;
}

export interface CompanyParty {
  id: string;
  type: PartyType;
  code: string | null;
  active: boolean;
  name: string;
  phone: string | null;
  email: string | null;
  gstin: string | null;
  address: string | null;
  openingBalance: number;
  /** Staff parties: their role in the company. */
  role: { id: string; name: string } | null;
  /** Staff and workers: the login they're linked to. */
  member: { id: string; name: string } | null;
  projectCount: number;
  billed: number;
  paid: number;
  /** Staff and workers: spent out of the petty cash they hold. */
  spent: number;
  /** Positive: they owe the company (or hold an advance); negative: the company owes them. */
  balance: number;
  status: PartyStatus;
}

export type LedgerCategory = "received" | "paid" | "purchase" | "expense" | "sales" | "other";

export interface LedgerEntry {
  id: string;
  date: string;
  type: TransactionKind;
  /** What the entry is called: "Equipment expense", "Material sale", ... */
  label: string;
  category: LedgerCategory;
  /** "Who → whom" for payments, or what the entry is. */
  title: string;
  project: { id: string; name: string } | null;
  reference: string | null;
  notes: string | null;
  total: number;
  approvalStatus: "approved" | "pending" | "rejected";
  staffPaymentType: StaffPaymentType | null;
  /** Payments: the payment number. */
  number: string | null;
  /** Bills: what is settled. Spending from petty cash: what the cash they were given covers (unpaid: out of their pocket). */
  billStatus: BillPaymentStatus | null;
  paymentMode: string | null;
  createdByName: string | null;
}

export interface StaffBalances {
  pettyCash: number;
  salary: number;
  given: number;
  returned: number;
  spent: number;
}

export interface CompanyLedger {
  party: {
    id: string;
    name: string;
    type: PartyType;
    role: { id: string; name: string } | null;
    phone: string | null;
    email: string | null;
    gstin: string | null;
    address: string | null;
    openingBalance: number;
    member: { id: string; name: string } | null;
  };
  balance: number;
  status: PartyStatus;
  /** Staff and worker parties: petty cash with them (given − returned − spent) and salary paid. */
  staff: StaffBalances | null;
  tabs: { key: LedgerCategory; label: string; count: number; total: number }[];
  /** Newest first. Pending entries are listed; balances count approved entries only. */
  entries: LedgerEntry[];
}

export interface MyPettyCash {
  accounts: {
    party: CompanyLedger["party"];
    pettyCash: number;
    given: number;
    returned: number;
    spent: number;
    entries: LedgerEntry[];
  }[];
}

export interface PaymentRequestRow {
  id: string;
  number: string;
  kind: PaymentRequestKind;
  /** The bill, order or BOQ it was raised against. */
  source: { type: "bill" | "order" | "work_order" | "boq"; id: string; label: string } | null;
  /** Agreed to, and paid: two separate questions. */
  approval: ReturnType<typeof requestApproval>;
  settlement: ReturnType<typeof requestSettlement>;
  paymentMode: string | null;
  account: { id: string; name: string } | null;
  notes: string | null;
  amount: number;
  purpose: string;
  status: PaymentRequestStatus;
  project: { id: string; name: string } | null;
  party: { id: string; name: string; type: PartyType; role?: { name: string } | null } | null;
  /** "Others": people not kept as parties. */
  otherParty: boolean;
  neededBy: string | null;
  requestedById: string;
  requestedByName: string;
  transactionId: string | null;
  paidAt: string | null;
  createdAt: string;
  waitingOn: string | null;
}

export interface PaymentRequestDetail extends PaymentRequestRow {
  /** What its bill still has due, which may be less than was asked for. */
  billDue: number | null;
  attachments: FileDto[];
}

const base = (companyId: string) => `/companies/${companyId}/finance`;

/** Projects the member can open, for "which project" pickers (archived ones left out). */
export function useProjectOptions(enabled = true, forFinance = false) {
  const company = useCompany();
  const scoped = useProjectFinanceOnly();
  const companyId = useCompanyId();
  return useQuery({
    queryKey: ["projects", companyId, "options"],
    queryFn: async () =>
      (await api<{ items: { id: string; name: string; city: string | null }[] }>(`/companies/${companyId}/projects?pageSize=200`)).items.map((p) => ({ id: p.id, name: p.name, city: p.city })),
    enabled,
    select: (rows) => forFinance && scoped
      ? rows.filter((p) => company?.projectSections?.[p.id]?.includes("transaction") ?? true)
      : rows,
    staleTime: 60_000,
  });
}

export function useAccounts() {
  const companyId = useCompanyId();
  return useQuery({ queryKey: ["finance", companyId, "accounts"], queryFn: () => api<AccountRow[]>(`${base(companyId)}/accounts`) });
}

/** Account names for "paid from" pickers. Works for members who can enter money but not see balances. */
export function useAccountOptions() {
  const companyId = useCompanyId();
  const canCreate = usePermission("finance", "create");
  return useQuery({
    queryKey: ["finance", companyId, "account-options"],
    queryFn: () => api<{ id: string; name: string; type: AccountType }[]>(`${base(companyId)}/accounts/options`),
    enabled: canCreate,
    staleTime: 60_000,
  });
}

export function useStatement(accountId: string | null, range: { from: string; to: string }) {
  const companyId = useCompanyId();
  const q = new URLSearchParams();
  if (range.from) q.set("from", range.from);
  if (range.to) q.set("to", range.to);
  return useQuery({
    queryKey: ["finance", companyId, "statement", accountId, range],
    queryFn: () => api<Statement>(`${base(companyId)}/accounts/${accountId}/statement?${q}`),
    enabled: !!accountId,
  });
}

export function useTransfers() {
  const companyId = useCompanyId();
  return useQuery({ queryKey: ["finance", companyId, "transfers"], queryFn: () => api<TransferRow[]>(`${base(companyId)}/transfers`) });
}

export function useFinanceOverview() {
  const companyId = useCompanyId();
  return useQuery({ queryKey: ["finance", companyId, "overview"], queryFn: () => api<FinanceOverview>(`${base(companyId)}/overview`) });
}

export function useCompanyParties() {
  const companyId = useCompanyId();
  return useQuery({ queryKey: ["parties", companyId, "company-totals"], queryFn: () => api<CompanyParty[]>(`${base(companyId)}/parties`) });
}

export function useCompanyLedger(partyId: string | null) {
  const companyId = useCompanyId();
  return useQuery({
    queryKey: ["parties", companyId, "company-ledger", partyId],
    queryFn: () => api<CompanyLedger>(`${base(companyId)}/parties/${partyId}/ledger`),
    enabled: !!partyId,
  });
}

/** The signed-in member's own petty cash (staff/worker parties linked to them by mobile number). */
export function useMyPettyCash(enabled = true) {
  const companyId = useCompanyId();
  return useQuery({ queryKey: ["parties", companyId, "my-petty-cash"], queryFn: () => api<MyPettyCash>(`${base(companyId)}/my-petty-cash`), enabled });
}

export function usePettyCashOptions(enabled: boolean) {
  const companyId = useCompanyId();
  return useQuery({
    queryKey: ["parties", companyId, "petty-cash-options"],
    queryFn: () => api<{ id: string; name: string; pettyCash: number }[]>(`${base(companyId)}/my-petty-cash/options`),
    enabled,
  });
}

/** Company Finance lists every request; a project lists its own, for people who can't open company Finance too. */
export const paymentRequestsBase = (companyId: string, projectId?: string) =>
  projectId ? `/companies/${companyId}/projects/${projectId}/payment-requests` : `${base(companyId)}/payment-requests`;

export interface PaymentRequestFilters {
  status: string;
  kind: string;
  partyId: string;
  /** Company Finance only. */
  projectId: string;
}
export const requestQuery = (filters: PaymentRequestFilters) => new URLSearchParams(Object.entries(filters).filter(([, v]) => v));

export function usePaymentRequests(filters: PaymentRequestFilters, projectId?: string) {
  const companyId = useCompanyId();
  const q = requestQuery(filters);
  return usePaged({
    queryKey: ["finance", companyId, "payment-requests", projectId ?? "company", filters],
    path: `${paymentRequestsBase(companyId, projectId)}?${q}`,
    rows: (page: { items: PaymentRequestRow[]; totals: { pending: number; toPay: number; paid: number }; ownOnly: boolean }) => page.items,
  });
}

export function usePaymentRequest(id: string | null, projectId?: string) {
  const companyId = useCompanyId();
  return useQuery({
    queryKey: ["finance", companyId, "payment-requests", "detail", projectId ?? "company", id],
    queryFn: () => api<PaymentRequestDetail>(`${paymentRequestsBase(companyId, projectId)}/${id}`),
    enabled: !!id,
    retry: false,
  });
}

/** Refreshes every Finance figure (accounts, overview, requests) and the money lists that feed them. */
export function useInvalidateFinance() {
  const qc = useQueryClient();
  const companyId = useCompanyId();
  return () =>
    Promise.all([
      qc.invalidateQueries({ queryKey: ["finance", companyId] }),
      qc.invalidateQueries({ queryKey: ["transactions", companyId] }),
      qc.invalidateQueries({ queryKey: ["parties", companyId] }),
      qc.invalidateQueries({ queryKey: ["projects", companyId] }),
      qc.invalidateQueries({ queryKey: ["approvals", companyId] }),
    ]);
}

/** "2026-11" → "Nov 2026" */
export function monthLabel(ym: string, short = false) {
  const [y, m] = ym.split("-").map(Number);
  return new Intl.DateTimeFormat("en-IN", { month: "short", ...(short ? {} : { year: "numeric" }), timeZone: "UTC" }).format(new Date(Date.UTC(y, m - 1, 1)));
}
