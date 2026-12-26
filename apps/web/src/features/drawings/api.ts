"use client";

import { queryOptions, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api";
import { useCompanyId } from "@/lib/company";
import type { FileDto } from "@/features/site/attachments";

export type ReviewStatus = "pending" | "approved" | "rejected";

export interface DrawingListItem {
  id: string;
  name: string;
  category: string;
  updatedAt: string;
  versionCount: number;
  latest: { id: string; version: number; status: ReviewStatus; openComments: number; createdAt: string; file: FileDto | null };
}

export interface DrawingVersion {
  id: string;
  version: number;
  notes: string | null;
  status: ReviewStatus;
  reviewNote: string | null;
  reviewedAt: string | null;
  reviewedByName: string | null;
  createdAt: string;
  createdByName: string | null;
  commentCount: number;
  file: FileDto | null;
}

export interface DrawingDetail {
  id: string;
  name: string;
  category: string;
  createdAt: string;
  versions: DrawingVersion[];
}

export interface DrawingComment {
  id: string;
  number: number;
  body: string;
  x: number | null;
  y: number | null;
  resolved: boolean;
  authorName: string;
  isMine: boolean;
  createdAt: string;
}

export const drawingsPath = (companyId: string, projectId: string) => `/companies/${companyId}/projects/${projectId}/drawings`;

export const drawingsQuery = (companyId: string, projectId: string) =>
  queryOptions({
    queryKey: ["drawings", companyId, projectId],
    queryFn: () => api<DrawingListItem[]>(drawingsPath(companyId, projectId)),
  });

export const useDrawings = (projectId: string) => useQuery(drawingsQuery(useCompanyId(), projectId));

export function useDrawing(projectId: string, drawingId: string | null) {
  const companyId = useCompanyId();
  return useQuery({
    queryKey: ["drawings", companyId, projectId, drawingId],
    queryFn: () => api<DrawingDetail>(`${drawingsPath(companyId, projectId)}/${drawingId}`),
    enabled: !!drawingId,
  });
}

export function useDrawingComments(projectId: string, drawingId: string, versionId: string | null) {
  const companyId = useCompanyId();
  return useQuery({
    queryKey: ["drawings", companyId, projectId, drawingId, "comments", versionId],
    queryFn: () => api<DrawingComment[]>(`${drawingsPath(companyId, projectId)}/${drawingId}/versions/${versionId}/comments`),
    enabled: !!versionId,
  });
}

/** Refreshes drawing lists/details and project numbers (pending reviews count as approvals). */
export function useInvalidateDrawings(projectId: string) {
  const qc = useQueryClient();
  const companyId = useCompanyId();
  return () =>
    Promise.all([
      qc.invalidateQueries({ queryKey: ["drawings", companyId, projectId] }),
      qc.invalidateQueries({ queryKey: ["projects", companyId] }),
    ]);
}

export const reviewTone = { pending: "amber", approved: "green", rejected: "red" } as const;
export const reviewLabel = { pending: "Awaiting review", approved: "Approved", rejected: "Rejected" } as const;
