import { Injectable, Logger } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service.js';
import { unitOfWork } from './unit-of-work.js';

type Json = null | string | number | boolean | Json[] | { [k: string]: Json };
type Obj = { [k: string]: Json };

/** Never kept. */
const SECRET = /password|hash|token|secret/i;
/** Kept as their last four digits: enough to see that they changed. */
const PRIVATE = /^(pan|aadhaar|bankaccount|accountnumber|ifsc)$/i;
/** Change on every save, or say nothing. */
const NOISE = new Set(['id', 'companyId', 'createdAt', 'updatedAt', 'version', 'createdById']);

export function masked(value: unknown): Json {
  const plain = JSON.parse(JSON.stringify(value ?? null)) as Json;
  const walk = (v: Json, key = ''): Json => {
    if (v === null) return null;
    if (SECRET.test(key)) return '[hidden]';
    if (PRIVATE.test(key) && typeof v === 'string') return `••••${v.slice(-4)}`;
    if (Array.isArray(v)) return v.map((x) => walk(x, key));
    if (typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, walk(x, k)]));
    return v;
  };
  return walk(plain);
}

const useful = (row: Obj) => Object.fromEntries(Object.entries(row).filter(([k, v]) => !NOISE.has(k) && v !== null));

/** Only the columns that changed, old and new. A deleted record keeps everything it held. */
export function difference(before: unknown, after: unknown): { before: Obj; after: Obj | null } {
  const plain = (v: unknown) => JSON.parse(JSON.stringify(v ?? null)) as Obj | null;
  const old = plain(before) ?? {};
  const now = plain(after);
  if (!now || (now.deletedAt && !old.deletedAt)) return { before: useful(old), after: null };
  const keys = Object.keys(now).filter((k) => !NOISE.has(k) && JSON.stringify(old[k] ?? null) !== JSON.stringify(now[k] ?? null));
  return { before: Object.fromEntries(keys.map((k) => [k, old[k] ?? null])), after: Object.fromEntries(keys.map((k) => [k, now[k] ?? null])) };
}

@Injectable()
export class AuditService {
  private readonly logger = new Logger(AuditService.name);
  constructor(private readonly prisma: PrismaService) {}

  /**
   * Records a change, with what was sent and the old and new values of the record. In a write request it is part of the
   * request's transaction: if it can't be written, the change isn't saved either.
   */
  async log(params: { companyId: string; userId?: string | null; entity: string; entityId?: string | null; action: string; changes?: unknown }) {
    const unit = unitOfWork.getStore();
    const prior = params.entityId ? unit?.before.get(params.entityId) : undefined;
    const write = async () => {
      let values: { before?: Obj; after?: Obj } = {};
      if (prior?.row) {
        const model = this.prisma[prior.model as 'party'] as unknown as { findUnique(a: object): Promise<unknown> };
        const d = difference(prior.row, await model.findUnique({ where: { id: params.entityId } }));
        values = { before: masked(d.before) as Obj, ...(d.after ? { after: masked(d.after) as Obj } : {}) };
      }
      await this.prisma.auditLog.create({
        data: {
          companyId: params.companyId,
          userId: params.userId ?? null,
          entity: params.entity,
          entityId: params.entityId ?? null,
          action: params.action,
          ...(params.changes === undefined ? {} : { changes: masked(params.changes) ?? undefined }),
          ...values,
        },
      });
    };
    if (unit) return write();
    try {
      await write();
    } catch (err) {
      this.logger.warn(`Audit write failed: ${(err as Error).message}`);
    }
  }
}
