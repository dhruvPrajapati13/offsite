"use client";

import { queryOptions, useQuery, useQueryClient } from "@tanstack/react-query";
import type { MaterialEntryType, MaterialRequestStatus, MaterialView, RequestTab } from "@offsite/shared";
import { api } from "@/lib/api";
import { usePaged } from "@/lib/use-paged";
import { useCompanyId } from "@/lib/company";
import type { FileDto } from "@/features/site/attachments";
import type { ApprovalRequestView } from "@offsite/shared";

export type { MaterialView };

export interface MaterialCategory {
  id: string;
  name: string;
  materialCount: number;
}

export interface ProjectMaterialRow {
  material: MaterialView;
  estimated: number;
  received: number;
  stockOut: number;
  stock: number;
}

export interface ProjectMaterials {
  groups: { category: { id: string; name: string } | null; items: ProjectMaterialRow[] }[];
  counts: { pendingReceive: number; pendingRequests: number };
}

export interface MaterialHistoryEntry {
  id: string;
  lineId: string;
  type: MaterialEntryType;
  number: string | null;
  date: string;
  counterpart: string | null;
  quantity: number;
  defectQty: number;
}

export interface MaterialDetail {
  material: MaterialView;
  estimated: number;
  stockIn: number;
  stockOut: number;
  stock: number;
  entries: MaterialHistoryEntry[];
}

export interface RequestRow {
  lineId: string;
  requestId: string;
  number: string;
  date: string;
  material: { id: string; name: string; unit: string; category: { id: string; name: string } | null };
  quantity: number;
  specs: string | null;
  received: number;
  fullyReceived: boolean;
  inStock: number;
  status: MaterialRequestStatus;
  requestedBy: string;
  orderedAt: string | null;
  orderedParty: { id: string; name: string } | null;
  approvalRequestId: string | null;
  canDecide: boolean;
  /** Quantity on approved or pending purchase orders. */
  ordered: number;
  orders: { id: string; number: string }[];
}

export interface RequestDetail {
  id: string;
  number: string;
  date: string;
  notes: string | null;
  status: MaterialRequestStatus;
  requestedBy: string;
  createdAt: string;
  decidedBy: string | null;
  decidedAt: string | null;
  decisionComment: string | null;
  canDecide: boolean;
  approval: ApprovalRequestView | null;
  attachments: FileDto[];
  lines: { id: string; material: { id: string; name: string; unit: string }; quantity: number; specs: string | null; received: number; orderedAt: string | null; ordered: number; orders: { id: string; number: string }[] }[];
}

export interface EntryLine {
  id: string;
  material: { id: string; name: string; unit: string };
  quantity: number;
  defectQty: number;
  rate: number | null;
  gstRate: number;
  discount: number;
  amount: number | null;
  specs: string | null;
  request: { lineId: string; id: string; number: string } | null;
  order: { id: string; number: string } | null;
  billed: boolean;
}

export interface Entry {
  id: string;
  type: MaterialEntryType;
  number: string | null;
  date: string;
  party: { id: string; name: string } | null;
  toProject: { id: string; name: string } | null;
  fromProject: { id: string; name: string } | null;
  task: { id: string; name: string } | null;
  counterpart: string | null;
  /** Typed by hand on older entries. */
  equipment: string | null;
  machine: { id: string; name: string; code: string } | null;
  /** The subcontract the material was issued to. */
  workOrder: { id: string; number: string; title: string; party: string } | null;
  deliveryChallan: string | null;
  vehicleNo: string | null;
  eWayBillNo: string | null;
  reference: string | null;
  notes: string | null;
  charges: number;
  billId: string | null;
  transactionId: string | null;
  createdByName: string | null;
  createdAt: string;
  lines: EntryLine[];
}

export interface EntryDetail extends Entry {
  costCode: { id: string; code: string; name: string } | null;
  attachments: FileDto[];
  receivedOn: string | null;
}

export interface PendingReceive {
  transfers: { entryId: string; number: string | null; date: string; fromProject: { id: string; name: string }; vehicleNo: string | null; lines: { material: { id: string; name: string; unit: string }; quantity: number }[] }[];
  requestItems: {
    vendor: { id: string; name: string } | null;
    lines: { lineId: string; requestId: string; number: string; date: string; material: { id: string; name: string; unit: string }; quantity: number; received: number; remaining: number; orderedAt: string | null }[];
  }[];
  /** Approved purchase orders with something still to arrive. */
  orders: {
    id: string;
    number: string;
    date: string;
    deliveryDate: string | null;
    vendor: { id: string; name: string };
    lines: { lineId: string; material: { id: string; name: string; unit: string }; specs: string | null; quantity: number; received: number; remaining: number }[];
  }[];
}

export interface UnbilledVendor {
  party: { id: string; name: string };
  count: number;
}

/** What came with a material delivery: the challan details and the photos taken on site. */
export interface ReceiptInfo {
  deliveryChallan: string | null;
  vehicleNo: string | null;
  eWayBillNo: string | null;
  receivedBy: string | null;
  attachments: FileDto[];
}

/** A receipt (GRN) with its challan and photos. */
export interface ReceiptDoc extends ReceiptInfo {
  id: string;
  grn: string | null;
  date: string;
}

export interface UnbilledItem {
  lineId: string;
  entryId: string;
  grn: string | null;
  date: string;
  receipt: ReceiptInfo;
  material: { id: string; name: string; unit: string };
  quantity: number;
  specs: string | null;
  requestNumber: string | null;
  /** The order it was received against; rates are null for people who can't see them. */
  order: { id: string; number: string; rate: number | null; discount: number | null; gstRate: number | null } | null;
}

export const projectBase = (companyId: string, projectId: string) => `/companies/${companyId}/projects/${projectId}`;

export function useMaterialCategories() {
  const companyId = useCompanyId();
  return useQuery({
    queryKey: ["materials", companyId, "categories"],
    queryFn: () => api<MaterialCategory[]>(`/companies/${companyId}/material-categories`),
    staleTime: 60_000,
  });
}

export function useMaterialLibrary(filters: { search?: string; categoryId?: string } = {}) {
  const companyId = useCompanyId();
  const params = new URLSearchParams();
  if (filters.search) params.set("search", filters.search);
  if (filters.categoryId) params.set("categoryId", filters.categoryId);
  const qs = params.toString();
  return useQuery({
    queryKey: ["materials", companyId, "library", filters],
    queryFn: () => api<MaterialView[]>(`/companies/${companyId}/materials${qs ? `?${qs}` : ""}`),
    staleTime: 30_000,
  });
}

export function projectMaterialsQuery(companyId: string, projectId: string, filters: { search?: string; categoryId?: string } = {}) {
  const params = new URLSearchParams();
  if (filters.search) params.set("search", filters.search);
  if (filters.categoryId) params.set("categoryId", filters.categoryId);
  const qs = params.toString();
  return queryOptions({
    queryKey: ["materials", companyId, "project", projectId, "list", filters],
    queryFn: () => api<ProjectMaterials>(`${projectBase(companyId, projectId)}/materials${qs ? `?${qs}` : ""}`),
  });
}

export const useProjectMaterials = (projectId: string, filters?: { search?: string; categoryId?: string }) =>
  useQuery(projectMaterialsQuery(useCompanyId(), projectId, filters));

export function useMaterialDetail(projectId: string, materialId: string | null) {
  const companyId = useCompanyId();
  return useQuery({
    queryKey: ["materials", companyId, "project", projectId, "detail", materialId],
    queryFn: () => api<MaterialDetail>(`${projectBase(companyId, projectId)}/materials/${materialId}`),
    enabled: !!materialId,
  });
}

export function useMaterialRequests(projectId: string, filters: { tab: RequestTab; number?: string; materialId?: string; categoryId?: string }, enabled = true) {
  const companyId = useCompanyId();
  const params = new URLSearchParams();
  for (const [k, v] of Object.entries(filters)) if (v) params.set(k, v);
  return usePaged({
    queryKey: ["materials", companyId, "project", projectId, "requests", filters],
    path: `${projectBase(companyId, projectId)}/material-requests?${params.toString()}`,
    rows: (page: RequestRow[]) => page,
    enabled,
  });
}

export function useMaterialRequest(projectId: string, requestId: string | null) {
  const companyId = useCompanyId();
  return useQuery({
    queryKey: ["materials", companyId, "project", projectId, "request", requestId],
    queryFn: () => api<RequestDetail>(`${projectBase(companyId, projectId)}/material-requests/${requestId}`),
    enabled: !!requestId,
  });
}

export function useMaterialEntries(projectId: string, filters: { type?: MaterialEntryType | ""; materialId?: string } = {}, enabled = true) {
  const companyId = useCompanyId();
  const params = new URLSearchParams();
  for (const [k, v] of Object.entries(filters)) if (v) params.set(k, v);
  const qs = params.toString();
  return usePaged({
    queryKey: ["materials", companyId, "project", projectId, "entries", filters],
    path: `${projectBase(companyId, projectId)}/material-entries${qs ? `?${qs}` : ""}`,
    rows: (page: Entry[]) => page,
    enabled,
  });
}

export function useMaterialEntry(projectId: string, entryId: string | null) {
  const companyId = useCompanyId();
  return useQuery({
    queryKey: ["materials", companyId, "project", projectId, "entry", entryId],
    queryFn: () => api<EntryDetail>(`${projectBase(companyId, projectId)}/material-entries/${entryId}`),
    enabled: !!entryId,
    retry: false,
  });
}

export function usePendingReceive(projectId: string, enabled = true) {
  const companyId = useCompanyId();
  return useQuery({
    queryKey: ["materials", companyId, "project", projectId, "pending-receive"],
    queryFn: () => api<PendingReceive>(`${projectBase(companyId, projectId)}/material-entries/pending-receive`),
    enabled,
  });
}

export function useUnbilledVendors(projectId: string, enabled = true) {
  const companyId = useCompanyId();
  return useQuery({
    queryKey: ["materials", companyId, "project", projectId, "unbilled"],
    queryFn: () => api<UnbilledVendor[]>(`${projectBase(companyId, projectId)}/material-bills/unbilled`),
    enabled,
  });
}

export function useUnbilledItems(projectId: string, partyId: string | null) {
  const companyId = useCompanyId();
  return useQuery({
    queryKey: ["materials", companyId, "project", projectId, "unbilled", partyId],
    queryFn: () => api<UnbilledItem[]>(`${projectBase(companyId, projectId)}/material-bills/unbilled/${partyId}`),
    enabled: !!partyId,
  });
}

/** After any material change: stock, requests, entries, and the money side (bills, returns, transfers). */
export function useInvalidateMaterials() {
  const qc = useQueryClient();
  const companyId = useCompanyId();
  return () =>
    Promise.all([
      qc.invalidateQueries({ queryKey: ["materials", companyId] }),
      qc.invalidateQueries({ queryKey: ["transactions", companyId] }),
      qc.invalidateQueries({ queryKey: ["parties", companyId] }),
      qc.invalidateQueries({ queryKey: ["finance", companyId] }),
      qc.invalidateQueries({ queryKey: ["approvals", companyId] }),
    ]);
}

/** Today as YYYY-MM-DD in local time. */
export function todayIso() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

/** 1234.5 → "1,234.5": quantities with up to 3 decimals. */
export function fmtQty(n: number) {
  return new Intl.NumberFormat("en-IN", { maximumFractionDigits: 3 }).format(n);
}
