/** Milestone 3: multi-level approval rules, the approvals inbox, and notifications. */
import { z } from 'zod';
import { trimmed } from './schemas.js';

export const APPROVAL_DOC_TYPES = ['transaction', 'payment_request', 'leave_request', 'payroll_run', 'material_request', 'purchase_order', 'work_order'] as const;
export type ApprovalDocType = (typeof APPROVAL_DOC_TYPES)[number];
export const APPROVAL_DOC_LABELS: Record<ApprovalDocType, string> = {
  transaction: 'Payment entries and bills',
  payment_request: 'Payment requests',
  leave_request: 'Leave applications',
  payroll_run: 'Payroll runs',
  material_request: 'Material requests',
  purchase_order: 'Purchase orders',
  work_order: 'Subcontract work orders',
};
/** Document types where amount ranges make sense. */
export const AMOUNT_DOC_TYPES: readonly ApprovalDocType[] = ['transaction', 'payment_request', 'payroll_run', 'purchase_order', 'work_order'];

export const APPROVAL_STATUSES = ['pending', 'approved', 'rejected'] as const;
export type ApprovalStatus = (typeof APPROVAL_STATUSES)[number];

const money = z
  .union([z.number(), z.string(), z.null()])
  .optional()
  .transform((v, ctx) => {
    if (v === null || v === undefined || v === '') return null;
    const n = Number(v);
    if (Number.isNaN(n) || n < 0 || n > 1e13) {
      ctx.addIssue({ code: 'custom', message: 'Enter an amount' });
      return z.NEVER;
    }
    return n;
  });

export const approvalLevelSchema = z
  .object({
    roleId: z.union([z.uuid(), z.literal(''), z.null()]).optional().transform((v) => v || null),
    memberId: z.union([z.uuid(), z.literal(''), z.null()]).optional().transform((v) => v || null),
  })
  .refine((l) => !!l.roleId !== !!l.memberId, { message: 'Pick a role or a person', path: ['roleId'] });

export const approvalRuleSchema = z
  .object({
    docType: z.enum(APPROVAL_DOC_TYPES),
    name: trimmed(100).min(2, 'Name the rule'),
    minAmount: money,
    maxAmount: money,
    active: z.boolean().default(true),
    allowSkip: z.boolean().default(false),
    levels: z.array(approvalLevelSchema).min(1, 'Add at least one approval level').max(6, 'Up to 6 levels'),
  })
  .refine((r) => r.maxAmount === null || (r.minAmount ?? 0) <= r.maxAmount, {
    message: 'Maximum must be at least the minimum',
    path: ['maxAmount'],
  });

export const approvalDecisionSchema = z.object({
  decision: z.enum(['approve', 'reject']),
  comment: z.string().trim().max(1000).optional().transform((v) => v || null),
});

export const approvalListQuerySchema = z.object({
  /** inbox: waiting for me; mine: I asked; all: everything (settings edit only). */
  view: z.enum(['inbox', 'mine', 'all']).default('inbox'),
  status: z.enum(APPROVAL_STATUSES).optional(),
  docType: z.enum(APPROVAL_DOC_TYPES).optional(),
});

export interface ApprovalStepView {
  level: number;
  label: string;
  status: 'done' | 'current' | 'waiting' | 'rejected' | 'skipped';
  actedBy: string | null;
  actedAt: string | null;
  comment: string | null;
}

export interface ApprovalRequestView {
  id: string;
  docType: ApprovalDocType;
  docId: string;
  projectId: string | null;
  projectName: string | null;
  title: string;
  amount: number | null;
  status: ApprovalStatus;
  currentLevel: number;
  requestedBy: string;
  createdAt: string;
  decidedAt: string | null;
  canAct: boolean;
  steps: ApprovalStepView[];
  /** Why it needs approval when a workflow control asked for it, e.g. "Billed above the order". */
  reason: string | null;
  /** Where to open the document in the app. */
  link: string;
}

export interface NotificationView {
  id: string;
  type: string;
  title: string;
  body: string | null;
  link: string | null;
  read: boolean;
  createdAt: string;
}
