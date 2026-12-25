"use client";

import { useQuery, useQueryClient } from "@tanstack/react-query";
import type { EquipmentDetail, EquipmentRow } from "@offsite/shared";
import { api } from "@/lib/api";
import { useCompanyId, usePermission } from "@/lib/company";
import type { FileDto } from "@/features/site/attachments";

export type Equipment = Omit<EquipmentDetail, "documents"> & { documents: (Omit<EquipmentDetail["documents"][number], "attachments"> & { attachments: FileDto[] })[] };

export const equipmentBase = (companyId: string) => `/companies/${companyId}/equipment`;

/** The register, or what is on one project. */
export function useEquipment(opts: { projectId?: string; active?: boolean } = {}, enabled = true) {
  const companyId = useCompanyId();
  const canView = usePermission("equipment");
  const params = new URLSearchParams();
  if (opts.projectId) params.set("projectId", opts.projectId);
  if (opts.active !== undefined) params.set("active", String(opts.active));
  return useQuery({
    queryKey: ["equipment", companyId, "list", params.toString()],
    queryFn: () => api<EquipmentRow[]>(`${equipmentBase(companyId)}?${params}`),
    enabled: enabled && canView,
  });
}

export function useEquipmentDetail(id: string | null) {
  const companyId = useCompanyId();
  return useQuery({ queryKey: ["equipment", companyId, "detail", id], queryFn: () => api<Equipment>(`${equipmentBase(companyId)}/${id}`), enabled: !!id, retry: false });
}

export function useInvalidateEquipment() {
  const qc = useQueryClient();
  const companyId = useCompanyId();
  return () => qc.invalidateQueries({ queryKey: ["equipment", companyId] });
}
