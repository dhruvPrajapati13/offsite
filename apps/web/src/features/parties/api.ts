"use client";

import { useQuery, useQueryClient } from "@tanstack/react-query";
import type { PartyType } from "@offsite/shared";
import { api } from "@/lib/api";
import { useCompanyId } from "@/lib/company";

export interface Party {
  id: string;
  type: PartyType;
  name: string;
  phone: string | null;
  email: string | null;
  gstin: string | null;
  address: string | null;
  /** Balance brought forward (positive: they owe the company / advance paid). Decimal from the API. */
  openingBalance?: number | string;
  /** Staff and worker parties: the login they're linked to by mobile number. */
  memberId?: string | null;
}

/** On a project: balance > 0 means the party owes the company, < 0 means the company owes them. null without finance view. */
export interface ProjectParty extends Party {
  balance: number | null;
  billed: number | null;
  paid: number | null;
}

export interface LedgerEntry {
  id: string;
  date: string;
  type: string;
  reference: string | null;
  total: number;
  debit: number;
  credit: number;
  balance: number;
}

export function useParties(type?: PartyType) {
  const companyId = useCompanyId();
  return useQuery({
    queryKey: ["parties", companyId, type ?? "all"],
    queryFn: () => api<Party[]>(`/companies/${companyId}/parties${type ? `?type=${type}` : ""}`),
    staleTime: 60_000,
  });
}

export function useProjectParties(projectId: string) {
  const companyId = useCompanyId();
  return useQuery({
    queryKey: ["parties", companyId, "project", projectId],
    queryFn: () => api<ProjectParty[]>(`/companies/${companyId}/projects/${projectId}/parties`),
  });
}

export function usePartyLedger(projectId: string, partyId: string | null) {
  const companyId = useCompanyId();
  return useQuery({
    queryKey: ["parties", companyId, "ledger", projectId, partyId],
    queryFn: () =>
      api<{ party: { id: string; name: string; type: PartyType }; entries: LedgerEntry[]; balance: number }>(
        `/companies/${companyId}/projects/${projectId}/parties/${partyId}/ledger`,
      ),
    enabled: !!partyId,
  });
}

/** Refreshes every party list, balance and ledger. */
export function useInvalidateParties() {
  const qc = useQueryClient();
  const companyId = useCompanyId();
  return () => qc.invalidateQueries({ queryKey: ["parties", companyId] });
}
