import { BadRequestException } from '@nestjs/common';
import type { Prisma } from '../generated/prisma/client.js';
import type { PrismaService } from '../prisma/prisma.service.js';

export type Tx = Prisma.TransactionClient | PrismaService;

/** 400 with one field error, shown next to that field in the web forms. */
export const fieldError = (path: string, message: string) => new BadRequestException({ message, errors: [{ path, message }] });

/** Formats a quantity like the UI: up to 3 decimals, no trailing zeros. */
export const fmtQty = (n: number) => String(Math.round(n * 1000) / 1000);

/** Held while a project's purchase orders change, are received against or billed, so quantities can't be promised twice. */
export const ordersKey = (projectId: string) => `orders:${projectId}`;

export const MATERIAL_SELECT = {
  id: true,
  version: true,
  name: true,
  unit: true,
  specs: true,
  hsnCode: true,
  category: { select: { id: true, name: true } },
} as const;
