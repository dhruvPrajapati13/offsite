import { Global, Module } from '@nestjs/common';
import { MailModule } from '@nestjs/mail';
import { config } from './config.js';
import { MailService, mailTransport } from './mail/mail.service.js';
import { FilesService } from './files/files.service.js';
import { StorageService } from './files/storage.service.js';
import { WorkflowService } from './common/workflow.service.js';
import { AttachmentsService } from './files/attachments.service.js';
import { ApprovalsService } from './approvals/approvals.service.js';
import { NotificationsService } from './approvals/notifications.service.js';
import { TransactionsService } from './transactions/transactions.service.js';

/** Services every feature module may use: files, attachments, approvals, notifications and transaction posting. */
@Global()
@Module({
  // Checked at startup: a wrong MAIL_TRANSPORT or a missing SMTP_URL stops the app here, not at the first mail.
  imports: [MailModule.forRootAsync({ useFactory: () => ({ transport: mailTransport(), from: config.mail.from }) })],
  providers: [MailService, FilesService, StorageService, AttachmentsService, ApprovalsService, NotificationsService, WorkflowService, TransactionsService],
  exports: [MailService, FilesService, StorageService, AttachmentsService, ApprovalsService, NotificationsService, WorkflowService, TransactionsService],
})
export class CoreModule {}
