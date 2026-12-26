import { Module } from '@nestjs/common';
import { FinanceController } from './finance.controller.js';
import { AccountsController } from './accounts.controller.js';
import { FinanceTransactionsController } from './finance-transactions.controller.js';
import { PaymentRequestsController, ProjectPaymentRequestsController } from './payment-requests.controller.js';
import { PaymentRequestsService } from './payment-requests.service.js';
import { FinanceService } from './finance.service.js';

/** Milestone 3: company Finance — accounts and transfers, all transactions, payment requests, party balances. */
@Module({
  controllers: [FinanceController, AccountsController, FinanceTransactionsController, PaymentRequestsController, ProjectPaymentRequestsController],
  providers: [FinanceService, PaymentRequestsService],
})
export class FinanceModule {}
