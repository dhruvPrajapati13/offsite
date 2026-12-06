import { BadRequestException, Injectable, NotFoundException, OnModuleInit } from '@nestjs/common';
import {
  computeTransactionTotals,
  GST_TYPES,
  ITEMISED_TYPES,
  MATERIAL_TRANSACTION_TYPES,
  TRANSACTION_TYPE_LABELS,
} from '@offsite/shared';
import type { z } from 'zod';
import type { transactionSchema } from '@offsite/shared';
import { PrismaService } from '../prisma/prisma.service.js';
import { AuditService } from '../common/audit.service.js';
import { isoDate, num } from '../common/assert.js';
import { userNames } from '../common/names.js';
import type { MemberContext } from '../common/request-context.js';
import { AttachmentsService } from '../files/attachments.service.js';
import { ApprovalsService } from '../approvals/approvals.service.js';
import { formatInr } from '../common/money.js';
import type { Prisma } from '../generated/prisma/client.js';

export type TransactionBody = z.output<typeof transactionSchema>;
export type TransactionRow = Prisma.TransactionGetPayload<{
  include: { party: { select: { id: true; name: true; type: true } }; items: true; account: { select: { id: true; name: true } }; project: { select: { id: true; name: true } } };
}>;
export const TRANSACTION_INCLUDE = {
  party: { select: { id: true, name: true, type: true } },
  items: true,
  account: { select: { id: true, name: true } },
  project: { select: { id: true, name: true } },
} as const;

/**
 * Writes transactions for both the project Transactions tab and company Finance (projectId null = office entry).
 * Every save goes through approval: with no matching rule the entry is approved at once; otherwise it stays
 * "pending" and doesn't count in balances until approved.
 */
@Injectable()
export class TransactionsService implements OnModuleInit {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly attachments: AttachmentsService,
    private readonly approvals: ApprovalsService,
  ) {}

  onModuleInit() {
    this.approvals.register('transaction', {
      onDecided: async ({ docId, status }, tx) => {
        await tx.transaction.update({ where: { id: docId }, data: { approvalStatus: status } });
      },
    });
  }

  toDto(t: TransactionRow, names: Map<string, string>) {
    return {
      id: t.id,
      type: t.type,
      date: isoDate(t.date),
      project: t.project,
      party: t.party,
      account: t.account,
      costCodeId: t.costCodeId,
      paymentMode: t.paymentMode,
      reference: t.reference,
      notes: t.notes,
      subtotal: num(t.subtotal)!,
      gstRate: num(t.gstRate)!,
      cgst: num(t.cgst)!,
      sgst: num(t.sgst)!,
      total: num(t.total)!,
      approvalStatus: t.approvalStatus,
      /** Made in the Material section (material purchase, return or transfer); changed only there. */
      isMaterial: (MATERIAL_TRANSACTION_TYPES as readonly string[]).includes(t.type) || t.items.some((i) => i.materialId),
      extras: (t.extras ?? null) as { charges: number; discount: number; deduction: number; roundOff: number; paidAmount?: number } | null,
      items: [...t.items]
        .sort((a, b) => a.sort - b.sort)
        .map((i) => ({
          id: i.id,
          description: i.description,
          quantity: num(i.quantity)!,
          unit: i.unit,
          rate: num(i.rate)!,
          amount: num(i.amount)!,
          materialId: i.materialId,
          gstRate: num(i.gstRate)!,
          discount: num(i.discount)!,
          receivedLineId: i.receivedLineId,
        })),
      createdById: t.createdById,
      createdByName: t.createdById ? names.get(t.createdById) ?? null : null,
      createdAt: t.createdAt,
    };
  }

  async detail(where: Prisma.TransactionWhereInput) {
    const t = await this.prisma.transaction.findFirst({ where, include: TRANSACTION_INCLUDE });
    if (!t) throw new NotFoundException('Transaction not found');
    const [names, files, approval] = await Promise.all([
      userNames(this.prisma, [t.createdById]),
      this.attachments.listFor('transaction', [t.id]),
      this.approvals.latestFor('transaction', [t.id]),
    ]);
    return { ...this.toDto(t, names), attachments: files.get(t.id) ?? [], approval: approval.get(t.id) ?? null };
  }

  /**
   * @param opts.preApproved skip the approval check, for entries made from something already approved
   *   (a paid payment request, a payroll run, a labour contractor settlement).
   */
  async create(member: MemberContext, projectId: string | null, body: TransactionBody, opts: { preApproved?: boolean; tx?: Prisma.TransactionClient } = {}) {
    await this.assertRefs(member, body);
    const totals = computeTransactionTotals(body);
    const write = async (tx: Prisma.TransactionClient) => {
      const t = await tx.transaction.create({
        data: {
          companyId: member.companyId,
          projectId,
          ...this.fields(body, totals),
          createdById: member.userId,
          items: { create: this.items(body, totals) },
        },
      });
      await this.linkParty(tx, projectId, body.partyId);
      await this.attachments.claim(body.attachmentIds, { companyId: member.companyId, projectId, userId: member.userId }, { type: 'transaction', id: t.id }, tx);
      if (!opts.preApproved) await this.submit(tx, member, t.id, projectId, body, totals.total);
      return t.id;
    };
    const id = opts.tx ? await write(opts.tx) : await this.prisma.$transaction(write);
    await this.audit.log({ companyId: member.companyId, userId: member.userId, entity: 'transaction', entityId: id, action: 'create', changes: { ...body, ...totals } });
    return id;
  }

  async update(member: MemberContext, existing: { id: string; type: string; projectId: string | null }, body: TransactionBody) {
    if (existing.type !== body.type) throw new BadRequestException('The type of a transaction can’t be changed');
    await this.assertRefs(member, body);
    const totals = computeTransactionTotals(body);
    const transactionId = existing.id;
    const projectId = existing.projectId;
    await this.prisma.$transaction(async (tx) => {
      await tx.transactionItem.deleteMany({ where: { transactionId } });
      await tx.transaction.update({ where: { id: transactionId }, data: { ...this.fields(body, totals), items: { create: this.items(body, totals) } } });
      await this.linkParty(tx, projectId, body.partyId);
      // attachmentIds is the full list to keep: drop the others, claim the new ones.
      const current = await tx.fileObject.findMany({ where: { ownerType: 'transaction', ownerId: transactionId, deletedAt: null }, select: { id: true } });
      const keep = new Set(body.attachmentIds);
      const dropped = current.filter((f) => !keep.has(f.id)).map((f) => f.id);
      if (dropped.length) await tx.fileObject.updateMany({ where: { id: { in: dropped } }, data: { deletedAt: new Date() } });
      const known = new Set(current.map((f) => f.id));
      await this.attachments.claim(
        body.attachmentIds.filter((id) => !known.has(id)),
        { companyId: member.companyId, projectId, userId: member.userId },
        { type: 'transaction', id: transactionId },
        tx,
      );
      // An edited entry goes through approval again.
      await this.submit(tx, member, transactionId, projectId, body, totals.total);
    });
    await this.audit.log({ companyId: member.companyId, userId: member.userId, entity: 'transaction', entityId: transactionId, action: 'update', changes: { ...body, ...totals } });
  }

  async remove(member: MemberContext, transactionId: string) {
    await this.prisma.$transaction(async (tx) => {
      await tx.transaction.update({ where: { id: transactionId }, data: { deletedAt: new Date() } });
      await this.approvals.cancel('transaction', transactionId, tx);
      // A deleted labour bill frees the attendance days it covered, so they can be billed again.
      const settlements = await tx.labourSettlement.findMany({ where: { transactionId }, select: { id: true } });
      if (settlements.length) {
        const ids = settlements.map((x) => x.id);
        await tx.attendance.updateMany({ where: { settlementId: { in: ids } }, data: { settlementId: null } });
        await tx.labourSettlement.deleteMany({ where: { id: { in: ids } } });
      }
    });
    await this.audit.log({ companyId: member.companyId, userId: member.userId, entity: 'transaction', entityId: transactionId, action: 'delete' });
  }

  /** Material bills, returns and transfers are changed from the Material section only. */
  async assertNotMaterial(t: { id: string; type: string }) {
    const material =
      (MATERIAL_TRANSACTION_TYPES as readonly string[]).includes(t.type) ||
      (await this.prisma.transactionItem.count({ where: { transactionId: t.id, materialId: { not: null } } })) > 0;
    if (material) throw new BadRequestException('This entry was made in the Material section; change or delete it there');
  }

  /** Starts approval for an entry written elsewhere (material bills and returns). */
  async submitForApproval(tx: Prisma.TransactionClient, member: MemberContext, id: string, projectId: string | null, title: string, total: number) {
    const status = await this.approvals.submit(
      {
        companyId: member.companyId,
        docType: 'transaction',
        docId: id,
        projectId,
        title,
        amount: total,
        link: projectId ? `/c/${member.companyId}/p/${projectId}/transaction?open=${id}` : `/c/${member.companyId}/finance/transactions?open=${id}`,
        requestedBy: member,
      },
      tx,
    );
    await tx.transaction.update({ where: { id }, data: { approvalStatus: status } });
  }

  private async submit(tx: Prisma.TransactionClient, member: MemberContext, id: string, projectId: string | null, body: TransactionBody, total: number) {
    const party = body.partyId ? await tx.party.findUnique({ where: { id: body.partyId }, select: { name: true } }) : null;
    const status = await this.approvals.submit(
      {
        companyId: member.companyId,
        docType: 'transaction',
        docId: id,
        projectId,
        title: `${TRANSACTION_TYPE_LABELS[body.type]} ${formatInr(total)}${party ? ` · ${party.name}` : ''}`,
        amount: total,
        link: projectId ? `/c/${member.companyId}/p/${projectId}/transaction?open=${id}` : `/c/${member.companyId}/finance/transactions?open=${id}`,
        requestedBy: member,
      },
      tx,
    );
    await tx.transaction.update({ where: { id }, data: { approvalStatus: status } });
  }

  private async linkParty(tx: Prisma.TransactionClient, projectId: string | null, partyId: string | null) {
    if (!projectId || !partyId) return;
    await tx.projectParty.upsert({ where: { projectId_partyId: { projectId, partyId } }, create: { projectId, partyId }, update: {} });
  }

  private fields(body: TransactionBody, totals: ReturnType<typeof computeTransactionTotals>) {
    return {
      type: body.type,
      date: body.date,
      partyId: body.partyId,
      costCodeId: body.costCodeId,
      accountId: body.accountId,
      paymentMode: body.paymentMode,
      reference: body.reference,
      notes: body.notes,
      gstRate: GST_TYPES.includes(body.type) ? body.gstRate : 0,
      subtotal: totals.subtotal,
      cgst: totals.cgst,
      sgst: totals.sgst,
      total: totals.total,
    };
  }

  private items(body: TransactionBody, totals: ReturnType<typeof computeTransactionTotals>) {
    if (!ITEMISED_TYPES.includes(body.type)) return [];
    return body.items.map((i, idx) => ({ description: i.description, quantity: i.quantity, unit: i.unit, rate: i.rate, amount: totals.items[idx].amount, sort: idx }));
  }

  private async assertRefs(member: MemberContext, body: TransactionBody) {
    const bad = (path: string, message: string) => new BadRequestException({ message, errors: [{ path, message }] });
    if (body.partyId && !(await this.prisma.party.count({ where: { id: body.partyId, companyId: member.companyId, deletedAt: null } }))) {
      throw bad('partyId', 'Pick a valid party');
    }
    if (body.costCodeId && !(await this.prisma.costCode.count({ where: { id: body.costCodeId, companyId: member.companyId, deletedAt: null } }))) {
      throw bad('costCodeId', 'Pick a valid cost code');
    }
    if (body.accountId && !(await this.prisma.account.count({ where: { id: body.accountId, companyId: member.companyId, deletedAt: null } }))) {
      throw bad('accountId', 'Pick a valid account');
    }
  }
}

