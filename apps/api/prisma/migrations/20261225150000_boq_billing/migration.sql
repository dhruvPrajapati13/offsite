-- BOQ, project budget and client billing. Only adds: no existing amount or number changes.
-- AlterTable
ALTER TABLE "CostCode" ADD COLUMN     "groupId" UUID;

-- AlterTable
ALTER TABLE "Transaction" ADD COLUMN     "boqId" UUID,
ADD COLUMN     "igst" DECIMAL(16,2) NOT NULL DEFAULT 0,
ADD COLUMN     "interState" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "invoiceKind" TEXT,
ADD COLUMN     "retention" DECIMAL(16,2) NOT NULL DEFAULT 0,
ADD COLUMN     "retentionPct" DECIMAL(5,2) NOT NULL DEFAULT 0,
ADD COLUMN     "retentionReleasedAt" DATE;

-- AlterTable
ALTER TABLE "TransactionItem" ADD COLUMN     "boqItemId" UUID,
ADD COLUMN     "hsn" TEXT,
ADD COLUMN     "milestoneId" UUID;

-- CreateTable
CREATE TABLE "Boq" (
    "id" UUID NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 1,
    "companyId" UUID NOT NULL,
    "projectId" UUID NOT NULL,
    "number" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "date" DATE NOT NULL,
    "clientId" UUID,
    "status" TEXT NOT NULL DEFAULT 'draft',
    "discountPct" DECIMAL(5,2) NOT NULL DEFAULT 0,
    "retentionPct" DECIMAL(5,2) NOT NULL DEFAULT 0,
    "terms" TEXT,
    "notes" TEXT,
    "revision" INTEGER NOT NULL DEFAULT 0,
    "agreedValue" DECIMAL(16,2),
    "agreedAt" TIMESTAMP(3),
    "createdById" UUID,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "deletedAt" TIMESTAMP(3),

    CONSTRAINT "Boq_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "BoqSection" (
    "id" UUID NOT NULL,
    "boqId" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "sort" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "BoqSection_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "BoqItem" (
    "id" UUID NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 1,
    "boqId" UUID NOT NULL,
    "sectionId" UUID,
    "code" TEXT,
    "name" TEXT NOT NULL,
    "description" TEXT,
    "unit" TEXT NOT NULL,
    "nos" DECIMAL(14,3),
    "length" DECIMAL(14,3),
    "width" DECIMAL(14,3),
    "height" DECIMAL(14,3),
    "quantity" DECIMAL(16,3) NOT NULL,
    "unitCost" DECIMAL(16,2) NOT NULL DEFAULT 0,
    "markupPct" DECIMAL(9,2) NOT NULL DEFAULT 0,
    "saleRate" DECIMAL(16,2) NOT NULL DEFAULT 0,
    "gstRate" DECIMAL(5,2) NOT NULL DEFAULT 0,
    "hsn" TEXT,
    "costCodeId" UUID,
    "sort" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "BoqItem_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "BoqItemComponent" (
    "id" UUID NOT NULL,
    "itemId" UUID NOT NULL,
    "kind" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "unit" TEXT,
    "quantity" DECIMAL(14,3) NOT NULL,
    "rate" DECIMAL(16,2) NOT NULL,
    "sort" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "BoqItemComponent_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "BoqMilestone" (
    "id" UUID NOT NULL,
    "boqId" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "pct" DECIMAL(5,2),
    "amount" DECIMAL(16,2),
    "gstRate" DECIMAL(5,2) NOT NULL DEFAULT 0,
    "hsn" TEXT,
    "dueDate" DATE,
    "sort" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "BoqMilestone_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "BoqRevision" (
    "id" UUID NOT NULL,
    "boqId" UUID NOT NULL,
    "revision" INTEGER NOT NULL,
    "value" DECIMAL(16,2) NOT NULL,
    "snapshot" JSONB NOT NULL,
    "note" TEXT,
    "agreedById" UUID,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "BoqRevision_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "TaskBoqItem" (
    "id" UUID NOT NULL,
    "taskId" UUID NOT NULL,
    "boqItemId" UUID NOT NULL,
    "quantity" DECIMAL(16,3) NOT NULL,

    CONSTRAINT "TaskBoqItem_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "BoqMeasurement" (
    "id" UUID NOT NULL,
    "boqItemId" UUID NOT NULL,
    "date" DATE NOT NULL,
    "quantity" DECIMAL(16,3) NOT NULL,
    "note" TEXT,
    "createdById" UUID,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "BoqMeasurement_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ProjectBudgetLine" (
    "id" UUID NOT NULL,
    "projectId" UUID NOT NULL,
    "costCodeId" UUID,
    "amount" DECIMAL(16,2) NOT NULL,

    CONSTRAINT "ProjectBudgetLine_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ProformaInvoice" (
    "id" UUID NOT NULL,
    "companyId" UUID NOT NULL,
    "projectId" UUID NOT NULL,
    "boqId" UUID NOT NULL,
    "number" TEXT NOT NULL,
    "date" DATE NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'open',
    "body" JSONB NOT NULL,
    "detail" JSONB NOT NULL,
    "subtotal" DECIMAL(16,2) NOT NULL,
    "total" DECIMAL(16,2) NOT NULL,
    "invoiceId" UUID,
    "createdById" UUID,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ProformaInvoice_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "Boq_companyId_projectId_idx" ON "Boq"("companyId", "projectId");

-- CreateIndex
CREATE INDEX "BoqSection_boqId_idx" ON "BoqSection"("boqId");

-- CreateIndex
CREATE INDEX "BoqItem_boqId_idx" ON "BoqItem"("boqId");

-- CreateIndex
CREATE INDEX "BoqItemComponent_itemId_idx" ON "BoqItemComponent"("itemId");

-- CreateIndex
CREATE INDEX "BoqMilestone_boqId_idx" ON "BoqMilestone"("boqId");

-- CreateIndex
CREATE UNIQUE INDEX "BoqRevision_boqId_revision_key" ON "BoqRevision"("boqId", "revision");

-- CreateIndex
CREATE INDEX "TaskBoqItem_boqItemId_idx" ON "TaskBoqItem"("boqItemId");

-- CreateIndex
CREATE UNIQUE INDEX "TaskBoqItem_taskId_boqItemId_key" ON "TaskBoqItem"("taskId", "boqItemId");

-- CreateIndex
CREATE INDEX "BoqMeasurement_boqItemId_idx" ON "BoqMeasurement"("boqItemId");

-- CreateIndex
CREATE UNIQUE INDEX "ProjectBudgetLine_projectId_costCodeId_key" ON "ProjectBudgetLine"("projectId", "costCodeId");

-- CreateIndex
CREATE INDEX "ProformaInvoice_boqId_idx" ON "ProformaInvoice"("boqId");

-- CreateIndex
CREATE INDEX "Transaction_boqId_idx" ON "Transaction"("boqId");

-- CreateIndex
CREATE INDEX "TransactionItem_boqItemId_idx" ON "TransactionItem"("boqItemId");

-- CreateIndex
CREATE INDEX "TransactionItem_milestoneId_idx" ON "TransactionItem"("milestoneId");

-- AddForeignKey
ALTER TABLE "CostCode" ADD CONSTRAINT "CostCode_groupId_fkey" FOREIGN KEY ("groupId") REFERENCES "CostCode"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Transaction" ADD CONSTRAINT "Transaction_boqId_fkey" FOREIGN KEY ("boqId") REFERENCES "Boq"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TransactionItem" ADD CONSTRAINT "TransactionItem_boqItemId_fkey" FOREIGN KEY ("boqItemId") REFERENCES "BoqItem"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TransactionItem" ADD CONSTRAINT "TransactionItem_milestoneId_fkey" FOREIGN KEY ("milestoneId") REFERENCES "BoqMilestone"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Boq" ADD CONSTRAINT "Boq_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Boq" ADD CONSTRAINT "Boq_clientId_fkey" FOREIGN KEY ("clientId") REFERENCES "Party"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BoqSection" ADD CONSTRAINT "BoqSection_boqId_fkey" FOREIGN KEY ("boqId") REFERENCES "Boq"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BoqItem" ADD CONSTRAINT "BoqItem_boqId_fkey" FOREIGN KEY ("boqId") REFERENCES "Boq"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BoqItem" ADD CONSTRAINT "BoqItem_sectionId_fkey" FOREIGN KEY ("sectionId") REFERENCES "BoqSection"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BoqItemComponent" ADD CONSTRAINT "BoqItemComponent_itemId_fkey" FOREIGN KEY ("itemId") REFERENCES "BoqItem"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BoqMilestone" ADD CONSTRAINT "BoqMilestone_boqId_fkey" FOREIGN KEY ("boqId") REFERENCES "Boq"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BoqRevision" ADD CONSTRAINT "BoqRevision_boqId_fkey" FOREIGN KEY ("boqId") REFERENCES "Boq"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TaskBoqItem" ADD CONSTRAINT "TaskBoqItem_taskId_fkey" FOREIGN KEY ("taskId") REFERENCES "Task"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TaskBoqItem" ADD CONSTRAINT "TaskBoqItem_boqItemId_fkey" FOREIGN KEY ("boqItemId") REFERENCES "BoqItem"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BoqMeasurement" ADD CONSTRAINT "BoqMeasurement_boqItemId_fkey" FOREIGN KEY ("boqItemId") REFERENCES "BoqItem"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ProjectBudgetLine" ADD CONSTRAINT "ProjectBudgetLine_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ProformaInvoice" ADD CONSTRAINT "ProformaInvoice_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ProformaInvoice" ADD CONSTRAINT "ProformaInvoice_boqId_fkey" FOREIGN KEY ("boqId") REFERENCES "Boq"("id") ON DELETE CASCADE ON UPDATE CASCADE;


-- Invoice numbers already in use, so new invoices neither repeat them nor restart the series.
INSERT INTO "DocumentNumber" ("companyId", "series", "key", "number")
SELECT DISTINCT ON ("companyId", LOWER("reference")) "companyId", 'INV', LOWER("reference"), "reference"
FROM "Transaction" WHERE "type" = 'sales_invoice' AND "reference" IS NOT NULL AND "reference" <> ''
ORDER BY "companyId", LOWER("reference"), "createdAt"
ON CONFLICT DO NOTHING;

-- New modules on existing roles. Built-in roles get their defaults; Admins get everything.
UPDATE "Role" SET "permissions" = "permissions" || '{"boq":["view","create","edit","delete","approve"],"purchasing":["view","create","edit","delete","approve"],"subcontracts":["view","create","edit","delete","approve"],"equipment":["view","create","edit","delete","approve"]}'::jsonb
WHERE "isAdmin";
UPDATE "Role" SET "permissions" = "permissions" || '{"boq":["view","create","edit","approve"],"purchasing":["view","create","edit"],"subcontracts":["view","create","edit"],"equipment":["view","create","edit"]}'::jsonb
WHERE "isSystem" AND "key" = 'project_manager';
UPDATE "Role" SET "permissions" = "permissions" || '{"purchasing":["view"],"subcontracts":["view"],"equipment":["view","edit"]}'::jsonb
WHERE "isSystem" AND "key" = 'site_engineer';
UPDATE "Role" SET "permissions" = "permissions" || '{"boq":["view"],"purchasing":["view","create","edit"],"subcontracts":["view","create","edit"],"equipment":["view"]}'::jsonb
WHERE "isSystem" AND "key" = 'accountant';
-- Roles the company made itself: only those that already see both the project and its money, no further than they go there.
UPDATE "Role" SET "permissions" = "permissions" || '{"boq":["view"],"purchasing":["view"],"subcontracts":["view"],"equipment":["view"]}'::jsonb
WHERE NOT "isAdmin" AND NOT "isSystem" AND "permissions"->'project' ? 'view' AND "permissions"->'finance' ? 'view';
UPDATE "Role" SET "permissions" = "permissions" || '{"boq":["view","create","edit"],"purchasing":["view","create","edit"],"subcontracts":["view","create","edit"],"equipment":["view","create","edit"]}'::jsonb
WHERE NOT "isAdmin" AND NOT "isSystem" AND "permissions"->'project' ? 'edit' AND "permissions"->'finance' ? 'view' AND "permissions"->'finance' ? 'create';
