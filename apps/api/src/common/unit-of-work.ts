import { AsyncLocalStorage } from 'node:async_hooks';
import { ConflictException } from '@nestjs/common';
import type { Prisma } from '../generated/prisma/client.js';
import type { PrismaService } from '../prisma/prisma.service.js';

type Row = Record<string, unknown>;

/**
 * One write request: everything it saves (the record, postings, approval, notifications, audit entry) is in one database
 * transaction, opened by UnitOfWorkInterceptor. PrismaService uses `tx` for every query made while it is set.
 */
export interface Unit {
  tx: Prisma.TransactionClient;
  /** Rows as they were before this request first changed them, by id: the audit log's old values. */
  before: Map<string, { model: string; row: Row | null }>;
  /** The version of the record the user was looking at (If-Match header). */
  ifMatch: number | null;
  /** Run after the commit, outside the transaction (e.g. sending mail). */
  afterCommit: (() => void)[];
}

export const unitOfWork = new AsyncLocalStorage<Unit>();

/** Runs `fn` once the current request's changes are saved; at once when there is no open transaction. */
export function afterCommit(fn: () => void) {
  const unit = unitOfWork.getStore();
  if (unit) unit.afterCommit.push(fn);
  else fn();
}

type Delegate = { findUnique(args: { where: { id: string } }): Promise<Row | null> } & Record<string, unknown>;
const CHANGES = new Set(['update', 'updateMany', 'delete', 'deleteMany']);

/** The transaction client, remembering each row it is about to change by id. */
export function remembering(tx: Prisma.TransactionClient, before: Unit['before']): Prisma.TransactionClient {
  const wrapped = new Map<string, unknown>();
  const wrap = (model: string, delegate: Delegate) =>
    new Proxy(delegate, {
      get(target, prop) {
        const value = Reflect.get(target, prop, target);
        if (typeof prop !== 'string' || typeof value !== 'function') return value;
        const call = (value as (...a: unknown[]) => Promise<unknown>).bind(target);
        if (!CHANGES.has(prop)) return call;
        return (args: { where?: { id?: unknown } }) => {
          const id = args.where?.id;
          if (typeof id !== 'string' || before.has(id)) return call(args);
          return target.findUnique({ where: { id } }).then((row) => {
            if (!before.has(id)) before.set(id, { model, row });
            return call(args);
          });
        };
      },
    });
  return new Proxy(tx, {
    get(target, prop) {
      const value = Reflect.get(target, prop, target);
      if (typeof prop === 'string' && !prop.startsWith('$') && value && typeof value === 'object' && 'findUnique' in value) {
        if (!wrapped.has(prop)) wrapped.set(prop, wrap(prop, value as Delegate));
        return wrapped.get(prop);
      }
      return typeof value === 'function' ? value.bind(target) : value;
    },
  });
}

type Versioned =
  | 'transaction' | 'party' | 'project' | 'task' | 'todo' | 'boq' | 'boqItem' | 'material' | 'account' | 'worker' | 'role' | 'approvalRule' | 'company' | 'purchaseOrder' | 'workOrder' | 'equipment' | 'proformaInvoice';

/**
 * Call before saving an edit: refuses it when the record has changed since the user opened it, and moves its version on.
 * Clients send the version they loaded in If-Match; without the header the edit goes through as before.
 */
export async function claimVersion(prisma: PrismaService | Prisma.TransactionClient, model: Versioned, id: string) {
  const expected = unitOfWork.getStore()?.ifMatch ?? null;
  const delegate = prisma[model] as unknown as { updateMany(a: object): Promise<{ count: number }> };
  const { count } = await delegate.updateMany({ where: { id, ...(expected === null ? {} : { version: expected }) }, data: { version: { increment: 1 } } });
  if (!count) {
    throw new ConflictException({ statusCode: 409, code: 'STALE', message: 'Someone else changed this while you had it open. Reload to see their changes, then make yours again.' });
  }
}
