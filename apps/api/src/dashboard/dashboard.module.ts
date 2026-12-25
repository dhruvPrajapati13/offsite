import { Module } from '@nestjs/common';
import { BoqModule } from '../boq/boq.module.js';
import { DashboardController } from './dashboard.controller.js';
import { DashboardService } from './dashboard.service.js';

/** Milestone 4: company dashboard and project Overview dashboard. */
@Module({
  imports: [BoqModule],
  controllers: [DashboardController],
  providers: [DashboardService],
})
export class DashboardModule {}
