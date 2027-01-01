import { ForbiddenException, HttpException, Injectable, NotFoundException } from '@nestjs/common';
import type { ProjectSection, ApprovalDocType, ApprovalRequestView, ApprovalStepView } from '@offsite/shared';
import { PrismaService } from '../prisma/prisma.service.js';
import { hasPermission, type MemberContext } from '../common/request-context.js';
import { canOpenLink, paymentRequestLink } from '../common/links.js';
import { getAccessibleProject, sectionMember } from '../common/project-access.js';
import { lockApprovalRequest } from '../common/locks.js';
import { ownEntries } from '../common/own-transactions.js';
import type { Prisma } from '../generated/prisma/client.js';
import { NotificationsService } from './notifications.service.js';

const documentSection: Partial<Record<ApprovalDocType, ProjectSection>> = {
  material_request: 'material', purchase_order: 'purchase-orders', work_order: 'subcontracts',
  transaction: 'transaction', payment_request: 'transaction',
};

type Tx = Prisma.TransactionClient;

export interface LevelSnapshot {
  level: number;
  roleId: string | null;
  memberId: string | null;
  label: string;
}

/**
 * Each module registers what happens to its document when a request is decided
 * (e.g. a transaction becomes approved and starts counting in balances).
 */
export interface ApprovalHandler {
  /** Locks the document (and what its decision changes) before the request is read, in the same order its own edits do. */
  lock?(docId: string, tx: Tx): Promise<void>;
  onDecided(args: { companyId: string; docId: string; status: 'approved' | 'rejected'; decidedBy: MemberContext }, tx: Tx): Promise<void>;
}

export interface SubmitParams {
  companyId: string;
  docType: ApprovalDocType;
  docId: string;
  projectId?: string | null;
  title: string;
  amount?: number | null;
  /** Where approvers open the document, e.g. /c/{companyId}/p/{projectId}/transaction */
  link: string;
  requestedBy: MemberContext;
  /** A workflow control asked for approval, and why. With no matching rule it goes to an Admin. */
  reason?: string | null;
}

type ApprovalDocument = Pick<SubmitParams, 'docType' | 'projectId' | 'title'> & { link: string | null };

/** Payment requests and office entries live in company Finance: an Admin, or someone who may approve there, decides them. */
function inCompanyFinance(doc: Pick<ApprovalDocument, 'docType' | 'projectId'>) {
  return doc.docType === 'payment_request' || (doc.docType === 'transaction' && !doc.projectId);
}

type RequestRow = Prisma.ApprovalRequestGetPayload<{ include: { actions: true } }>;

/**
 * Multi-level approvals. A document is checked against the company's active rules for its type; the rule whose
 * amount range fits (the most specific minimum wins) gives the levels. No matching rule means approved at once.
 *
 * Who can act on a pending request:
 * - an approver of the current level (by role, or named);
 * - with "allow skip", an approver of a later level, which approves everything up to theirs;
 * - for payment requests and office entries, anyone with company finance "approve";
 * - an Admin, whose approval completes the request.
 * The person who raised a request can't approve it unless they are an Admin.
 */
@Injectable()
export class ApprovalsService {
  private readonly handlers = new Map<ApprovalDocType, ApprovalHandler>();

  constructor(
    private readonly prisma: PrismaService,
    private readonly notifications: NotificationsService,
  ) {}

  register(docType: ApprovalDocType, handler: ApprovalHandler) {
    this.handlers.set(docType, handler);
  }

  /** Starts approval. Returns "approved" when no rule applies, otherwise "pending". Supersedes an earlier pending request. */
  async submit(p: SubmitParams, tx: Tx): Promise<'approved' | 'pending'> {
    await tx.approvalRequest.deleteMany({ where: { docType: p.docType, docId: p.docId, status: 'pending' } });
    const amount = p.amount ?? 0;
    const rules = await tx.approvalRule.findMany({
      where: {
        companyId: p.companyId,
        docType: p.docType,
        active: true,
        minAmount: { lte: amount },
        OR: [{ maxAmount: null }, { maxAmount: { gte: amount } }],
      },
      include: { levels: { orderBy: { level: 'asc' } } },
      orderBy: { minAmount: 'desc' },
      take: 1,
    });
    const rule = rules[0];
    if (!rule?.levels.length && !p.reason) return 'approved';

    const levels: LevelSnapshot[] = inCompanyFinance(p) || !rule?.levels.length
      ? [{ level: 1, roleId: null, memberId: null, label: 'Admin' }]
      : await this.snapshot(p.companyId, rule.levels, tx);
    await tx.approvalRequest.create({
      data: {
        companyId: p.companyId,
        docType: p.docType,
        docId: p.docId,
        projectId: p.projectId ?? null,
        title: p.title,
        amount: p.amount ?? null,
        ruleId: rule?.id ?? null,
        reason: p.reason ?? null,
        levels: levels as unknown as Prisma.InputJsonValue,
        currentLevel: 1,
        allowSkip: rule?.allowSkip ?? false,
        link: p.link,
        requestedById: p.requestedBy.id,
        actions: { create: { level: 0, action: 'submit', memberId: p.requestedBy.id } },
      },
    });
    await this.notifyLevel(p.companyId, levels[0], p, p.requestedBy.id, tx);
    return 'pending';
  }

  /** Drops any pending request for a document (e.g. it was deleted). */
  async cancel(docType: ApprovalDocType, docId: string, tx: Tx | PrismaService = this.prisma) {
    await tx.approvalRequest.deleteMany({ where: { docType, docId, status: 'pending' } });
  }

  /** Inline approval history and decisions follow the originating document's access rules. */
  async assertDocumentAccess(member: MemberContext, doc: RequestRow) {
    if (member.isAdmin) return;
    const denied = new ForbiddenException("Your role doesn't allow this action");
    const section = documentSection[doc.docType];
    if (member.projectFinanceOnly && section === 'transaction' && !doc.projectId) throw denied;
    const companyAccess = !member.projectFinanceOnly && inCompanyFinance(doc) && hasPermission(member, 'companyFinance', 'view');
    if (doc.projectId && section && !companyAccess) {
      member = sectionMember(member, doc.projectId, section);
    }
    if (inCompanyFinance(doc)) {
      // A project's payment requests also show on its Transactions page: all of them with project finance "view", else their own.
      const onProject =
        doc.docType === 'payment_request' &&
        !!doc.projectId &&
        hasPermission(member, 'project', 'view') &&
        (hasPermission(member, 'finance', 'view') || (hasPermission(member, 'finance', 'create') && doc.requestedById === member.id));
      if (!onProject && !hasPermission(member, 'companyFinance', 'view')) throw denied;
      if (doc.projectId) await getAccessibleProject(this.prisma, member, doc.projectId);
      return;
    }
    if (doc.docType === 'payroll_run') {
      if (!hasPermission(member, 'payroll', 'view')) throw denied;
      return;
    }
    if (doc.docType === 'leave_request') {
      if (doc.requestedById !== member.id && !hasPermission(member, 'teamSchedule', 'view')) throw denied;
      return;
    }
    if (!doc.projectId || !hasPermission(member, 'project', 'view')) throw denied;
    if (doc.docType === 'purchase_order' && !hasPermission(member, 'purchasing', 'view')) throw denied;
    if (doc.docType === 'work_order' && !hasPermission(member, 'subcontracts', 'view')) throw denied;
    await getAccessibleProject(this.prisma, member, doc.projectId);
    if (doc.docType === 'transaction' && !hasPermission(member, 'finance', 'view')) {
      if (!hasPermission(member, 'finance', 'create')) throw denied;
      const own = await this.prisma.transaction.findFirst({
        where: { id: doc.docId, companyId: member.companyId, projectId: doc.projectId, deletedAt: null, ...ownEntries(member) },
        select: { id: true },
      });
      if (!own) throw denied;
    }
  }

  /** Order values are for people who order, or who see the money. */
  seesAmount(member: MemberContext, docType: ApprovalDocType) {
    if (docType !== 'purchase_order' && docType !== 'work_order') return true;
    const module = docType === 'purchase_order' ? 'purchasing' : 'subcontracts';
    return hasPermission(member, 'finance', 'view') || hasPermission(member, module, 'create') || hasPermission(member, module, 'edit');
  }

  /** Whether it's this member's turn on the document's pending request. */
  async canAct(member: MemberContext, docType: ApprovalDocType, docId: string) {
    const r = await this.prisma.approvalRequest.findFirst({ where: { companyId: member.companyId, docType, docId, status: 'pending' } });
    return !!r && this.actingLevel(r, r.levels as unknown as LevelSnapshot[], member) !== null;
  }

  async decide(requestId: string, member: MemberContext, decision: 'approve' | 'reject', comment: string | null) {
    return this.prisma.$transaction(async (tx) => {
      const where = { id: requestId, companyId: member.companyId };
      const found = await tx.approvalRequest.findFirst({ where, select: { docType: true, docId: true } });
      if (!found) throw new NotFoundException('Approval not found');
      await this.handlers.get(found.docType)?.lock?.(found.docId, tx);
      // Read again under the lock: someone else may have decided it, or changed the document, a moment ago.
      await lockApprovalRequest(tx, requestId);
      const request = await tx.approvalRequest.findFirst({ where, include: { actions: true } });
      if (!request) throw new NotFoundException('This approval is no longer needed: the document was changed or deleted');
      await this.assertDocumentAccess(member, request);
      if (request.status !== 'pending') throw new ForbiddenException(`This was already ${request.status}`);
      const levels = request.levels as unknown as LevelSnapshot[];
      const actLevel = this.actingLevel(request, levels, member);
      if (actLevel === null) throw new ForbiddenException("You're not an approver at this step");
      const link = request.docType === 'payment_request' ? paymentRequestLink(request.companyId, request.projectId, request.docId) : request.link;

      if (decision === 'reject') {
        await tx.approvalAction.create({ data: { requestId, level: actLevel, action: 'reject', memberId: member.id, comment } });
        await tx.approvalRequest.update({ where: { id: requestId }, data: { status: 'rejected', decidedAt: new Date() } });
        await this.handlers.get(request.docType)?.onDecided({ companyId: request.companyId, docId: request.docId, status: 'rejected', decidedBy: member }, tx);
        await this.notifications.notify(
          request.companyId,
          [request.requestedById],
          { type: 'approval_rejected', title: `Rejected: ${request.title}`, body: comment, link },
          tx,
        );
        return { status: 'rejected' as const };
      }

      const final = member.isAdmin || inCompanyFinance(request) || actLevel >= levels.length;
      await tx.approvalAction.create({ data: { requestId, level: actLevel, action: 'approve', memberId: member.id, comment } });
      if (final) {
        await tx.approvalRequest.update({ where: { id: requestId }, data: { status: 'approved', currentLevel: levels.length, decidedAt: new Date() } });
        await this.handlers.get(request.docType)?.onDecided({ companyId: request.companyId, docId: request.docId, status: 'approved', decidedBy: member }, tx);
        await this.notifications.notify(
          request.companyId,
          [request.requestedById],
          { type: 'approval_approved', title: `Approved: ${request.title}`, body: comment, link },
          tx,
        );
        return { status: 'approved' as const };
      }
      const next = actLevel + 1;
      await tx.approvalRequest.update({ where: { id: requestId }, data: { currentLevel: next } });
      await this.notifyLevel(request.companyId, levels[next - 1], request, request.requestedById, tx);
      return { status: 'pending' as const };
    });
  }

  async pendingCount(member: MemberContext) {
    const rows = await this.prisma.approvalRequest.findMany({ where: { companyId: member.companyId, status: 'pending' }, include: { actions: true } });
    return (await this.actionable(rows, member)).length;
  }

  /** The requests it is this member's turn on, whose document they may open. */
  async actionable<T extends RequestRow>(rows: T[], member: MemberContext): Promise<T[]> {
    const turn = rows.filter((r) => this.actingLevel(r, r.levels as unknown as LevelSnapshot[], member) !== null);
    if (member.isAdmin) return turn;
    const open = await Promise.all(
      turn.map((r) =>
        this.assertDocumentAccess(member, r).then(
          () => true,
          (err: unknown) => {
            if (err instanceof HttpException) return false;
            throw err;
          },
        ),
      ),
    );
    return turn.filter((_, i) => open[i]);
  }

  /** Latest request per document, for status chips on lists. */
  async latestFor(docType: ApprovalDocType, docIds: string[]) {
    const map = new Map<string, { id: string; status: string; currentLevel: number; levels: number; waitingOn: string | null }>();
    if (!docIds.length) return map;
    const rows = await this.prisma.approvalRequest.findMany({ where: { docType, docId: { in: docIds } }, orderBy: { createdAt: 'asc' } });
    for (const r of rows) {
      const levels = r.levels as unknown as LevelSnapshot[];
      map.set(r.docId, {
        id: r.id,
        status: r.status,
        currentLevel: r.currentLevel,
        levels: levels.length,
        waitingOn: r.status === 'pending' ? (inCompanyFinance(r) ? 'Admin' : levels[r.currentLevel - 1]?.label ?? null) : null,
      });
    }
    return map;
  }

  /** Builds views (with steps and whether the member can act) for a list of requests. */
  async toViews(rows: RequestRow[], member: MemberContext): Promise<ApprovalRequestView[]> {
    const memberIds = [...new Set(rows.flatMap((r) => [r.requestedById, ...r.actions.map((a) => a.memberId)]))];
    const projectIds = [...new Set(rows.map((r) => r.projectId).filter(Boolean))] as string[];
    const [members, projects] = await Promise.all([
      this.prisma.companyMember.findMany({ where: { id: { in: memberIds } }, select: { id: true, user: { select: { name: true } } } }),
      this.prisma.project.findMany({ where: { id: { in: projectIds } }, select: { id: true, name: true } }),
    ]);
    const name = new Map(members.map((m) => [m.id, m.user.name]));
    const projectName = new Map(projects.map((p) => [p.id, p.name]));

    return rows.map((r) => {
      const levels = r.levels as unknown as LevelSnapshot[];
      const steps: ApprovalStepView[] = levels.map((l) => {
        const act = [...r.actions].reverse().find((a) => a.level === l.level && a.action !== 'submit');
        let status: ApprovalStepView['status'] = 'waiting';
        if (act?.action === 'approve') status = 'done';
        else if (act?.action === 'reject') status = 'rejected';
        else if (r.status === 'approved') status = 'skipped';
        else if (r.status === 'pending' && l.level === r.currentLevel) status = 'current';
        else if (r.status === 'pending' && l.level < r.currentLevel) status = 'skipped';
        return {
          level: l.level,
          label: status === 'current' && inCompanyFinance(r) ? 'Admin' : l.label,
          status,
          actedBy: act ? name.get(act.memberId) ?? null : null,
          actedAt: act ? act.createdAt.toISOString() : null,
          comment: act?.comment ?? null,
        };
      });
      return {
        id: r.id,
        docType: r.docType,
        docId: r.docId,
        projectId: r.projectId,
        projectName: r.projectId ? projectName.get(r.projectId) ?? null : null,
        title: r.title,
        amount: r.amount === null ? null : Number(r.amount),
        status: r.status,
        currentLevel: r.currentLevel,
        requestedBy: name.get(r.requestedById) ?? 'Unknown',
        createdAt: r.createdAt.toISOString(),
        decidedAt: r.decidedAt?.toISOString() ?? null,
        canAct: r.status === 'pending' && this.actingLevel(r, levels, member) !== null,
        steps,
        reason: r.reason,
        link: [r.link, r.docType === 'payment_request' ? paymentRequestLink(r.companyId, r.projectId, r.docId) : null].find((l) => l && canOpenLink(member, l)) ?? '',
      };
    });
  }

  /** The level the member would approve at, or null if they can't act. */
  actingLevel(
    request: Pick<RequestRow, 'status' | 'currentLevel' | 'requestedById' | 'allowSkip' | 'docType' | 'projectId'>,
    levels: LevelSnapshot[],
    member: MemberContext,
  ): number | null {
    if (request.status !== 'pending') return null;
    if (member.isAdmin) return request.currentLevel;
    if (request.requestedById === member.id) return null;
    if (inCompanyFinance(request)) return hasPermission(member, 'companyFinance', 'approve') ? request.currentLevel : null;
    const matches = (l: LevelSnapshot) => (l.roleId && l.roleId === member.roleId) || (l.memberId && l.memberId === member.id);
    const current = levels[request.currentLevel - 1];
    if (current && matches(current)) return request.currentLevel;
    const later = levels.filter((l) => l.level > request.currentLevel && matches(l));
    if (later.length && request.allowSkip) return later[later.length - 1].level;
    return null;
  }

  private async snapshot(companyId: string, levels: { level: number; roleId: string | null; memberId: string | null }[], tx: Tx): Promise<LevelSnapshot[]> {
    const roleIds = levels.map((l) => l.roleId).filter(Boolean) as string[];
    const memberIds = levels.map((l) => l.memberId).filter(Boolean) as string[];
    const [roles, members] = await Promise.all([
      tx.role.findMany({ where: { companyId, id: { in: roleIds } }, select: { id: true, name: true } }),
      tx.companyMember.findMany({ where: { companyId, id: { in: memberIds } }, select: { id: true, user: { select: { name: true } } } }),
    ]);
    const roleName = new Map(roles.map((r) => [r.id, r.name]));
    const memberName = new Map(members.map((m) => [m.id, m.user.name]));
    return levels.map((l, i) => ({
      level: i + 1,
      roleId: l.roleId,
      memberId: l.memberId,
      label: l.roleId ? roleName.get(l.roleId) ?? 'Removed role' : memberName.get(l.memberId!) ?? 'Removed member',
    }));
  }

  private async notifyLevel(
    companyId: string,
    level: LevelSnapshot | undefined,
    doc: ApprovalDocument,
    exclude: string,
    tx: Tx,
  ) {
    if (!level) return;
    const finance = inCompanyFinance(doc);
    const send = (ids: string[], link: string | null) =>
      this.notifications.notify(
        companyId,
        ids.filter((id) => id !== exclude),
        { type: 'approval_needed', title: `Approval needed: ${doc.title}`, body: `Level ${level.level} · ${level.label}`, link },
        tx,
      );
    if (finance) {
      await send(await this.notifications.admins(companyId, tx), `/c/${companyId}/approvals`);
      await send(await this.notifications.financeApprovers(companyId, doc.projectId ?? null, tx), doc.link);
      return;
    }
    await send(
      level.memberId ? [level.memberId] : level.roleId ? await this.notifications.membersWithRole(companyId, level.roleId, tx) : await this.notifications.admins(companyId, tx),
      doc.link,
    );
  }
}
