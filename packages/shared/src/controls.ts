/** Workflow controls: how strict the company is about entries that go past a limit. Set by an Admin in Settings. */
import { z } from 'zod';
import { maybe } from './fields.js';

/** What happens to an entry above a limit: saved as usual, saved but waiting for approval, or refused. */
export const LIMIT_MODES = ['allow', 'approval', 'block'] as const;
export type LimitMode = (typeof LIMIT_MODES)[number];
export const LIMIT_MODE_LABELS: Record<LimitMode, string> = { allow: 'Allow', approval: 'Needs approval', block: 'Block' };

const flag = z.boolean().default(false);
export const workflowControlsSchema = z.object({
  /** Entries dated more than this many days ago can't be added, changed or deleted, except by an Admin. Empty: no limit. */
  backdateDays: maybe(0, 3650, 'Enter 0 to 3650 days').transform((v) => (v === null ? null : Math.floor(v))),
  /** Material requests above the project's estimated quantity. */
  overEstimateRequests: z.enum(LIMIT_MODES).default('allow'),
  /** Bills above the quantity or rate ordered, or the quantity received. */
  billsAboveOrder: z.enum(LIMIT_MODES).default('approval'),
  /** Client and subcontract bills above the work done. */
  billsAboveWork: z.enum(LIMIT_MODES).default('block'),
  /** Task progress above the planned quantity (there is nothing to approve on a progress entry). */
  progressAbovePlan: z.enum(['allow', 'block']).default('allow'),
  costCodeRequired: flag,
  receiptVehicleRequired: flag,
  receiptChallanRequired: flag,
});
export type WorkflowControls = z.output<typeof workflowControlsSchema>;
/** The company's saved controls, with defaults for anything not set. */
export const readControls = (saved: unknown): WorkflowControls => workflowControlsSchema.parse(saved ?? {});
