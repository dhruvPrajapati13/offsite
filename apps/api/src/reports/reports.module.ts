import { Module } from '@nestjs/common';
import { BoqModule } from '../boq/boq.module.js';
import { ReportsController } from './reports.controller.js';
import { ReportsService } from './reports.service.js';

/** Milestone 4: the Reports section (catalogue, results, Excel export). */
@Module({
  imports: [BoqModule],
  controllers: [ReportsController],
  providers: [ReportsService],
})
export class ReportsModule {}
