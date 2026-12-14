"use client";

import { useQuery, useQueryClient } from "@tanstack/react-query";
import type { AccountType, PartyType, PaymentRequestStatus, StaffPaymentType, TransactionKind } from "@offsite/shared";
import { api } from "@/lib/api";
import { useCompanyId, usePermission } from "@/lib/company";
import type { FileDto } from "@/features/site/attachments";

export interface AccountRow {
  id: string;
  name: string;
  type: AccountType;
  bankName: string | null;
  accountNumber: string | null;
  ifsc: string | null;
  openingBalance: number;
  moneyIn: number;
  moneyOut: number;
  balance: number;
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
  accounts: { id: string; name: string; type: AccountType; balance: number }[];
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
  name: string;
  phone: string | null;
  email: string | null;
  gstin: string | null;
  address: string | null;
  projectCount: number;
  billed: number;
  paid: number;
  balance: number;
}

export interface CompanyLedger {
  party: { id: string; name: string; type: PartyType };
  balance: number;
  entries: {
    id: string;
    date: string;
    type: TransactionKind;
    project: { id: string; name: string } | null;
    reference: string | null;
    total: number;
    debit: number;
    credit: number;
    balance: number;
    staffPaymentType: StaffPaymentType | null;
  }[];
  /** Staff and worker parties: petty cash with them, and salary paid (payments out less money returned). */
  staff: { pettyCash: number; salary: number } | null;
}

export interface PaymentRequestRow {
  id: string;
  amount: number;
  purpose: string;
  status: PaymentRequestStatus;
  project: { id: string; name: string } | null;
  party: { id: string; name: string; type: PartyType } | null;
  costCode: { id: string; code: string; name: string } | null;
  neededBy: string | null;
  requestedById: string;
  requestedByName: string;
  transactionId: string | null;
  paidAt: string | null;
  createdAt: string;
  waitingOn: string | null;
}

export interface PaymentRequestDetail extends PaymentRequestRow {
  attachments: FileDto[];
}

const base = (companyId: string) => `/companies/${companyId}/finance`;

/** Projects the member can open, for "which project" pickers (archived ones left out). */
export function useProjectOptions(enabled = true) {
  const companyId = useCompanyId();
  return useQuery({
    queryKey: ["projects", companyId, "options"],
    queryFn: async () =>
      (await api<{ items: { id: string; name: string }[] }>(`/companies/${companyId}/projects?pageSize=200`)).items.map((p) => ({ id: p.id, name: p.name })),
    enabled,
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

export function usePaymentRequests(filters: { status?: string; projectId?: string }) {
  const companyId = useCompanyId();
  const q = new URLSearchParams();
  if (filters.status) q.set("status", filters.status);
  if (filters.projectId) q.set("projectId", filters.projectId);
  return useQuery({
    queryKey: ["finance", companyId, "payment-requests", filters],
    queryFn: () =>
      api<{ items: PaymentRequestRow[]; totals: { pending: number; toPay: number; paid: number }; ownOnly: boolean }>(
        `${base(companyId)}/payment-requests?${q}`,
      ),
  });
}

export function usePaymentRequest(id: string | null) {
  const companyId = useCompanyId();
  return useQuery({
    queryKey: ["finance", companyId, "payment-requests", "detail", id],
    queryFn: () => api<PaymentRequestDetail>(`${base(companyId)}/payment-requests/${id}`),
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
