import { HttpException, HttpStatus, Injectable } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service.js';

export const MAX_FAILURES = 10;
export const WINDOW_MINUTES = 15;

/**
 * Limits password guesses per account. Kept in the database so it holds across restarts and several API servers;
 * per-IP limits are on the routes themselves.
 */
@Injectable()
export class LoginLimiter {
  constructor(private readonly prisma: PrismaService) {}

  /** Counts an attempt before the password is checked, so guesses sent together are all counted. */
  async attempt(key: string, what = 'wrong passwords') {
    const cutoff = this.cutoff().toISOString();
    const now = new Date().toISOString();
    const [row] = await this.prisma.$queryRaw<{ failures: number }[]>`
      INSERT INTO "LoginAttempt" ("email", "failures", "windowStart") VALUES (${key}, 1, ${now}::timestamp)
      ON CONFLICT ("email") DO UPDATE SET
        "failures" = CASE WHEN "LoginAttempt"."windowStart" < ${cutoff}::timestamp THEN 1 ELSE "LoginAttempt"."failures" + 1 END,
        "windowStart" = CASE WHEN "LoginAttempt"."windowStart" < ${cutoff}::timestamp THEN ${now}::timestamp ELSE "LoginAttempt"."windowStart" END
      RETURNING "failures"`;
    if (row.failures > MAX_FAILURES) {
      throw new HttpException(`Too many ${what}. Try again in ${WINDOW_MINUTES} minutes.`, HttpStatus.TOO_MANY_REQUESTS);
    }
  }

  /** The right password was given: start again from zero, and drop windows that have ended. */
  async succeeded(key: string) {
    await this.prisma.loginAttempt.deleteMany({ where: { OR: [{ email: key }, { windowStart: { lt: this.cutoff() } }] } });
  }

  private cutoff() {
    return new Date(Date.now() - WINDOW_MINUTES * 60_000);
  }
}
