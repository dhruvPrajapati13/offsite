import { Module } from '@nestjs/common';
import { BillingService } from './billing.service.js';
import { BoqController, BudgetController } from './boq.controller.js';
import { BoqService } from './boq.service.js';
import { CommercialService } from './commercial.service.js';

/** BOQ, project budget and client billing. */
@Module({
  controllers: [BoqController, BudgetController],
  providers: [BoqService, BillingService, CommercialService],
  exports: [BoqService, CommercialService],
})
export class BoqModule {}
