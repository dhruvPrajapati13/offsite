import { BadRequestException } from '@nestjs/common';
import { nextDocNumber } from '@offsite/shared';
import type { Prisma } from '../generated/prisma/client.js';
import type { PrismaService } from '../prisma/prisma.service.js';

export type Tx = Prisma.TransactionClient | PrismaService;

/** 400 with one field error, shown next to that field in the web forms. */
export const fieldError = (path: string, message: string) => new BadRequestException({ message, errors: [{ path, message }] });

/** Formats a quantity like the UI: up to 3 decimals, no trailing zeros. */
export const fmtQty = (n: number) => String(Math.round(n * 1000) / 1000);

/** Next number for a document series in the company, e.g. MR-13. */
export async function nextNumber(tx: Tx, companyId: string, prefix: 'MR' | 'GRN' | 'DC' | 'MRET') {
  const like = { startsWith: `${prefix}-` };
  const rows =
    prefix === 'MR'
      ? await tx.materialRequest.findMany({ where: { companyId, number: like }, select: { number: true } })
      : await tx.materialEntry.findMany({ where: { companyId, number: like }, select: { number: true } });
  return nextDocNumber(prefix, rows.map((r) => r.number ?? ''));
}

export const MATERIAL_SELECT = {
  id: true,
  name: true,
  unit: true,
  specs: true,
  hsnCode: true,
  category: { select: { id: true, name: true } },
} as const;
