"use client";

import { useQuery, useQueryClient } from "@tanstack/react-query";
import type { StaffStatus } from "@offsite/shared";
import { api } from "@/lib/api";
import { useCompanyId } from "@/lib/company";
import type { FileDto } from "@/features/site/attachments";

export interface Ref {
  id: string;
  name: string;
}
export interface ShiftRef extends Ref {
  startTime: string;
  endTime: string;
}

export interface StaffRow {
  id: string;
  name: string;
  email: string;
  phone: string | null;
  role: Ref;
  designation: string | null;
  staffType: "office" | "site";
  branch: Ref | null;
  department: Ref | null;
  joiningDate: string | null;
  today: { status: StaffStatus | null; punchIn: string | null; punchOut: string | null; project: Ref | null; shift: Ref | null };
}

export interface Shift {
  id: string;
  name: string;
  startTime: string;
  endTime: string;
  breakMinutes: number;
  graceMinutes: number;
}

export interface CalendarDay {
  date: string;
  weekday: number;
  holiday: string | null;
  weekOff: boolean;
}

export interface Roster {
  days: CalendarDay[];
  members: { id: string; name: string; designation: string | null; staffType: string }[];
  entries: { memberId: string; date: string; project: (Ref & { color: string }) | null; shift: ShiftRef | null; note: string | null }[];
}

export interface DailyRow {
  member: { id: string; name: string; designation: string | null; staffType: string; roleName: string };
  status: StaffStatus | null;
  marked: boolean;
  source: "punch" | "manual" | "leave" | null;
  punchIn: string | null;
  punchOut: string | null;
  overtimeHours: number;
  note: string | null;
  project: Ref | null;
  rosterProject: Ref | null;
  shift: ShiftRef | null;
  leave: { id: string; name: string; code: string; halfDay: boolean } | null;
}

export interface DailySheet {
  date: string;
  holiday: string | null;
  weekOff: boolean;
  rows: DailyRow[];
  totals: Record<StaffStatus | "people" | "unmarked" | "punchedIn", number>;
  labour: { project: Ref; present: number; halfDay: number; absent: number }[];
}

export interface Register {
  month: string;
  days: CalendarDay[];
  rows: {
    member: { id: string; name: string; designation: string | null };
    statuses: (StaffStatus | null)[];
    totals: { present: number; halfDay: number; paidLeave: number; unpaidLeave: number; absent: number; weekOff: number; holiday: number; unmarked: number; overtimeHours: number };
  }[];
}

export interface LeaveType {
  id: string;
  name: string;
  code: string;
  yearlyQuota: number;
  paid: boolean;
  carryForward: boolean;
}

export interface LeaveBalance {
  leaveType: { id: string; name: string; code: string; paid: boolean; carryForward: boolean };
  quota: number;
  carried: number;
  used: number;
  pending: number;
  available: number | null;
}

export interface LeaveRequest {
  id: string;
  member: Ref;
  leaveType: { id: string; name: string; code: string; paid: boolean };
  fromDate: string;
  toDate: string;
  halfDay: boolean;
  days: number;
  reason: string | null;
  status: "pending" | "approved" | "rejected";
  waitingOn: string | null;
  createdAt: string;
  decidedAt: string | null;
  attachments: FileDto[];
}

export interface Holiday {
  id: string;
  date: string;
  name: string;
  weekday: number;
}

export interface MyToday {
  date: string;
  status: StaffStatus | null;
  holiday: string | null;
  punchIn: string | null;
  punchOut: string | null;
  overtimeHours: number;
  project: Ref | null;
  roster: { project: Ref | null; shift: ShiftRef | null } | null;
  canPunchIn: boolean;
  canPunchOut: boolean;
  projects: Ref[];
}

export interface MyMonth {
  month: string;
  days: { date: string; weekday: number; status: StaffStatus | null; holiday: string | null; punchIn: string | null; punchOut: string | null; project: Ref | null }[];
  totals: { present: number; halfDay: number; paidLeave: number; unpaidLeave: number; absent: number };
}

const base = (companyId: string) => `/companies/${companyId}/team`;
const key = (companyId: string, ...rest: unknown[]) => ["team", companyId, ...rest];

export function useStaff() {
  const companyId = useCompanyId();
  return useQuery({ queryKey: key(companyId, "staff"), queryFn: () => api<StaffRow[]>(`${base(companyId)}/staff`) });
}

export function useShifts() {
  const companyId = useCompanyId();
  return useQuery({ queryKey: key(companyId, "shifts"), queryFn: () => api<Shift[]>(`${base(companyId)}/shifts`), staleTime: 60_000 });
}

export function useRoster(from: string, to: string) {
  const companyId = useCompanyId();
  return useQuery({ queryKey: key(companyId, "roster", from, to), queryFn: () => api<Roster>(`${base(companyId)}/roster?from=${from}&to=${to}`) });
}

export function useDailySheet(date: string) {
  const companyId = useCompanyId();
  return useQuery({ queryKey: key(companyId, "daily", date), queryFn: () => api<DailySheet>(`${base(companyId)}/attendance?date=${date}`) });
}

export function useRegister(month: string) {
  const companyId = useCompanyId();
  return useQuery({ queryKey: key(companyId, "register", month), queryFn: () => api<Register>(`${base(companyId)}/register?month=${month}`) });
}

export function useLeaveTypes() {
  const companyId = useCompanyId();
  return useQuery({ queryKey: key(companyId, "leave-types"), queryFn: () => api<LeaveType[]>(`${base(companyId)}/leave-types`), staleTime: 60_000 });
}

export function useLeaveRequests(status: string) {
  const companyId = useCompanyId();
  return useQuery({
    queryKey: key(companyId, "leave", status),
    queryFn: () => api<LeaveRequest[]>(`${base(companyId)}/leave${status ? `?status=${status}` : ""}`),
  });
}

export function useLeaveRequest(id: string | null) {
  const companyId = useCompanyId();
  return useQuery({ queryKey: key(companyId, "leave", "one", id), queryFn: () => api<LeaveRequest>(`${base(companyId)}/leave/${id}`), enabled: !!id });
}

export function useLeaveBalances(year: number) {
  const companyId = useCompanyId();
  return useQuery({
    queryKey: key(companyId, "leave", "balances", year),
    queryFn: () => api<{ year: number; rows: { member: Ref; balances: LeaveBalance[] }[] }>(`${base(companyId)}/leave/balances?year=${year}`),
  });
}

export function useHolidays(year: number) {
  const companyId = useCompanyId();
  return useQuery({ queryKey: key(companyId, "holidays", year), queryFn: () => api<Holiday[]>(`${base(companyId)}/holidays?year=${year}`) });
}

export function useTeamSettings() {
  const companyId = useCompanyId();
  return useQuery({ queryKey: key(companyId, "settings"), queryFn: () => api<{ weekOffDays: number[] }>(`${base(companyId)}/settings`) });
}

export function useMyToday() {
  const companyId = useCompanyId();
  return useQuery({ queryKey: key(companyId, "me", "today"), queryFn: () => api<MyToday>(`${base(companyId)}/me/today`) });
}

export function useMyMonth(month: string) {
  const companyId = useCompanyId();
  return useQuery({ queryKey: key(companyId, "me", "month", month), queryFn: () => api<MyMonth>(`${base(companyId)}/me/attendance?month=${month}`) });
}

export function useMyLeave() {
  const companyId = useCompanyId();
  return useQuery({
    queryKey: key(companyId, "me", "leave"),
    queryFn: () => api<{ year: number; balances: LeaveBalance[]; requests: LeaveRequest[] }>(`${base(companyId)}/me/leave`),
  });
}

/** Refreshes every Team Schedule query (and approvals, which leave feeds). */
export function useInvalidateTeam() {
  const qc = useQueryClient();
  const companyId = useCompanyId();
  return () =>
    Promise.all([qc.invalidateQueries({ queryKey: ["team", companyId] }), qc.invalidateQueries({ queryKey: ["approvals", companyId] })]);
}

export const teamPath = (companyId: string) => base(companyId);

/** "YYYY-MM-DD" today in the browser's time zone. */
export function localIso(d = new Date()) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

export function shiftIso(iso: string, days: number) {
  const d = new Date(`${iso}T00:00:00`);
  d.setDate(d.getDate() + days);
  return localIso(d);
}

/** Monday of the week containing the date. */
export function mondayOf(iso: string) {
  const d = new Date(`${iso}T00:00:00`);
  const back = (d.getDay() + 6) % 7;
  return shiftIso(iso, -back);
}

export const thisMonth = () => localIso().slice(0, 7);

export function shiftMonth(month: string, n: number) {
  const [y, m] = month.split("-").map(Number);
  const d = new Date(y, m - 1 + n, 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
}

const timeFmt = new Intl.DateTimeFormat("en-IN", { hour: "numeric", minute: "2-digit" });
export const formatTime = (iso: string | null) => (iso ? timeFmt.format(new Date(iso)) : "—");
const monthFmt = new Intl.DateTimeFormat("en-IN", { month: "long", year: "numeric" });
export const formatMonth = (month: string) => monthFmt.format(new Date(`${month}-01T00:00:00`));
