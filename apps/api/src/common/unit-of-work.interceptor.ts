import { CallHandler, ExecutionContext, Injectable, NestInterceptor, SetMetadata, UnprocessableEntityException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { createHash } from 'node:crypto';
import type { Response } from 'express';
import { from, lastValueFrom, type Observable } from 'rxjs';
import { Prisma } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import type { AppRequest } from './request-context.js';
import { remembering, unitOfWork, type Unit } from './unit-of-work.js';

const OWN_TRANSACTIONS = 'offsite:ownTransactions';
/** For writes that must not wait in one transaction: sign-in (failed attempts are kept) and uploads (slow storage). */
export const OwnTransactions = () => SetMetadata(OWN_TRANSACTIONS, true);

const READS = new Set(['GET', 'HEAD', 'OPTIONS']);
const KEEP_KEYS_MS = 24 * 3_600_000;

/**
 * Runs each write request in one database transaction, so a save, its postings and its audit entry are kept or undone
 * together. With an Idempotency-Key header, the same request sent again gets the first answer instead of saving twice.
 * The key is stored in the same transaction as the save, which a separate key store couldn't guarantee.
 */
@Injectable()
export class UnitOfWorkInterceptor implements NestInterceptor {
  constructor(
    private readonly prisma: PrismaService,
    private readonly reflector: Reflector,
  ) {}

  intercept(ctx: ExecutionContext, next: CallHandler): Observable<unknown> {
    if (ctx.getType() !== 'http') return next.handle();
    const req = ctx.switchToHttp().getRequest<AppRequest>();
    if (READS.has(req.method) || this.reflector.getAllAndOverride<boolean>(OWN_TRANSACTIONS, [ctx.getHandler(), ctx.getClass()])) return next.handle();
    return from(this.run(req, ctx.switchToHttp().getResponse<Response>(), next));
  }

  private async run(req: AppRequest, res: Response, next: CallHandler) {
    const afterCommit: Unit['afterCommit'] = [];
    const result = await this.prisma.$transaction(
      (raw) => {
        const before: Unit['before'] = new Map();
        return unitOfWork.run({ tx: remembering(raw, before), before, ifMatch: ifMatch(req), afterCommit }, async () => {
          const claim = await this.claimKey(raw, req);
          if (claim?.replay) {
            res.setHeader('Idempotent-Replayed', 'true');
            return claim.replay.body;
          }
          const body: unknown = await lastValueFrom(next.handle(), { defaultValue: undefined });
          if (claim) await raw.idempotencyKey.update({ where: { userId_key: claim.id }, data: { response: body === undefined ? Prisma.DbNull : (JSON.parse(JSON.stringify(body)) as Prisma.InputJsonValue) } });
          return body;
        });
      },
      { maxWait: 10_000, timeout: 60_000 },
    );
    for (const fn of afterCommit) fn();
    return result;
  }

  private async claimKey(tx: Prisma.TransactionClient, req: AppRequest) {
    const key = req.header('idempotency-key');
    if (!key || !req.user) return null;
    if (key.length > 100) throw new UnprocessableEntityException('The Idempotency-Key is too long');
    const id = { userId: req.user.id, key };
    const fingerprint = createHash('sha256').update(`${req.method} ${req.originalUrl}\n${JSON.stringify(req.body ?? null)}`).digest('hex');
    await tx.idempotencyKey.deleteMany({ where: { userId: id.userId, createdAt: { lt: new Date(Date.now() - KEEP_KEYS_MS) } } });
    // Waits here while the same key is being saved by another request.
    const { count } = await tx.idempotencyKey.createMany({ data: [{ ...id, fingerprint }], skipDuplicates: true });
    if (count) return { id };
    const row = await tx.idempotencyKey.findUniqueOrThrow({ where: { userId_key: id } });
    if (row.fingerprint !== fingerprint) throw new UnprocessableEntityException('This Idempotency-Key was used for a different request');
    return { id, replay: { body: row.response ?? undefined } };
  }
}

function ifMatch(req: AppRequest) {
  const v = /^(?:W\/)?"?(\d{1,9})"?$/.exec(req.header('if-match') ?? '');
  return v ? Number(v[1]) : null;
}
