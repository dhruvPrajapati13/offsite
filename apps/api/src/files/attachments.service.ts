import { BadRequestException, Injectable } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service.js';
import { FilesService } from './files.service.js';

export type AttachmentOwner = 'task_progress' | 'task_delay' | 'todo' | 'todo_comment' | 'transaction' | 'payment_request' | 'leave_request' | 'material_request' | 'material_entry' | 'party_aadhaar' | 'party_pan' | 'purchase_order' | 'work_order' | 'equipment_document' | 'equipment_reading';
type Tx = Pick<PrismaService, 'fileObject'>;

/**
 * Photos and documents attached to records. The browser uploads first (unowned, purpose "attachment"),
 * then sends the file ids with the record; claim() binds them to it.
 */
@Injectable()
export class AttachmentsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly files: FilesService,
  ) {}

  async claim(
    ids: string[],
    ctx: { companyId: string; projectId: string | null; userId: string },
    owner: { type: AttachmentOwner; id: string },
    tx: Tx = this.prisma,
  ) {
    const unique = [...new Set(ids)];
    if (!unique.length) return;
    const res = await tx.fileObject.updateMany({
      where: {
        id: { in: unique },
        companyId: ctx.companyId,
        projectId: ctx.projectId,
        purpose: 'attachment',
        ownerId: null,
        createdById: ctx.userId,
        deletedAt: null,
      },
      data: { ownerType: owner.type, ownerId: owner.id },
    });
    if (res.count !== unique.length) throw new BadRequestException('An attachment is missing or already used; upload it again');
  }

  /** Makes a saved record's files exactly `ids`: drops the others and claims the new ones. */
  async sync(ids: string[], ctx: { companyId: string; projectId: string | null; userId: string }, owner: { type: AttachmentOwner; id: string }, tx: Tx = this.prisma) {
    const current = await tx.fileObject.findMany({ where: { ownerType: owner.type, ownerId: owner.id, deletedAt: null }, select: { id: true } });
    const keep = new Set(ids);
    const dropped = current.filter((f) => !keep.has(f.id)).map((f) => f.id);
    if (dropped.length) await tx.fileObject.updateMany({ where: { id: { in: dropped } }, data: { deletedAt: new Date() } });
    const known = new Set(current.map((f) => f.id));
    await this.claim(ids.filter((id) => !known.has(id)), ctx, owner, tx);
  }

  /** Attachments grouped by owner id. */
  async listFor(type: AttachmentOwner, ownerIds: string[]) {
    const map = new Map<string, ReturnType<FilesService['toDto']>[]>();
    if (!ownerIds.length) return map;
    const rows = await this.prisma.fileObject.findMany({
      where: { ownerType: type, ownerId: { in: ownerIds }, deletedAt: null },
      orderBy: { createdAt: 'asc' },
    });
    for (const r of rows) {
      const list = map.get(r.ownerId!) ?? [];
      list.push(this.files.toDto(r));
      map.set(r.ownerId!, list);
    }
    return map;
  }

  async removeFor(type: AttachmentOwner, ownerIds: string[], tx: Tx = this.prisma) {
    if (!ownerIds.length) return;
    await tx.fileObject.updateMany({ where: { ownerType: type, ownerId: { in: ownerIds } }, data: { deletedAt: new Date() } });
  }
}
