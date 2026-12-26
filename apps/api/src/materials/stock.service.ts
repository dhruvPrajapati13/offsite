import { Injectable } from '@nestjs/common';
import { STOCK_IN_TYPES, type MaterialEntryType } from '@offsite/shared';
import { PrismaService } from '../prisma/prisma.service.js';
import type { Prisma } from '../generated/prisma/client.js';
import { lockStock } from '../common/locks.js';
import { fieldError, fmtQty, type Tx } from './common.js';

export interface StockLevel {
  received: number;
  transferIn: number;
  used: number;
  wastage: number;
  transferOut: number;
  returned: number;
  sold: number;
  /** Received + transfer in (defective quantity not counted). */
  stockIn: number;
  stockOut: number;
  stock: number;
}

const empty = (): StockLevel => ({ received: 0, transferIn: 0, used: 0, wastage: 0, transferOut: 0, returned: 0, sold: 0, stockIn: 0, stockOut: 0, stock: 0 });
const KEY: Record<MaterialEntryType, keyof StockLevel> = {
  received: 'received',
  transfer_in: 'transferIn',
  used: 'used',
  wastage: 'wastage',
  transfer_out: 'transferOut',
  returned: 'returned',
  sold: 'sold',
};
const r3 = (n: number) => Math.round(n * 1000) / 1000;

/** Stock on a project, worked out from its material entries. */
@Injectable()
export class StockService {
  constructor(private readonly prisma: PrismaService) {}

  async levels(projectId: string, opts: { materialIds?: string[]; asOf?: Date; ignoreEntryId?: string; tx?: Tx } = {}) {
    const lines = await (opts.tx ?? this.prisma).materialEntryLine.findMany({
      where: {
        ...(opts.materialIds ? { materialId: { in: opts.materialIds } } : {}),
        entry: {
          projectId,
          deletedAt: null,
          ...(opts.asOf ? { date: { lte: opts.asOf } } : {}),
          ...(opts.ignoreEntryId ? { id: { not: opts.ignoreEntryId } } : {}),
        },
      },
      select: { materialId: true, quantity: true, defectQty: true, entry: { select: { type: true } } },
    });
    const map = new Map<string, StockLevel>();
    for (const l of lines) {
      const s = map.get(l.materialId) ?? empty();
      const type = l.entry.type as MaterialEntryType;
      const q = Number(l.quantity) - Number(l.defectQty);
      s[KEY[type]] = r3(s[KEY[type]] + q);
      if (STOCK_IN_TYPES.includes(type)) s.stockIn = r3(s.stockIn + q);
      else s.stockOut = r3(s.stockOut + q);
      s.stock = r3(s.stockIn - s.stockOut);
      map.set(l.materialId, s);
    }
    return map;
  }

  level(map: Map<string, StockLevel>, materialId: string) {
    return map.get(materialId) ?? empty();
  }

  /**
   * Refuses taking out more than is in stock. Lines of the same material are added up; the error points at the
   * line that goes over. Locks the project's stock, so the answer still holds when the entry is saved.
   */
  async assertAvailable(tx: Prisma.TransactionClient, projectId: string, lines: { materialId: string; quantity: number }[], path = 'lines') {
    await lockStock(tx, projectId);
    const ids = [...new Set(lines.map((l) => l.materialId))];
    const [levels, materials] = await Promise.all([
      this.levels(projectId, { materialIds: ids, tx }),
      tx.material.findMany({ where: { id: { in: ids } }, select: { id: true, unit: true } }),
    ]);
    const unit = new Map(materials.map((m) => [m.id, m.unit]));
    const taken = new Map<string, number>();
    lines.forEach((l, i) => {
      const total = r3((taken.get(l.materialId) ?? 0) + l.quantity);
      taken.set(l.materialId, total);
      const stock = this.level(levels, l.materialId).stock;
      if (total > stock + 1e-9) throw fieldError(`${path}.${i}.quantity`, `Only ${fmtQty(stock)} ${unit.get(l.materialId) ?? ''} in stock`.trim());
    });
  }

  /** After removing an entry that added stock, no material may end up below zero. */
  async assertRemovable(tx: Tx, projectId: string, entryId: string, materialIds: string[]) {
    const levels = await this.levels(projectId, { materialIds, ignoreEntryId: entryId, tx });
    for (const id of materialIds) {
      if (this.level(levels, id).stock < -1e-9) {
        throw fieldError('entry', 'This material has already been used or moved; delete those entries first');
      }
    }
  }

  /** Puts materials on the project's material list (no estimate yet). */
  async ensureOnProject(tx: Tx, projectId: string, materialIds: string[]) {
    const ids = [...new Set(materialIds)];
    if (!ids.length) return;
    await tx.projectMaterial.createMany({ data: ids.map((materialId) => ({ projectId, materialId })), skipDuplicates: true });
  }

  /** Every material id must be a live material of the company. */
  async assertMaterials(tx: Tx, companyId: string, materialIds: string[], path = 'lines') {
    const ids = [...new Set(materialIds)];
    const found = await tx.material.count({ where: { id: { in: ids }, companyId, deletedAt: null } });
    if (found !== ids.length) throw fieldError(path, 'Pick materials from the library');
  }
}
