/**
 * Milestone 4: dashboard query and response shapes (company dashboard and project Overview).
 * Blocks a member's role can't see come back as null.
 */
import { z } from 'zod';
import type { ProjectCommercial } from './boq.js';
import type { TaskCounts } from './planning.js';

const optionalUuid = z
  .union([z.uuid(), z.literal('')])
  .optional()
  .transform((v) => v || undefined);

export const dashboardQuerySchema = z
  .object({
    from: z.iso.date().optional(),
    to: z.iso.date().optional(),
    projectId: optionalUuid,
    branchId: optionalUuid,
  })
  .refine((q) => !q.from || !q.to || q.from <= q.to, { message: '“To” must be on or after “From”', path: ['to'] });

/** "YYYY-MM" → "Nov 26" for chart labels. */
export function shortMonthLabel(month: string) {
  const [y, m] = month.split('-').map(Number);
  return `${['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][m - 1]} ${String(y).slice(2)}`;
}

export interface DashboardKpis {
  /** Approvals waiting for me plus drawing versions to review (for approvers). */
  pendingApprovals: number;
  activeProjects: number;
  /** Finance viewers only. */
  cashAndBank: number | null;
  receivables: number | null;
  payables: number | null;
  /** Cash & bank + receivables − payables. */
  netCash: number | null;
  /** Team Schedule viewers only: present (half day counts ½) of active staff today. */
  staffPresentToday: number | null;
  staffTotal: number | null;
  /** Payroll viewers only. */
  payrollDue: { amount: number; basis: 'run' | 'estimate'; month: string | null } | null;
}

export interface DashboardProjectRow {
  id: string;
  name: string;
  color: string;
  city: string | null;
  progress: number;
  estimatedBudget: number | null;
  /** Finance viewers only: approved purchase bills + expenses + salaries charged to the project. */
  expense: number | null;
  /** expense ÷ estimated budget × 100, when both are known. */
  expensePct: number | null;
  moneyIn: number | null;
  moneyOut: number | null;
  delayedTasks: number;
}

export interface ActivityItem {
  id: string;
  kind: 'transaction' | 'approval' | 'progress' | 'drawing';
  title: string;
  detail: string | null;
  actor: string | null;
  projectName: string | null;
  at: string;
  /** Null when the role can't open the page. */
  link: string | null;
}

export interface CompanyDashboard {
  range: { from: string; to: string };
  kpis: DashboardKpis;
  projects: DashboardProjectRow[];
  /** Finance viewers only. Months are "YYYY-MM" across the range. */
  money: {
    months: string[];
    cumulativeIn: number[];
    cumulativeOut: number[];
    purchases: number[];
    expenses: number[];
    salaries: number[];
    receivables: number;
    payables: number;
    /** Whether receivables and payables start from the parties' opening balances (company-wide view only). */
    openingBalances: boolean;
  } | null;
  /** Payroll viewers only: salary cost (gross + overtime) of paid runs in the range, and labour wages earned. */
  salaryByStaffType: { office: number; site: number; labour: number } | null;
  /** Team Schedule viewers only: man-days per day for the last 30 days (half day = ½). */
  attendanceTrend: { days: string[]; staff: number[]; labour: number[] } | null;
  activity: ActivityItem[];
}

export interface ProjectDashboard {
  /** Finance viewers only. */
  financial: {
    estimatedBudget: number | null;
    salesInvoiced: number;
    expense: number;
    expensePct: number | null;
    moneyIn: number;
    moneyOut: number;
    /** Money in − money out on this project. */
    projectBalance: number;
    /** Sum of positive party balances on this project (they owe the company), without opening balances. */
    receivables: number;
    /** Sum of negative party balances (the company owes them), as a positive number. */
    payables: number;
    /** projectBalance + receivables − payables. */
    netPosition: number;
    byCostCode: { code: string; name: string; amount: number }[];
    monthly: { months: string[]; moneyIn: number[]; moneyOut: number[] };
  } | null;
  /** Finance viewers who can also open the BOQ. */
  commercial: ProjectCommercial | null;
  operational: {
    progress: { months: string[]; values: number[] };
    tasks: TaskCounts;
    delayedTasks: { id: string; name: string; endDate: string; delayDays: number; progress: number }[];
    labour: { days: string[]; present: number[]; workers: number };
    /** Team Schedule viewers only. */
    staffToday: { memberId: string; name: string; status: string; punchIn: string | null }[] | null;
    photos: { id: string; name: string; url: string; source: string; createdAt: string }[];
  };
}
