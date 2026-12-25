-- AlterEnum
-- This migration adds more than one value to an enum.
-- With PostgreSQL versions 11 and earlier, this is not possible
-- in a single migration. This can be worked around by creating
-- multiple migrations, each migration adding only one value to
-- the enum.


ALTER TYPE "TransactionType" ADD VALUE 'debit_note';
ALTER TYPE "TransactionType" ADD VALUE 'credit_note';
ALTER TYPE "TransactionType" ADD VALUE 'write_off_payable';
ALTER TYPE "TransactionType" ADD VALUE 'write_off_receivable';

-- AlterEnum
-- This migration adds more than one value to an enum.
-- With PostgreSQL versions 11 and earlier, this is not possible
-- in a single migration. This can be worked around by creating
-- multiple migrations, each migration adding only one value to
-- the enum.


ALTER TYPE "ApprovalDocType" ADD VALUE 'purchase_order';
ALTER TYPE "ApprovalDocType" ADD VALUE 'work_order';

-- AlterTable
ALTER TABLE "Company" ADD COLUMN     "controls" JSONB NOT NULL DEFAULT '{}';

-- AlterTable
ALTER TABLE "Transaction" ADD COLUMN     "equipmentId" UUID,
ADD COLUMN     "workOrderId" UUID,
ADD COLUMN     "writeOffKind" TEXT;

-- AlterTable
ALTER TABLE "TransactionItem" ADD COLUMN     "workItemId" UUID;

-- AlterTable
ALTER TABLE "ApprovalRequest" ADD COLUMN     "reason" TEXT;

-- AlterTable
ALTER TABLE "MaterialEntry" ADD COLUMN     "equipmentId" UUID,
ADD COLUMN     "workOrderId" UUID;

-- AlterTable
ALTER TABLE "MaterialEntryLine" ADD COLUMN     "orderLineId" UUID;

-- CreateTable
CREATE TABLE "PurchaseOrder" (
    "id" UUID NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 1,
    "companyId" UUID NOT NULL,
    "projectId" UUID NOT NULL,
    "number" TEXT NOT NULL,
    "date" DATE NOT NULL,
    "vendorId" UUID NOT NULL,
    "deliveryDate" DATE,
    "deliverTo" TEXT,
    "status" TEXT NOT NULL DEFAULT 'open',
    "approvalStatus" "ApprovalStatus" NOT NULL DEFAULT 'approved',
    "interState" BOOLEAN NOT NULL DEFAULT false,
    "subtotal" DECIMAL(16,2) NOT NULL,
    "cgst" DECIMAL(16,2) NOT NULL DEFAULT 0,
    "sgst" DECIMAL(16,2) NOT NULL DEFAULT 0,
    "igst" DECIMAL(16,2) NOT NULL DEFAULT 0,
    "charges" DECIMAL(16,2) NOT NULL DEFAULT 0,
    "roundOff" DECIMAL(16,2) NOT NULL DEFAULT 0,
    "total" DECIMAL(16,2) NOT NULL,
    "terms" TEXT,
    "notes" TEXT,
    "createdById" UUID NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "PurchaseOrder_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PurchaseOrderLine" (
    "id" UUID NOT NULL,
    "orderId" UUID NOT NULL,
    "materialId" UUID NOT NULL,
    "requestLineId" UUID,
    "quantity" DECIMAL(14,3) NOT NULL,
    "rate" DECIMAL(16,2) NOT NULL,
    "discount" DECIMAL(5,2) NOT NULL DEFAULT 0,
    "gstRate" DECIMAL(5,2) NOT NULL DEFAULT 0,
    "amount" DECIMAL(16,2) NOT NULL,
    "specs" TEXT,
    "sort" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "PurchaseOrderLine_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "WorkOrder" (
    "id" UUID NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 1,
    "companyId" UUID NOT NULL,
    "projectId" UUID NOT NULL,
    "number" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "date" DATE NOT NULL,
    "partyId" UUID NOT NULL,
    "startDate" DATE,
    "endDate" DATE,
    "costCodeId" UUID,
    "retentionPct" DECIMAL(5,2) NOT NULL DEFAULT 0,
    "status" TEXT NOT NULL DEFAULT 'open',
    "approvalStatus" "ApprovalStatus" NOT NULL DEFAULT 'approved',
    "value" DECIMAL(16,2) NOT NULL,
    "terms" TEXT,
    "notes" TEXT,
    "createdById" UUID NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "WorkOrder_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "WorkOrderItem" (
    "id" UUID NOT NULL,
    "orderId" UUID NOT NULL,
    "boqItemId" UUID,
    "description" TEXT NOT NULL,
    "unit" TEXT NOT NULL,
    "quantity" DECIMAL(16,3) NOT NULL,
    "rate" DECIMAL(16,2) NOT NULL,
    "gstRate" DECIMAL(5,2) NOT NULL DEFAULT 0,
    "hsn" TEXT,
    "sort" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "WorkOrderItem_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "WorkMeasurement" (
    "id" UUID NOT NULL,
    "itemId" UUID NOT NULL,
    "date" DATE NOT NULL,
    "quantity" DECIMAL(16,3) NOT NULL,
    "note" TEXT,
    "createdById" UUID,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "WorkMeasurement_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Equipment" (
    "id" UUID NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 1,
    "companyId" UUID NOT NULL,
    "projectId" UUID,
    "name" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "category" TEXT,
    "make" TEXT,
    "model" TEXT,
    "measure" TEXT NOT NULL DEFAULT 'clock',
    "unit" TEXT NOT NULL,
    "fuelMaterialId" UUID,
    "expectedMileage" DECIMAL(12,3),
    "ownership" TEXT NOT NULL DEFAULT 'rented',
    "vendorId" UUID,
    "purchaseDate" DATE,
    "purchaseAmount" DECIMAL(16,2),
    "rentRate" DECIMAL(16,2),
    "rentPer" TEXT NOT NULL DEFAULT 'day',
    "serviceReading" DECIMAL(14,2),
    "serviceDate" DATE,
    "notes" TEXT,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "deletedAt" TIMESTAMP(3),

    CONSTRAINT "Equipment_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "EquipmentMove" (
    "id" UUID NOT NULL,
    "equipmentId" UUID NOT NULL,
    "projectId" UUID,
    "date" DATE NOT NULL,
    "note" TEXT,
    "createdById" UUID,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "EquipmentMove_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "EquipmentReading" (
    "id" UUID NOT NULL,
    "equipmentId" UUID NOT NULL,
    "projectId" UUID NOT NULL,
    "date" DATE NOT NULL,
    "shift" TEXT,
    "opening" DECIMAL(14,2),
    "closing" DECIMAL(14,2),
    "quantity" DECIMAL(14,2) NOT NULL,
    "idleHours" DECIMAL(5,2),
    "taskId" UUID,
    "operator" TEXT,
    "note" TEXT,
    "createdById" UUID,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "EquipmentReading_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "EquipmentDocument" (
    "id" UUID NOT NULL,
    "equipmentId" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "number" TEXT,
    "expiresOn" DATE,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "EquipmentDocument_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "EquipmentService" (
    "id" UUID NOT NULL,
    "equipmentId" UUID NOT NULL,
    "date" DATE NOT NULL,
    "reading" DECIMAL(14,2),
    "details" TEXT NOT NULL,
    "createdById" UUID,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "EquipmentService_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "PurchaseOrder_companyId_projectId_status_idx" ON "PurchaseOrder"("companyId", "projectId", "status");

-- CreateIndex
CREATE INDEX "PurchaseOrderLine_orderId_idx" ON "PurchaseOrderLine"("orderId");

-- CreateIndex
CREATE INDEX "PurchaseOrderLine_requestLineId_idx" ON "PurchaseOrderLine"("requestLineId");

-- CreateIndex
CREATE INDEX "WorkOrder_companyId_projectId_status_idx" ON "WorkOrder"("companyId", "projectId", "status");

-- CreateIndex
CREATE INDEX "WorkOrderItem_orderId_idx" ON "WorkOrderItem"("orderId");

-- CreateIndex
CREATE INDEX "WorkMeasurement_itemId_idx" ON "WorkMeasurement"("itemId");

-- CreateIndex
CREATE INDEX "Equipment_projectId_idx" ON "Equipment"("projectId");

-- CreateIndex
CREATE UNIQUE INDEX "Equipment_companyId_code_key" ON "Equipment"("companyId", "code");

-- CreateIndex
CREATE INDEX "EquipmentMove_equipmentId_idx" ON "EquipmentMove"("equipmentId");

-- CreateIndex
CREATE INDEX "EquipmentReading_equipmentId_date_idx" ON "EquipmentReading"("equipmentId", "date");

-- CreateIndex
CREATE INDEX "EquipmentReading_projectId_date_idx" ON "EquipmentReading"("projectId", "date");

-- CreateIndex
CREATE INDEX "EquipmentDocument_equipmentId_idx" ON "EquipmentDocument"("equipmentId");

-- CreateIndex
CREATE INDEX "EquipmentService_equipmentId_idx" ON "EquipmentService"("equipmentId");

-- CreateIndex
CREATE INDEX "Transaction_workOrderId_idx" ON "Transaction"("workOrderId");

-- CreateIndex
CREATE INDEX "Transaction_equipmentId_idx" ON "Transaction"("equipmentId");

-- CreateIndex
CREATE INDEX "MaterialEntryLine_orderLineId_idx" ON "MaterialEntryLine"("orderLineId");

-- AddForeignKey
ALTER TABLE "Transaction" ADD CONSTRAINT "Transaction_workOrderId_fkey" FOREIGN KEY ("workOrderId") REFERENCES "WorkOrder"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Transaction" ADD CONSTRAINT "Transaction_equipmentId_fkey" FOREIGN KEY ("equipmentId") REFERENCES "Equipment"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TransactionItem" ADD CONSTRAINT "TransactionItem_workItemId_fkey" FOREIGN KEY ("workItemId") REFERENCES "WorkOrderItem"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MaterialEntry" ADD CONSTRAINT "MaterialEntry_equipmentId_fkey" FOREIGN KEY ("equipmentId") REFERENCES "Equipment"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MaterialEntry" ADD CONSTRAINT "MaterialEntry_workOrderId_fkey" FOREIGN KEY ("workOrderId") REFERENCES "WorkOrder"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MaterialEntryLine" ADD CONSTRAINT "MaterialEntryLine_orderLineId_fkey" FOREIGN KEY ("orderLineId") REFERENCES "PurchaseOrderLine"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PurchaseOrder" ADD CONSTRAINT "PurchaseOrder_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PurchaseOrder" ADD CONSTRAINT "PurchaseOrder_vendorId_fkey" FOREIGN KEY ("vendorId") REFERENCES "Party"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PurchaseOrderLine" ADD CONSTRAINT "PurchaseOrderLine_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "PurchaseOrder"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PurchaseOrderLine" ADD CONSTRAINT "PurchaseOrderLine_materialId_fkey" FOREIGN KEY ("materialId") REFERENCES "Material"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PurchaseOrderLine" ADD CONSTRAINT "PurchaseOrderLine_requestLineId_fkey" FOREIGN KEY ("requestLineId") REFERENCES "MaterialRequestLine"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WorkOrder" ADD CONSTRAINT "WorkOrder_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WorkOrder" ADD CONSTRAINT "WorkOrder_partyId_fkey" FOREIGN KEY ("partyId") REFERENCES "Party"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WorkOrderItem" ADD CONSTRAINT "WorkOrderItem_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "WorkOrder"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WorkOrderItem" ADD CONSTRAINT "WorkOrderItem_boqItemId_fkey" FOREIGN KEY ("boqItemId") REFERENCES "BoqItem"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WorkMeasurement" ADD CONSTRAINT "WorkMeasurement_itemId_fkey" FOREIGN KEY ("itemId") REFERENCES "WorkOrderItem"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Equipment" ADD CONSTRAINT "Equipment_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Equipment" ADD CONSTRAINT "Equipment_vendorId_fkey" FOREIGN KEY ("vendorId") REFERENCES "Party"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Equipment" ADD CONSTRAINT "Equipment_fuelMaterialId_fkey" FOREIGN KEY ("fuelMaterialId") REFERENCES "Material"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "EquipmentMove" ADD CONSTRAINT "EquipmentMove_equipmentId_fkey" FOREIGN KEY ("equipmentId") REFERENCES "Equipment"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "EquipmentReading" ADD CONSTRAINT "EquipmentReading_equipmentId_fkey" FOREIGN KEY ("equipmentId") REFERENCES "Equipment"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "EquipmentReading" ADD CONSTRAINT "EquipmentReading_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "EquipmentDocument" ADD CONSTRAINT "EquipmentDocument_equipmentId_fkey" FOREIGN KEY ("equipmentId") REFERENCES "Equipment"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "EquipmentService" ADD CONSTRAINT "EquipmentService_equipmentId_fkey" FOREIGN KEY ("equipmentId") REFERENCES "Equipment"("id") ON DELETE CASCADE ON UPDATE CASCADE;

