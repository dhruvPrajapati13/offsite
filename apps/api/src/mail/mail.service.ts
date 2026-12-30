import { BadRequestException, Injectable, Logger, OnModuleDestroy, OnModuleInit, ServiceUnavailableException } from '@nestjs/common';
import { FileMailTransport, html, LogMailTransport, MailError, Mailer, SmtpTransport, type MailTransport } from '@nestjs/mail';
import { config } from '../config.js';
import { afterCommit } from '../common/unit-of-work.js';
import { PrismaService } from '../prisma/prisma.service.js';

export function mailTransport(): MailTransport {
  switch (config.mail.transport) {
    case 'off':
      return new LogMailTransport(); // never reached: nothing is sent while mail is off
    case 'file':
      return new FileMailTransport({ directory: config.mail.directory });
    case 'smtp':
      if (!config.mail.smtpUrl) throw new Error('SMTP_URL is required when MAIL_TRANSPORT is "smtp"');
      return new SmtpTransport({ url: config.mail.smtpUrl, pool: true });
    default:
      throw new Error(`MAIL_TRANSPORT must be "off", "file" or "smtp" (got "${config.mail.transport}")`);
  }
}

export interface Mail {
  to: { name: string; address: string };
  subject: string;
  /** Plain paragraphs. */
  lines: string[];
  /** Shown large, to be typed in. */
  code?: string;
  /** Shown in a box, like sign-in details. */
  details?: { label: string; value: string }[];
  /** Path in the web app (or a full URL) and the text of its button. */
  action?: { url: string; label: string };
}

const MAX_ATTEMPTS = 6;

/**
 * False for addresses that can never receive mail (RFC 2606), like the demo accounts at offsite.test. A real mail server
 * would only send each one back.
 */
export function deliverable(address: string) {
  return config.mail.transport !== 'smtp' || !/(@|\.)(test|example|invalid|localhost|example\.(com|net|org))$/i.test(address);
}

/**
 * Mail. Notifications are queued with the change they are about and sent once it is saved, with retries, so a slow mail
 * server never holds up or fails a save. Mail with a secret link is sent directly instead, so the link is never stored.
 */
@Injectable()
export class MailService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(MailService.name);
  private timer?: NodeJS.Timeout;
  private flushing?: Promise<void>;

  constructor(
    private readonly prisma: PrismaService,
    private readonly mailer: Mailer,
  ) {}

  get enabled() {
    return config.mail.transport !== 'off';
  }

  onModuleInit() {
    if (!this.enabled) return;
    this.timer = setInterval(() => void this.flush().then(() => this.clearSent()), 60_000);
    this.timer.unref();
  }

  async onModuleDestroy() {
    clearInterval(this.timer);
    await this.flushing;
  }

  /** Queues a notification for several people. */
  async queue(to: { name: string; address: string }[], mail: { subject: string; body?: string | null; link?: string | null }, tx: Pick<PrismaService, 'mailQueue'> = this.prisma) {
    const people = to.filter((t) => deliverable(t.address));
    if (!this.enabled || !people.length) return;
    await tx.mailQueue.createMany({ data: people.map((t) => ({ to: t.address, name: t.name, subject: mail.subject.slice(0, 200), body: mail.body ?? null, link: mail.link ?? null })) });
    afterCommit(() => void this.flush());
  }

  /** Sends once the current save is done. A failure is logged; the person who asked can send it again. */
  sendAfterCommit(mail: Mail) {
    if (!deliverable(mail.to.address)) return;
    afterCommit(() => {
      this.send(mail).catch((e: Error) => this.logger.warn(`Mail "${mail.subject}" was not sent: ${e.message}`));
    });
  }

  /** Sends now and waits, for mail the person needs before they can go on. Says so when it can't be sent. */
  async sendNow(mail: Mail) {
    this.assertDeliverable(mail.to.address);
    try {
      // Keep the wait for the mail server well inside the write transaction's 60s limit.
      const result = await this.send(mail, AbortSignal.timeout(15_000));
      if (!result.accepted.length) throw new Error('No accepted recipient');
    } catch (e) {
      const reason = e instanceof Error ? e.name : 'Unknown error';
      const code = e instanceof MailError && e.code ? ` (${e.code})` : '';
      this.logger.warn(`Mail transport did not confirm delivery: ${reason}${code}`);
      throw new ServiceUnavailableException('We couldn’t send the mail. Check the address and try again in a minute.');
    }
  }

  /** For an address someone typed in: refuses one that could never get the mail. */
  assertDeliverable(address: string) {
    if (deliverable(address)) return;
    const message = 'This address can’t receive mail. Use a real one.';
    throw new BadRequestException({ message, errors: [{ path: 'email', message }] });
  }

  /** Sends what is due. One run at a time here; other servers skip the rows this one holds. */
  flush() {
    this.flushing ??= this.sendDue()
      .catch((e: Error) => this.logger.warn(`Sending queued mail failed: ${e.message}`))
      .finally(() => (this.flushing = undefined));
    return this.flushing;
  }

  private async sendDue() {
    for (;;) {
      const now = new Date().toISOString();
      const lease = new Date(Date.now() + 5 * 60_000).toISOString();
      const due = await this.prisma.$queryRaw<{ id: string; to: string; name: string; subject: string; body: string | null; link: string | null; attempts: number }[]>`
        UPDATE "MailQueue" SET "attempts" = "attempts" + 1, "nextAttemptAt" = ${lease}::timestamp WHERE "id" IN (
          SELECT "id" FROM "MailQueue" WHERE "sentAt" IS NULL AND "attempts" < ${MAX_ATTEMPTS} AND "nextAttemptAt" <= ${now}::timestamp
          ORDER BY "createdAt" LIMIT 20 FOR UPDATE SKIP LOCKED)
        RETURNING "id", "to", "name", "subject", "body", "link", "attempts"`;
      if (!due.length) return;
      for (const m of due) {
        try {
          await this.send({ to: { name: m.name, address: m.to }, subject: m.subject, lines: [m.subject, ...(m.body ? [m.body] : [])], ...(m.link ? { action: { url: m.link, label: 'Open in Offsite' } } : {}) });
          await this.prisma.mailQueue.update({ where: { id: m.id }, data: { sentAt: new Date(), lastError: null } });
        } catch (e) {
          const wait = 2 ** m.attempts * 60_000;
          await this.prisma.mailQueue.update({ where: { id: m.id }, data: { lastError: (e as Error).message.slice(0, 500), nextAttemptAt: new Date(Date.now() + wait) } });
        }
      }
    }
  }

  private async clearSent() {
    await this.prisma.mailQueue.deleteMany({ where: { createdAt: { lt: new Date(Date.now() - 30 * 86_400_000) } } }).catch(() => undefined);
  }

  private send(mail: Mail, signal?: AbortSignal) {
    const url = mail.action && (mail.action.url.startsWith('/') ? config.webOrigin + mail.action.url : mail.action.url);
    return this.mailer.send({
      signal,
      to: mail.to,
      subject: mail.subject,
      html: html`<!DOCTYPE html>
        <html><body style="margin:0;background:#f6f7f9;font-family:Arial,sans-serif;color:#1c2430">
          <div style="max-width:520px;margin:24px auto;background:#ffffff;border:1px solid #e4e7ec;border-radius:12px;padding:28px">
            <p style="margin:0 0 16px;font-weight:bold;font-size:18px">Offsite</p>
            <p style="margin:0 0 12px">Hi ${mail.to.name},</p>
            ${mail.lines.map((l) => html`<p style="margin:0 0 12px;line-height:1.5">${l}</p>`)}
            ${mail.code ? html`<p style="margin:20px 0;font-size:32px;font-weight:bold;letter-spacing:8px">${mail.code}</p>` : ''}
            ${
              mail.details
                ? html`<div style="margin:20px 0;padding:14px 16px;background:#f6f7f9;border:1px solid #e4e7ec;border-radius:8px">
                    ${mail.details.map((d) => html`<p style="margin:4px 0;line-height:1.5">${d.label}: <strong style="font-family:Consolas,monospace;font-size:16px">${d.value}</strong></p>`)}
                  </div>`
                : ''
            }
            ${url ? html`<p style="margin:20px 0"><a href="${url}" style="background:#1d4ed8;color:#ffffff;text-decoration:none;padding:10px 18px;border-radius:8px;display:inline-block">${mail.action!.label}</a></p>` : ''}
          </div>
        </body></html>`,
    });
  }
}
