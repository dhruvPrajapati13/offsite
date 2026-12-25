import { BadRequestException, ForbiddenException, Injectable, NotFoundException, OnModuleInit } from '@nestjs/common';
import type { Response } from 'express';
import type { z } from 'zod';
import type { markOrderedSchema, materialRequestSchema, requestListQuerySchema } from '@offsite/shared';
import { PrismaService } from '../prisma/prisma.service.js';
import { AuditService } from '../common/audit.service.js';
import { isoDate } from '../common/assert.js';
import { nextCursor, page, type PageQuery } from '../common/paging.js';
import { userNames } from '../common/names.js';
import { hasPermission, type MemberContext } from '../common/request-context.js';
import { ApprovalsService } from '../approvals/approvals.service.js';
import { AttachmentsService } from '../files/attachments.service.js';
import type { Prisma } from '../generated/prisma/client.js';
import { claimDocNumber } from '../common/numbering.js';
import { WorkflowService } from '../common/workflow.service.js';
import type { OverLimit } from '../common/workflow.service.js';
import { lockKey } from '../common/locks.js';
import { fieldError, fmtQty } from './common.js';
import { StockService } from './stock.service.js';
import { orderedByRequestLine, receivedByRequestLine } from './queries.js';

type RequestBody = z.output<typeof materialRequestSchema>;
type ListQuery = z.output<typeof requestListQuerySchema>;

/**
 * Material requests. A request always starts Pending. With an approval rule for material requests the rule's
 * levels decide it; without one, a member with Project "approve" (or an Admin) approves or rejects it.
 * The person who raised it can't decide it unless they are an Admin.
 */
@Injectable()
export class MaterialRequestsService implements OnModuleInit {
  constructor(
    private readonly prisma: PrismaService,
    private readonly approvals: ApprovalsService,
    private readonly attachments: AttachmentsService,
    private readonly stock: StockService,
    private readonly audit: AuditService,
    private readonly workflow: WorkflowService,
  ) {}

  onModuleInit() {
    this.approvals.register('material_request', {
      onDecided: async ({ docId, status, decidedBy }, tx) => {
        await tx.materialRequest.update({ where: { id: docId }, data: { status, decidedById: decidedBy.id, decidedAt: new Date() } });
      },
    });
  }

  async create(member: MemberContext, projectId: string, body: RequestBody) {
    const id = await this.prisma.$transaction(async (tx) => {
      await this.stock.assertMaterials(tx, member.companyId, body.lines.map((l) => l.materialId));
      const reason = await this.overEstimate(tx, member, projectId, body);
      const number = await claimDocNumber(tx, member.companyId, 'MR', body.number);
      const r = await tx.materialRequest.create({
        data: {
          companyId: member.companyId,
          projectId,
          number,
          date: body.date,
          notes: body.notes,
          createdById: member.userId,
          lines: { create: body.lines.map((l, i) => ({ materialId: l.materialId, quantity: l.quantity, specs: l.specs, sort: i })) },
        },
      });
      await this.stock.ensureOnProject(tx, projectId, body.lines.map((l) => l.materialId));
      await this.attachments.claim(body.attachmentIds, { companyId: member.companyId, projectId, userId: member.userId }, { type: 'material_request', id: r.id }, tx);
      await this.approvals.submit(
        {
          companyId: member.companyId,
          docType: 'material_request',
          docId: r.id,
          projectId,
          title: `Material request ${number}`,
          link: `/c/${member.companyId}/p/${projectId}/material?requests=pending`,
          requestedBy: member,
          reason,
        },
        tx,
      );
      return r.id;
    });
    await this.audit.log({ companyId: member.companyId, userId: member.userId, entity: 'material_request', entityId: id, action: 'create', changes: body });
    return this.detail(member, projectId, id);
  }

  /** Refuses, or sends to approval, a request that takes a material past the project's estimate. */
  private async overEstimate(tx: Prisma.TransactionClient, member: MemberContext, projectId: string, body: RequestBody) {
    const mode = (await this.workflow.controls(member.companyId)).overEstimateRequests;
    if (mode === 'allow') return null;
    await lockKey(tx, `requests:${projectId}`);
    const materialId = { in: body.lines.map((l) => l.materialId) };
    const [estimates, asked] = await Promise.all([
      tx.projectMaterial.findMany({ where: { projectId, materialId, estimatedQty: { gt: 0 } }, select: { materialId: true, estimatedQty: true, material: { select: { name: true, unit: true } } } }),
      tx.materialRequestLine.groupBy({ by: ['materialId'], where: { materialId, request: { projectId, deletedAt: null, status: { not: 'rejected' } } }, _sum: { quantity: true } }),
    ]);
    const total = new Map(asked.map((a) => [a.materialId, Number(a._sum.quantity ?? 0)]));
    const over: OverLimit[] = [];
    body.lines.forEach((l, i) => {
      const now = Math.round(((total.get(l.materialId) ?? 0) + l.quantity) * 1000) / 1000;
      total.set(l.materialId, now);
      const e = estimates.find((x) => x.materialId === l.materialId);
      if (e && now > Number(e.estimatedQty)) over.push({ path: `lines.${i}.quantity`, message: `${e.material.name}: ${fmtQty(now)} ${e.material.unit} requested in all, ${fmtQty(Number(e.estimatedQty))} estimated` });
    });
    return this.workflow.over(mode, over, 'Above the estimate');
  }

  async find(member: MemberContext, projectId: string, requestId: string) {
    const r = await this.prisma.materialRequest.findFirst({ where: { id: requestId, companyId: member.companyId, projectId, deletedAt: null } });
    if (!r) throw new NotFoundException('Material request not found');
    return r;
  }

  async detail(member: MemberContext, projectId: string, requestId: string) {
    const r = await this.prisma.materialRequest.findFirst({
      where: { id: requestId, companyId: member.companyId, projectId, deletedAt: null },
      include: { lines: { include: { material: { select: { id: true, name: true, unit: true } } }, orderBy: { sort: 'asc' } } },
    });
    if (!r) throw new NotFoundException('Material request not found');
    const [names, files, approval, received, ordered] = await Promise.all([
      userNames(this.prisma, [r.createdById]),
      this.attachments.listFor('material_request', [r.id]),
      this.approvalView(member, r.id),
      receivedByRequestLine(this.prisma, r.lines.map((l) => l.id)),
      orderedByRequestLine(this.prisma, r.lines.map((l) => l.id)),
    ]);
    const decider = r.decidedById
      ? await this.prisma.companyMember.findUnique({ where: { id: r.decidedById }, select: { user: { select: { name: true } } } })
      : null;
    return {
      id: r.id,
      number: r.number,
      date: isoDate(r.date),
      notes: r.notes,
      status: r.status,
      requestedBy: names.get(r.createdById) ?? 'Unknown',
      createdAt: r.createdAt,
      decidedBy: decider?.user.name ?? null,
      decidedAt: r.decidedAt,
      decisionComment: r.decisionComment,
      canDecide: this.canDecide(member, r, approval),
      approval,
      attachments: files.get(r.id) ?? [],
      lines: r.lines.map((l) => ({
        id: l.id,
        material: l.material,
        quantity: Number(l.quantity),
        specs: l.specs,
        received: received.get(l.id) ?? 0,
        ordered: ordered.get(l.id)?.quantity ?? 0,
        orders: ordered.get(l.id)?.orders ?? [],
        orderedAt: l.orderedAt,
      })),
    };
  }

  /** One row per request line, for the Material requests drawer tabs. */
  async list(member: MemberContext, projectId: string, q: ListQuery & PageQuery, res: Response) {
    const status = q.tab === 'ordered' ? 'approved' : q.tab;
    const receivedLine = { entry: { deletedAt: null, type: 'received' as const } };
    const found = await this.prisma.materialRequestLine.findMany({
      where: {
        request: {
          companyId: member.companyId,
          projectId,
          status,
          deletedAt: null,
          ...(q.number ? { number: { contains: q.number, mode: 'insensitive' as const } } : {}),
        },
        ...(q.materialId ? { materialId: q.materialId } : {}),
        ...(q.categoryId ? { material: { categoryId: q.categoryId } } : {}),
        // Approved: nothing ordered or received yet. Ordered: either has started.
        ...(q.tab === 'approved' ? { orderedAt: null, received: { none: receivedLine } } : {}),
        ...(q.tab === 'ordered' ? { OR: [{ orderedAt: { not: null } }, { received: { some: receivedLine } }] } : {}),
      },
      include: {
        request: true,
        material: { select: { id: true, name: true, unit: true, category: { select: { id: true, name: true } } } },
      },
      orderBy: [{ request: { date: 'desc' } }, { request: { createdAt: 'desc' } }, { sort: 'asc' }, { id: 'asc' }],
      ...page(q),
    });
    const lines = nextCursor(res, found, q);
    const requestIds = [...new Set(lines.map((l) => l.requestId))];
    const partyIds = [...new Set(lines.map((l) => l.orderedPartyId).filter(Boolean))] as string[];
    const [received, levels, approvals, parties, names, ordered] = await Promise.all([
      receivedByRequestLine(this.prisma, lines.map((l) => l.id)),
      this.stock.levels(projectId, { materialIds: [...new Set(lines.map((l) => l.materialId))] }),
      this.approvalViews(member, requestIds),
      this.prisma.party.findMany({ where: { id: { in: partyIds } }, select: { id: true, name: true } }),
      userNames(this.prisma, lines.map((l) => l.request.createdById)),
      orderedByRequestLine(this.prisma, lines.map((l) => l.id)),
    ]);
    const party = new Map(parties.map((p) => [p.id, p]));
    return lines
      .map((l) => {
        const got = received.get(l.id) ?? 0;
        const approval = approvals.get(l.requestId) ?? null;
        return {
          lineId: l.id,
          requestId: l.requestId,
          number: l.request.number,
          date: isoDate(l.request.date),
          material: l.material,
          quantity: Number(l.quantity),
          specs: l.specs,
          received: got,
          fullyReceived: got >= Number(l.quantity),
          inStock: this.stock.level(levels, l.materialId).stock,
          status: l.request.status,
          requestedBy: names.get(l.request.createdById) ?? 'Unknown',
          orderedAt: l.orderedAt,
          /** Quantity on purchase orders, and which. */
          ordered: ordered.get(l.id)?.quantity ?? 0,
          orders: ordered.get(l.id)?.orders ?? [],
          orderedParty: l.orderedPartyId ? party.get(l.orderedPartyId) ?? null : null,
          approvalRequestId: approval?.status === 'pending' ? approval.id : null,
          canDecide: this.canDecide(member, l.request, approval),
        };
      });
  }

  async decide(member: MemberContext, projectId: string, requestId: string, decision: 'approve' | 'reject', comment: string | null) {
    const r = await this.find(member, projectId, requestId);
    if (r.status !== 'pending') throw new BadRequestException(`This request was already ${r.status}`);
    const pending = await this.prisma.approvalRequest.findFirst({ where: { docType: 'material_request', docId: r.id, status: 'pending' } });
    if (pending) {
      await this.approvals.decide(pending.id, member, decision, comment);
      // A multi-level rule may still be waiting on later levels; the handler updates the request when it's final.
      if (decision === 'reject' || (await this.prisma.approvalRequest.count({ where: { id: pending.id, status: 'approved' } }))) {
        await this.prisma.materialRequest.update({ where: { id: r.id }, data: { decisionComment: comment } });
      }
    } else {
      if (!this.canDecide(member, r, null)) throw new ForbiddenException("You can't approve this request");
      await this.prisma.materialRequest.update({
        where: { id: r.id },
        data: { status: decision === 'approve' ? 'approved' : 'rejected', decidedById: member.id, decidedAt: new Date(), decisionComment: comment },
      });
    }
    await this.audit.log({ companyId: member.companyId, userId: member.userId, entity: 'material_request', entityId: r.id, action: decision, changes: { comment } });
    return this.detail(member, projectId, r.id);
  }

  async markOrdered(member: MemberContext, projectId: string, body: z.output<typeof markOrderedSchema>) {
    if (body.partyId && !(await this.prisma.party.count({ where: { id: body.partyId, companyId: member.companyId, deletedAt: null } }))) {
      throw fieldError('partyId', 'Pick a valid party');
    }
    const lines = await this.prisma.materialRequestLine.findMany({
      where: { id: { in: body.lineIds }, request: { companyId: member.companyId, projectId, status: 'approved', deletedAt: null } },
      select: { id: true },
    });
    if (lines.length !== new Set(body.lineIds).size) throw fieldError('lineIds', 'Pick approved request items of this project');
    await this.prisma.materialRequestLine.updateMany({ where: { id: { in: body.lineIds } }, data: { orderedAt: new Date(), orderedPartyId: body.partyId } });
    if (body.partyId) {
      await this.prisma.projectParty.upsert({ where: { projectId_partyId: { projectId, partyId: body.partyId } }, create: { projectId, partyId: body.partyId }, update: {} });
    }
    return { ordered: lines.length };
  }

  async remove(member: MemberContext, projectId: string, requestId: string) {
    const r = await this.find(member, projectId, requestId);
    if (r.status !== 'pending') throw new BadRequestException('Only a pending request can be deleted');
    if (r.createdById !== member.userId && !hasPermission(member, 'project', 'delete')) throw new ForbiddenException("You can't delete this request");
    await this.prisma.$transaction(async (tx) => {
      await tx.materialRequest.update({ where: { id: r.id }, data: { deletedAt: new Date() } });
      await this.approvals.cancel('material_request', r.id, tx);
    });
    await this.audit.log({ companyId: member.companyId, userId: member.userId, entity: 'material_request', entityId: r.id, action: 'delete' });
  }

  private canDecide(member: MemberContext, r: { status: string; createdById: string }, approval: { status: string; canAct: boolean } | null) {
    if (r.status !== 'pending') return false;
    if (approval?.status === 'pending') return approval.canAct;
    if (member.isAdmin) return true;
    return r.createdById !== member.userId && hasPermission(member, 'project', 'approve');
  }

  private async approvalViews(member: MemberContext, requestIds: string[]) {
    const map = new Map<string, Awaited<ReturnType<ApprovalsService['toViews']>>[number]>();
    if (!requestIds.length) return map;
    const rows = await this.prisma.approvalRequest.findMany({
      where: { docType: 'material_request', docId: { in: requestIds } },
      include: { actions: true },
      orderBy: { createdAt: 'asc' },
    });
    for (const v of await this.approvals.toViews(rows as Prisma.ApprovalRequestGetPayload<{ include: { actions: true } }>[], member)) map.set(v.docId, v);
    return map;
  }

  private async approvalView(member: MemberContext, requestId: string) {
    return (await this.approvalViews(member, [requestId])).get(requestId) ?? null;
  }
}
