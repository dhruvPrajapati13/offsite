-- CreateEnum
CREATE TYPE "MaterialRequestStatus" AS ENUM ('pending', 'approved', 'rejected');

-- CreateEnum
CREATE TYPE "MaterialEntryType" AS ENUM ('received', 'transfer_in', 'used', 'wastage', 'transfer_out', 'returned');

-- AlterEnum
ALTER TYPE "ApprovalDocType" ADD VALUE 'material_request';

-- AlterEnum
-- This migration adds more than one value to an enum.
-- With PostgreSQL versions 11 and earlier, this is not possible
-- in a single migration. This can be worked around by creating
-- multiple migrations, each migration adding only one value to
-- the enum.


ALTER TYPE "TransactionType" ADD VALUE 'material_return';
ALTER TYPE "TransactionType" ADD VALUE 'material_transfer';

-- AlterTable
ALTER TABLE "PaymentRequest" ADD COLUMN     "billId" UUID;

-- AlterTable
ALTER TABLE "Transaction" ADD COLUMN     "extras" JSONB;

-- AlterTable
ALTER TABLE "TransactionItem" ADD COLUMN     "discount" DECIMAL(5,2) NOT NULL DEFAULT 0,
ADD COLUMN     "gstRate" DECIMAL(5,2) NOT NULL DEFAULT 0,
ADD COLUMN     "materialId" UUID,
ADD COLUMN     "receivedLineId" UUID;

-- CreateTable
CREATE TABLE "MaterialCategory" (
    "id" UUID NOT NULL,
    "companyId" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "deletedAt" TIMESTAMP(3),

    CONSTRAINT "MaterialCategory_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Material" (
    "id" UUID NOT NULL,
    "companyId" UUID NOT NULL,
    "categoryId" UUID,
    "name" TEXT NOT NULL,
    "unit" TEXT NOT NULL,
    "specs" TEXT,
    "hsnCode" TEXT,
    "createdById" UUID,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "deletedAt" TIMESTAMP(3),

    CONSTRAINT "Material_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ProjectMaterial" (
    "projectId" UUID NOT NULL,
    "materialId" UUID NOT NULL,
    "estimatedQty" DECIMAL(14,3) NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ProjectMaterial_pkey" PRIMARY KEY ("projectId","materialId")
);

-- CreateTable
CREATE TABLE "MaterialRequest" (
    "id" UUID NOT NULL,
    "companyId" UUID NOT NULL,
    "projectId" UUID NOT NULL,
    "number" TEXT NOT NULL,
    "date" DATE NOT NULL,
    "notes" TEXT,
    "status" "MaterialRequestStatus" NOT NULL DEFAULT 'pending',
    "createdById" UUID NOT NULL,
    "decidedById" UUID,
    "decidedAt" TIMESTAMP(3),
    "decisionComment" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "deletedAt" TIMESTAMP(3),

    CONSTRAINT "MaterialRequest_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "MaterialRequestLine" (
    "id" UUID NOT NULL,
    "requestId" UUID NOT NULL,
    "materialId" UUID NOT NULL,
    "quantity" DECIMAL(14,3) NOT NULL,
    "specs" TEXT,
    "orderedAt" TIMESTAMP(3),
    "orderedPartyId" UUID,
    "sort" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "MaterialRequestLine_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "MaterialEntry" (
    "id" UUID NOT NULL,
    "companyId" UUID NOT NULL,
    "projectId" UUID NOT NULL,
    "type" "MaterialEntryType" NOT NULL,
    "number" TEXT,
    "date" DATE NOT NULL,
    "partyId" UUID,
    "taskId" UUID,
    "equipment" TEXT,
    "deliveryChallan" TEXT,
    "vehicleNo" TEXT,
    "eWayBillNo" TEXT,
    "reference" TEXT,
    "costCodeId" UUID,
    "notes" TEXT,
    "toProjectId" UUID,
    "sourceEntryId" UUID,
    "billId" UUID,
    "transactionId" UUID,
    "charges" DECIMAL(16,2) NOT NULL DEFAULT 0,
    "createdById" UUID NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "deletedAt" TIMESTAMP(3),

    CONSTRAINT "MaterialEntry_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "MaterialEntryLine" (
    "id" UUID NOT NULL,
    "entryId" UUID NOT NULL,
    "materialId" UUID NOT NULL,
    "quantity" DECIMAL(14,3) NOT NULL,
    "defectQty" DECIMAL(14,3) NOT NULL DEFAULT 0,
    "rate" DECIMAL(16,2),
    "gstRate" DECIMAL(5,2) NOT NULL DEFAULT 0,
    "discount" DECIMAL(5,2) NOT NULL DEFAULT 0,
    "amount" DECIMAL(16,2),
    "specs" TEXT,
    "requestLineId" UUID,
    "billedById" UUID,
    "sort" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "MaterialEntryLine_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "MaterialCategory_companyId_idx" ON "MaterialCategory"("companyId");

-- CreateIndex
CREATE INDEX "Material_companyId_categoryId_idx" ON "Material"("companyId", "categoryId");

-- CreateIndex
CREATE INDEX "MaterialRequest_companyId_projectId_status_idx" ON "MaterialRequest"("companyId", "projectId", "status");

-- CreateIndex
CREATE INDEX "MaterialRequestLine_materialId_idx" ON "MaterialRequestLine"("materialId");

-- CreateIndex
CREATE INDEX "MaterialEntry_companyId_projectId_date_idx" ON "MaterialEntry"("companyId", "projectId", "date");

-- CreateIndex
CREATE INDEX "MaterialEntry_toProjectId_idx" ON "MaterialEntry"("toProjectId");

-- CreateIndex
CREATE INDEX "MaterialEntry_sourceEntryId_idx" ON "MaterialEntry"("sourceEntryId");

-- CreateIndex
CREATE INDEX "MaterialEntryLine_materialId_idx" ON "MaterialEntryLine"("materialId");

-- CreateIndex
CREATE INDEX "MaterialEntryLine_billedById_idx" ON "MaterialEntryLine"("billedById");

-- CreateIndex
CREATE INDEX "MaterialEntryLine_requestLineId_idx" ON "MaterialEntryLine"("requestLineId");

-- CreateIndex
CREATE INDEX "TransactionItem_materialId_idx" ON "TransactionItem"("materialId");

-- AddForeignKey
ALTER TABLE "Material" ADD CONSTRAINT "Material_categoryId_fkey" FOREIGN KEY ("categoryId") REFERENCES "MaterialCategory"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ProjectMaterial" ADD CONSTRAINT "ProjectMaterial_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ProjectMaterial" ADD CONSTRAINT "ProjectMaterial_materialId_fkey" FOREIGN KEY ("materialId") REFERENCES "Material"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MaterialRequest" ADD CONSTRAINT "MaterialRequest_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MaterialRequestLine" ADD CONSTRAINT "MaterialRequestLine_requestId_fkey" FOREIGN KEY ("requestId") REFERENCES "MaterialRequest"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MaterialRequestLine" ADD CONSTRAINT "MaterialRequestLine_materialId_fkey" FOREIGN KEY ("materialId") REFERENCES "Material"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MaterialEntry" ADD CONSTRAINT "MaterialEntry_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MaterialEntryLine" ADD CONSTRAINT "MaterialEntryLine_entryId_fkey" FOREIGN KEY ("entryId") REFERENCES "MaterialEntry"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MaterialEntryLine" ADD CONSTRAINT "MaterialEntryLine_materialId_fkey" FOREIGN KEY ("materialId") REFERENCES "Material"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MaterialEntryLine" ADD CONSTRAINT "MaterialEntryLine_requestLineId_fkey" FOREIGN KEY ("requestLineId") REFERENCES "MaterialRequestLine"("id") ON DELETE SET NULL ON UPDATE CASCADE;
