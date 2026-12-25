"use client";

import { useQuery, useQueryClient } from "@tanstack/react-query";
import type { BoqDetail, BoqInvoiceDetail, BoqInvoiceRow, BoqListRow, ProformaRow, ProjectBudgetView } from "@offsite/shared";
import { api } from "@/lib/api";
import { useCompanyId } from "@/lib/company";
import type { FileDto } from "@/features/site/attachments";
import { useInvalidateMoney } from "@/features/transactions/api";

export const boqBase = (companyId: string, projectId: string) => `/companies/${companyId}/projects/${projectId}/boqs`;

export function useBoqs(projectId: string) {
  const companyId = useCompanyId();
  return useQuery({ queryKey: ["boq", companyId, projectId, "list"], queryFn: () => api<BoqListRow[]>(boqBase(companyId, projectId)) });
}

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

/** A BOQ change moves its figures, and bills move the project's money. */
export function useInvalidateBoq() {
  const qc = useQueryClient();
  const companyId = useCompanyId();
  const money = useInvalidateMoney();
  return () => Promise.all([qc.invalidateQueries({ queryKey: ["boq", companyId] }), money()]);
}
