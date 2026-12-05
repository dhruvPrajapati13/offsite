import { Module } from '@nestjs/common';
import { PayrollController } from './payroll.controller.js';
import { PayrollService } from './payroll.service.js';

/** Milestone 3: Payroll (templates, runs, advances, payslips, labour contractor settlement). */
@Module({
  controllers: [PayrollController],
  providers: [PayrollService],
})
export class PayrollModule {}
