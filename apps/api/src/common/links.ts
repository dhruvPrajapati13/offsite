import type { ModuleKey } from '@offsite/shared';
import { hasPermission, type MemberContext } from './request-context.js';

/** Company sections with their own permission. */
const SECTIONS: Record<string, ModuleKey> = { dashboard: 'dashboard', approvals: 'approvalInbox', finance: 'companyFinance' };

/** Whether the member's role opens the company section a link points to. Links to projects and other pages always pass. */
export function canOpenLink(member: MemberContext, link: string) {
  const section = /^\/c\/[^/]+\/(dashboard|approvals|finance)(?:[/?]|$)/.exec(link)?.[1];
  return !section || hasPermission(member, SECTIONS[section], 'view');
}

/** Where the person who raised a payment request opens it: on its project, which they can open without company Finance. */
export const paymentRequestLink = (companyId: string, projectId: string | null, requestId: string) =>
  projectId ? `/c/${companyId}/p/${projectId}/transaction?view=requests&open=${requestId}` : `/c/${companyId}/finance/payment-requests?open=${requestId}`;
