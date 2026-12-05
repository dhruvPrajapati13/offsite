"use client";

import { keepPreviousData, useQuery } from "@tanstack/react-query";
import type { ReportCatalogueItem, ReportGroup, ReportResult } from "@offsite/shared";
import { api } from "@/lib/api";
import { useCompanyId } from "@/lib/company";

export interface ReportFilters {
  from?: string;
  to?: string;
  month?: string;
  projectId?: string;
  partyId?: string;
  accountId?: string;
  memberId?: string;
}

export function reportQueryString(f: ReportFilters) {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(f)) if (v) p.set(k, v);
  const s = p.toString();
  return s ? `?${s}` : "";
}

export function useReportCatalogue() {
  const companyId = useCompanyId();
  return useQuery({
    queryKey: ["reports", companyId, "catalogue"],
    queryFn: () => api<{ group: ReportGroup; label: string; reports: ReportCatalogueItem[] }[]>(`/companies/${companyId}/reports`),
    staleTime: 5 * 60_000,
  });
}

/** Runs a report. While new filters load, the previous result stays on screen (dimmed by the page). */
export function useReport(key: string, filters: ReportFilters, enabled = true) {
  const companyId = useCompanyId();
  return useQuery({
    queryKey: ["reports", companyId, key, filters],
    queryFn: () => api<ReportResult>(`/companies/${companyId}/reports/${key}${reportQueryString(filters)}`),
    placeholderData: keepPreviousData,
    enabled,
    retry: false,
  });
}
