"use client";

import { useQuery, useQueryClient } from "@tanstack/react-query";
import type { PayLine, TemplateComponents } from "@offsite/shared";
import { api } from "@/lib/api";
import { useCompanyId } from "@/lib/company";

export type RunStatus = "draft" | "pending_approval" | "approved" | "paid";

export interface PayrollRunRow {
  id: string;
  month: string;
  monthLabel: string;
  status: RunStatus;
  people: number;
  totalGross: number;
  totalDeductions: number;
  totalNet: number;
  approvedAt: string | null;
  paidAt: string | null;
  createdAt: string;
}

export interface PayrollItem {
  id: string;
  memberId: string;
  name: string;
  designation: string | null;
  wageType: "monthly" | "daily";
  rate: number;
  daysInMonth: number;
  presentDays: number;
  halfDays: number;
  paidLeaveDays: number;
  unpaidLeaveDays: number;
  absentDays: number;
  weekOffDays: number;
  holidayDays: number;
  payableDays: number;
  overtimeHours: number;
  overtimePay: number;
  earnings: PayLine[];
  deductions: PayLine[];
  gross: number;
  totalDeductions: number;
  advanceRecovery: number;
  tds: number;
  adjustment: number;
  net: number;
  note: string | null;
}

export interface PayrollRunDetail extends PayrollRunRow {
  notes: string | null;
  account: { id: string; name: string } | null;
  items: PayrollItem[];
}

export interface SalaryTemplate {
  id: string;
  name: string;
  isDefault: boolean;
  components: TemplateComponents;
  memberCount: number;
}

export interface StaffPay {
  memberId: string;
  name: string;
  email: string;
  roleName: string;
  designation: string | null;
  wageType: "monthly" | "daily";
  monthlySalary: number | null;
  dailyRate: number | null;
  overtimeRate: number;
  salaryTemplate: { id: string; name: string } | null;
  bankName: string | null;
  bankAccount: string | null;
  ifsc: string | null;
  pan: string | null;
  uan: string | null;
  esiNumber: string | null;
  configured: boolean;
  advanceOutstanding: number;
}

export interface Advance {
  id: string;
  memberId: string;
  name: string;
  date: string;
  amount: number;
  monthlyRecovery: number;
  recovered: number;
  outstanding: number;
  note: string | null;
  account: string | null;
}

export interface ContractorRow {
  partyId: string;
  partyName: string;
  projectId: string;
  projectName: string;
  workers: number;
  manDays: number;
  wages: number;
  settledManDays: number;
  settledWages: number;
}

export interface Settlement {
  id: string;
  partyName: string;
  projectId: string;
  projectName: string;
  from: string;
  to: string;
  manDays: number;
  amount: number;
  transactionId: string;
  billStatus: "approved" | "pending" | "rejected" | "deleted";
  createdAt: string;
}

export interface Payslip extends Omit<PayrollItem, "name" | "designation"> {
  month: string;
  monthLabel: string;
  runStatus: RunStatus;
  paidAt: string | null;
  employee: {
    name: string;
    email: string;
    designation: string | null;
    department: string | null;
    branch: string | null;
    joiningDate: string | null;
    bankName: string | null;
    bankAccount: string | null;
    ifsc: string | null;
    pan: string | null;
    uan: string | null;
    esiNumber: string | null;
  };
  company: { name: string; address: string | null; gstin: string | null; logoUrl: string | null };
}

export interface MyPayslip {
  id: string;
  month: string;
  monthLabel: string;
  status: RunStatus;
  paidAt: string | null;
  net: number;
  gross: number;
}

export const RUN_STATUS: Record<RunStatus, { label: string; tone: "neutral" | "amber" | "blue" | "green" }> = {
  draft: { label: "Draft", tone: "neutral" },
  pending_approval: { label: "Awaiting approval", tone: "amber" },
  approved: { label: "Approved, to pay", tone: "blue" },
  paid: { label: "Paid", tone: "green" },
};

function usePayrollQuery<T>(key: unknown[], path: string, enabled = true) {
  const companyId = useCompanyId();
  return useQuery({
    queryKey: ["payroll", companyId, ...key],
    queryFn: () => api<T>(`/companies/${companyId}/payroll${path}`),
    enabled,
  });
}

export const useRuns = () => usePayrollQuery<PayrollRunRow[]>(["runs"], "/runs");
export const useRun = (runId: string) => usePayrollQuery<PayrollRunDetail>(["runs", runId], `/runs/${runId}`);
export const useTemplates = () => usePayrollQuery<SalaryTemplate[]>(["templates"], "/templates");
export const useStaffPay = () => usePayrollQuery<StaffPay[]>(["staff"], "/staff");
export const useAdvances = () => usePayrollQuery<Advance[]>(["advances"], "/advances");
export const usePayrollAccounts = () => usePayrollQuery<{ id: string; name: string; type: "cash" | "bank" }[]>(["accounts"], "/accounts");
export const useContractors = (from: string, to: string, enabled: boolean) =>
  usePayrollQuery<ContractorRow[]>(["contractors", from, to], `/contractors?from=${from}&to=${to}`, enabled);
export const useSettlements = () => usePayrollQuery<Settlement[]>(["settlements"], "/contractors/settlements");
export const usePayslip = (itemId: string) => usePayrollQuery<Payslip>(["payslip", itemId], `/items/${itemId}`);
export const useMyPayslips = () => usePayrollQuery<MyPayslip[]>(["me", "payslips"], "/me/payslips");

/** Refreshes every payroll query, plus approvals (runs go through approval), projects and finance (pay posts money). */
export function useInvalidatePayroll() {
  const qc = useQueryClient();
  const companyId = useCompanyId();
  return () =>
    Promise.all([
      qc.invalidateQueries({ queryKey: ["payroll", companyId] }),
      qc.invalidateQueries({ queryKey: ["approvals", companyId] }),
      qc.invalidateQueries({ queryKey: ["projects", companyId] }),
      qc.invalidateQueries({ queryKey: ["finance", companyId] }),
    ]);
}

/** "2026-11" for the month before the given date. */
export function previousMonth(d = new Date()) {
  const p = new Date(d.getFullYear(), d.getMonth() - 1, 1);
  return `${p.getFullYear()}-${String(p.getMonth() + 1).padStart(2, "0")}`;
}

export function currentMonth(d = new Date()) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
}

export function localIso(d = new Date()) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}
