import type { MemberContext } from '../common/request-context.js';
import { hasPermission } from '../common/request-context.js';
import type { ApprovalsService } from '../approvals/approvals.service.js';

/** Rates and values are for people who place the orders, people who see the money, and whoever must approve one. */
export async function seesMoney(member: MemberContext, approvals: ApprovalsService, docType: 'purchase_order' | 'work_order', docId?: string) {
  return hasPermission(member, 'finance', 'view') || approvals.seesAmount(member, docType) || (!!docId && (await approvals.canAct(member, docType, docId)));
}

/** Rounds to a whole percent, but shows 100 only when it is all there. */
export const percentOf = (part: number, whole: number) => (whole <= 0 ? 0 : part >= whole ? 100 : Math.min(99, Math.round((part / whole) * 100)));
