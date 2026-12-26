"use client";

import { queryOptions, useQuery, useQueryClient } from "@tanstack/react-query";
import type { PartyType } from "@offsite/shared";
import { api } from "@/lib/api";
import { useCompanyId } from "@/lib/company";
import type { FileDto } from "@/features/site/attachments";

/** Value of the "Others" option in party pickers; saved as otherParty, never as a party id. */
export const OTHER_PARTY = "__others";

export interface Party {
  id: string;
  type: PartyType;
  /** Party ID shown to people: a number per company, editable. */
  code?: string | null;
  /** Inactive parties keep their ledger but aren't offered for new entries. */
  active?: boolean;
  name: string;
  phone: string | null;
  email: string | null;
  gstin: string | null;
  address: string | null;
  /** Balance brought forward (positive: they owe the company / advance paid). Decimal from the API. */
  openingBalance?: number | string;
  /** Staff and worker parties: the login they're linked to (picked, or matched by mobile number). */
  memberId?: string | null;
  /** Staff parties: their role in the company. */
  role?: { id: string; name: string } | null;
}

/** One party with everything the edit form needs. Lists leave the identity numbers out. */
export interface PartyDetail extends Party {
  version: number;
  departmentId: string | null;
  joiningDate: string | null;
  aadhaar: string | null;
  pan: string | null;
  aadhaarFiles: FileDto[];
  panFiles: FileDto[];
}

/** Parties to offer in a picker: the active ones, plus whoever is already picked. */
export const pickable = <T extends { id: string; active?: boolean }>(parties: T[] | undefined, ...keep: (string | null | undefined)[]) =>
  (parties ?? []).filter((p) => p.active !== false || keep.includes(p.id));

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
  /** What the entry is called: "Equipment expense", "Payment in", ... */
  label: string;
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

/** Team members who can be paid but have no party yet: those on the project, or everyone for an office entry. */
export function useTeamWithoutParty(projectId: string | undefined, enabled: boolean) {
  const companyId = useCompanyId();
  return useQuery({
    queryKey: ["parties", companyId, "team-members", projectId ?? ""],
    queryFn: () => api<{ memberId: string; name: string; role: string }[]>(`/companies/${companyId}/parties/team-members${projectId ? `?projectId=${projectId}` : ""}`),
    enabled,
  });
}

export function usePartyDetail(partyId: string) {
  const companyId = useCompanyId();
  return useQuery({
    queryKey: ["parties", companyId, "detail", partyId],
    queryFn: () => api<PartyDetail>(`/companies/${companyId}/parties/${partyId}`),
    // Always edit from fresh data, and don't keep identity numbers around afterwards.
    gcTime: 0,
  });
}

/** The Party ID a new party gets. */
export function useNextPartyCode(enabled = true) {
  const companyId = useCompanyId();
  return useQuery({ queryKey: ["parties", companyId, "next-code"], queryFn: () => api<{ code: string }>(`/companies/${companyId}/parties/next-code`), enabled });
}

export const projectPartiesQuery = (companyId: string, projectId: string) =>
  queryOptions({
    queryKey: ["parties", companyId, "project", projectId],
    queryFn: () => api<ProjectParty[]>(`/companies/${companyId}/projects/${projectId}/parties`),
  });

export const useProjectParties = (projectId: string) => useQuery(projectPartiesQuery(useCompanyId(), projectId));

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
