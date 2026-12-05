import { Global, Module } from '@nestjs/common';
import { FilesService } from './files/files.service.js';
import { StorageService } from './files/storage.service.js';
import { AttachmentsService } from './files/attachments.service.js';
import { ApprovalsService } from './approvals/approvals.service.js';
import { NotificationsService } from './approvals/notifications.service.js';
import { TransactionsService } from './transactions/transactions.service.js';

/** Services every feature module may use: files, attachments, approvals, notifications and transaction posting. */
@Global()
@Module({
  providers: [FilesService, StorageService, AttachmentsService, ApprovalsService, NotificationsService, TransactionsService],
  exports: [FilesService, StorageService, AttachmentsService, ApprovalsService, NotificationsService, TransactionsService],
})
export class CoreModule {}
