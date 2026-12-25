"use client";

import { useQuery, useQueryClient } from "@tanstack/react-query";
import type { PurchaseOrderDetail, PurchaseOrderRow, WorkBillView, WorkOrderDetail, WorkOrderRow } from "@offsite/shared";
import { api } from "@/lib/api";
import { useCompanyId } from "@/lib/company";
import type { FileDto } from "@/features/site/attachments";
import { useInvalidateMaterials } from "@/features/materials/api";

type Kind = "purchase-orders" | "work-orders";
export type PurchaseOrder = PurchaseOrderDetail & { attachments: FileDto[] };
export type WorkBill = WorkBillView & { attachments: FileDto[] };
export type WorkOrder = Omit<WorkOrderDetail, "bills"> & { bills: WorkBill[]; attachments: FileDto[]; canMeasure: boolean };

export const ordersBase = (companyId: string, projectId: string, kind: Kind) => `/companies/${companyId}/projects/${projectId}/${kind}`;

function useOrders<T>(projectId: string, kind: Kind, id = "", enabled = true) {
  const companyId = useCompanyId();
  return useQuery({
    queryKey: ["orders", companyId, projectId, kind, id],
    queryFn: () => api<T>(`${ordersBase(companyId, projectId, kind)}${id && `/${id}`}`),
    enabled,
    retry: !id,
  });
}
export const usePurchaseOrders = (projectId: string) => useOrders<PurchaseOrderRow[]>(projectId, "purchase-orders");
export const usePurchaseOrder = (projectId: string, id: string) => useOrders<PurchaseOrder>(projectId, "purchase-orders", id);
export const useWorkOrders = (projectId: string, enabled = true) => useOrders<WorkOrderRow[]>(projectId, "work-orders", "", enabled);
export const useWorkOrder = (projectId: string, id: string) => useOrders<WorkOrder>(projectId, "work-orders", id);

/** An order moves what is still to receive, and its bills move the project's money. */
export function useInvalidateOrders() {
  const qc = useQueryClient();
  const companyId = useCompanyId();
  const materials = useInvalidateMaterials();
  return () =>
    Promise.all([
      qc.invalidateQueries({ queryKey: ["orders", companyId] }),
      qc.invalidateQueries({ queryKey: ["projects", companyId] }),
      qc.invalidateQueries({ queryKey: ["boq", companyId] }),
      materials(),
    ]);
}
