import { Module } from '@nestjs/common';
import { MaterialLibraryController } from './library.controller.js';
import { ProjectMaterialsController } from './project-materials.controller.js';
import { MaterialRequestsController } from './requests.controller.js';
import { MaterialEntriesController } from './entries.controller.js';
import { MaterialBillsController } from './bills.controller.js';
import { StockService } from './stock.service.js';
import { MaterialRequestsService } from './requests.service.js';
import { MaterialEntriesService } from './entries.service.js';
import { MaterialBillsService } from './bills.service.js';

/** Material section: library, project stock, requests with approval, stock entries, bills and returns. */
@Module({
  controllers: [MaterialLibraryController, ProjectMaterialsController, MaterialRequestsController, MaterialEntriesController, MaterialBillsController],
  providers: [StockService, MaterialRequestsService, MaterialEntriesService, MaterialBillsService],
  exports: [StockService],
})
export class MaterialsModule {}
