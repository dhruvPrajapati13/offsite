"use client";

import { queryOptions, useQuery } from "@tanstack/react-query";
import type { BoqDetail, BoqInvoiceDetail, BoqInvoiceRow, BoqListRow, ProformaKind, ProformaRow, ProjectBudgetView } from "@offsite/shared";
import { api } from "@/lib/api";
import { useCompanyId } from "@/lib/company";
import type { FileDto } from "@/features/site/attachments";
import { useInvalidateMoney } from "@/features/transactions/api";

export const boqBase = (companyId: string, projectId: string) => `/companies/${companyId}/projects/${projectId}/boqs`;

export const boqsQuery = (companyId: string, projectId: string) =>
  queryOptions({ queryKey: ["boq", companyId, projectId, "list"], queryFn: () => api<BoqListRow[]>(boqBase(companyId, projectId)) });

export const useBoqs = (projectId: string) => useQuery(boqsQuery(useCompanyId(), projectId));

export function useBoq(projectId: string, boqId: string) {
  const companyId = useCompanyId();
  return useQuery({ queryKey: ["boq", companyId, projectId, boqId], queryFn: () => api<BoqDetail>(`${boqBase(companyId, projectId)}/${boqId}`), retry: false });
}

export function useBoqBills(projectId: string, boqId: string) {
  const companyId = useCompanyId();
  return useQuery({
    queryKey: ["boq", companyId, projectId, boqId, "bills"],
    queryFn: () => api<{ invoices: BoqInvoiceRow[]; proformas: ProformaRow[] }>(`${boqBase(companyId, projectId)}/${boqId}/invoices`),
  });
}

/** A bill as shown and printed. A proforma has no approval, payments or number of its own series. */
export type Bill = BoqInvoiceDetail & { status?: ProformaRow["status"]; invoiceId?: string | null; attachments?: FileDto[] };

export function useBill(projectId: string, boqId: string, billId: string | null, proforma: boolean) {
  const companyId = useCompanyId();
  return useQuery({
    queryKey: ["boq", companyId, projectId, boqId, proforma ? "proforma" : "invoice", billId],
    queryFn: () => api<Bill>(`${boqBase(companyId, projectId)}/${boqId}/${proforma ? "proformas" : "invoices"}/${billId}`),
    enabled: !!billId,
    retry: false,
  });
}

export interface Measurement {
  id: string;
  date: string;
  quantity: number;
  note: string | null;
  by: string | null;
}
export function useMeasurements(projectId: string, boqId: string, itemId: string) {
  const companyId = useCompanyId();
  return useQuery({
    queryKey: ["boq", companyId, projectId, boqId, "measurements", itemId],
    queryFn: () => api<Measurement[]>(`${boqBase(companyId, projectId)}/${boqId}/items/${itemId}/measurements`),
  });
}

export function useBudget(projectId: string) {
  const companyId = useCompanyId();
  return useQuery({ queryKey: ["boq", companyId, projectId, "budget"], queryFn: () => api<ProjectBudgetView>(`/companies/${companyId}/projects/${projectId}/budget`) });
}

/** A project's proforma invoices, from its BOQs or typed line by line. */
export const proformasBase = (companyId: string, projectId: string) => `/companies/${companyId}/projects/${projectId}/proformas`;

export function useProformas(filters: { status?: string; projectId?: string }, projectId?: string) {
  const companyId = useCompanyId();
  const q = new URLSearchParams(Object.entries(filters).filter(([, v]) => v) as [string, string][]);
  return useQuery({
    queryKey: ["boq", companyId, "proformas", projectId ?? "company", filters],
    queryFn: () => api<ProformaRow[]>(`${projectId ? proformasBase(companyId, projectId) : `/companies/${companyId}/finance/proformas`}?${q}`),
  });
}

export type ProformaDetail = Omit<BoqInvoiceDetail, "kind"> & { kind: ProformaKind; number: string; status: ProformaRow["status"]; boqId: string | null; invoiceId: string | null; invoiceNumber: string | null; gstRate?: number };

export function useProforma(projectId: string, id: string) {
  const companyId = useCompanyId();
  return useQuery({ queryKey: ["boq", companyId, "proformas", projectId, "detail", id], queryFn: () => api<ProformaDetail>(`${proformasBase(companyId, projectId)}/${id}`), retry: false });
}

/** A BOQ change moves its figures, and bills move the project's money. */
export function useInvalidateBoq() {
  return useInvalidateMoney();
}
