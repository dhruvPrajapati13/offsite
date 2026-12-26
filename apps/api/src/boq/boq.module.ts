import { Module } from '@nestjs/common';
import { BillingService } from './billing.service.js';
import { BoqController, BudgetController } from './boq.controller.js';
import { BoqService } from './boq.service.js';
import { CommercialService } from './commercial.service.js';
import { CompanyProformasController, ProformasController } from './proformas.controller.js';
import { ProformasService } from './proformas.service.js';

/** BOQ, project budget and client billing. */
@Module({
  controllers: [BoqController, BudgetController, ProformasController, CompanyProformasController],
  providers: [BoqService, BillingService, CommercialService, ProformasService],
  exports: [BoqService, CommercialService],
})
export class BoqModule {}
