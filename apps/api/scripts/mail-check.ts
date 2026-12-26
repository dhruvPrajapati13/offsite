/**
 * Checks the mail settings in .env and sends one test mail: pnpm --filter api run mail:check you@example.com
 * Without an address it only signs in to the mail server.
 */
import 'dotenv/config';
import { NestFactory } from '@nestjs/core';
import { Mailer, MailModule, SmtpTransport } from '@nestjs/mail';

const { MAIL_TRANSPORT, SMTP_URL, MAIL_FROM } = process.env;
const to = process.argv[2];

function stop(message: string): never {
  console.error(message);
  process.exit(1);
}

if (MAIL_TRANSPORT !== 'smtp') stop(`MAIL_TRANSPORT is "${MAIL_TRANSPORT ?? 'off'}" in .env. Set it to "smtp" to send real mail.`);
if (!SMTP_URL) stop('Set SMTP_URL in .env, e.g. smtp://you%40gmail.com:APP_PASSWORD@smtp.gmail.com:587');
if (!MAIL_FROM) stop('Set MAIL_FROM in .env, e.g. Offsite <you@gmail.com>');

let transport: SmtpTransport;
try {
  transport = new SmtpTransport({ url: SMTP_URL });
} catch {
  // The error could repeat the address, which holds the password.
  stop('SMTP_URL can’t be read. In the user name and password, write @ as %40 and leave out spaces.');
}
try {
  await transport.verify();
  console.log('Signed in to the mail server.');
  if (to) {
    const app = await NestFactory.createApplicationContext(MailModule.forRoot({ transport, from: MAIL_FROM }), { logger: ['error'] });
    await app.get(Mailer).send({ to, subject: 'Offsite mail works', html: '<p>Offsite can send mail from this address.</p>' });
    console.log(`Sent a test mail to ${to}. Check the inbox, and the spam folder.`);
  }
} catch (e) {
  stop(`It didn’t work: ${(e as Error).message}\nFor Gmail, use an app password (myaccount.google.com/apppasswords), not your usual one.`);
} finally {
  await transport.close();
}
