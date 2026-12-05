import { Module } from '@nestjs/common';
import { FinanceController } from './finance.controller.js';
import { AccountsController } from './accounts.controller.js';
import { FinanceTransactionsController } from './finance-transactions.controller.js';
import { PaymentRequestsController } from './payment-requests.controller.js';
import { FinanceService } from './finance.service.js';

/** Milestone 3: company Finance — accounts and transfers, all transactions, payment requests, party balances. */
@Module({
  controllers: [FinanceController, AccountsController, FinanceTransactionsController, PaymentRequestsController],
  providers: [FinanceService],
})
export class FinanceModule {}
