"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { ApprovalDocType, ApprovalRequestView, NotificationView } from "@offsite/shared";
import { api } from "@/lib/api";
import { usePaged } from "@/lib/use-paged";
import { useCompanyId } from "@/lib/company";

export function useApprovals(view: "inbox" | "mine" | "all", status?: string) {
  const companyId = useCompanyId();
  return usePaged({
    queryKey: ["approvals", companyId, view, status ?? ""],
    path: `/companies/${companyId}/approvals?view=${view}${status ? `&status=${status}` : ""}`,
    rows: (page: ApprovalRequestView[]) => page,
  });
}

export function useApprovalCount(enabled: boolean) {
  const companyId = useCompanyId();
  return useQuery({
    enabled,
    queryKey: ["approvals", companyId, "count"],
    queryFn: () => api<{ pending: number }>(`/companies/${companyId}/approvals/count`),
    refetchInterval: 60_000,
  });
}

/** Latest approval request for a document, or null when it never needed approval. */
export function useDocumentApproval(docType: ApprovalDocType, docId: string | null | undefined) {
  const companyId = useCompanyId();
  return useQuery({
    queryKey: ["approvals", companyId, "doc", docType, docId],
    queryFn: () => api<ApprovalRequestView | null>(`/companies/${companyId}/approvals/for/${docType}/${docId}`),
    enabled: !!docId,
  });
}

/**
 * Approve or reject. A decision can change transactions, payment requests, leave or payroll anywhere in the
 * app, so every cached query is refreshed afterwards (lists the person isn't looking at refetch when opened).
 */
export function useDecide() {
  const companyId = useCompanyId();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ requestId, decision, comment }: { requestId: string; decision: "approve" | "reject"; comment?: string }) =>
      api<{ status: string; request: ApprovalRequestView }>(`/companies/${companyId}/approvals/${requestId}/decision`, {
        method: "POST",
        body: { decision, comment },
      }),
    onSuccess: () => qc.invalidateQueries(),
  });
}

export function useNotifications() {
  const companyId = useCompanyId();
  return useQuery({
    queryKey: ["notifications", companyId],
    queryFn: () => api<{ unread: number; items: NotificationView[] }>(`/companies/${companyId}/notifications`),
    refetchInterval: 60_000,
  });
}
