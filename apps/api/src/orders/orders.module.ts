import { Module } from '@nestjs/common';
import { MaterialsModule } from '../materials/materials.module.js';
import { PurchaseOrdersController, WorkOrdersController } from './orders.controller.js';
import { PurchaseOrdersService } from './purchase-orders.service.js';
import { WorkOrdersService } from './work-orders.service.js';

/** Purchase orders to vendors and work orders to subcontractors. */
@Module({
  imports: [MaterialsModule],
  controllers: [PurchaseOrdersController, WorkOrdersController],
  providers: [PurchaseOrdersService, WorkOrdersService],
})
export class OrdersModule {}
