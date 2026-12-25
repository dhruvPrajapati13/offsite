import { BadRequestException, Injectable } from '@nestjs/common';
import { readControls, type LimitMode, type WorkflowControls } from '@offsite/shared';
import { PrismaService } from '../prisma/prisma.service.js';
import type { MemberContext } from './request-context.js';
import { todayDate } from './today.js';

const badField = (path: string, message: string) => new BadRequestException({ message, errors: [{ path, message }] });

/** Something about an entry that goes past a limit, and the field to point at. */
export interface OverLimit {
  path: string;
  message: string;
}

/** Applies the company's workflow controls (Settings > Workflow controls). */
@Injectable()
export class WorkflowService {
  constructor(private readonly prisma: PrismaService) {}

  async controls(companyId: string): Promise<WorkflowControls> {
    const c = await this.prisma.company.findUniqueOrThrow({ where: { id: companyId }, select: { controls: true } });
    return readControls(c.controls);
  }

  /** Refuses adding, changing or deleting an entry dated before the allowed days. Admins may. Pass the old and the new date. */
  async assertDate(member: MemberContext, ...dates: (Date | null | undefined)[]) {
    if (member.isAdmin) return;
    const { backdateDays } = await this.controls(member.companyId);
    if (backdateDays === null) return;
    const earliest = new Date(todayDate().getTime() - backdateDays * 86_400_000);
    if (dates.some((d) => d && d < earliest)) {
      const span = backdateDays === 0 ? 'before today' : `more than ${backdateDays} day${backdateDays === 1 ? '' : 's'} old`;
      throw badField('date', `Entries ${span} are locked. Ask an Admin`);
    }
  }

  async assertCostCode(member: MemberContext, costCodeId: string | null) {
    if (!costCodeId && (await this.controls(member.companyId)).costCodeRequired) throw badField('costCodeId', 'Pick a cost code');
  }

  /** What to do about entries past a limit: throws when blocked; returns the reason when an approval is needed, else null. */
  over(mode: LimitMode, found: OverLimit[], reason: string): string | null {
    if (!found.length || mode === 'allow') return null;
    if (mode === 'block') throw badField(found[0].path, found[0].message);
    return `${reason}: ${found.map((f) => f.message).join('; ')}`.slice(0, 500);
  }
}
