-- AlterTable
ALTER TABLE "Transaction" ADD COLUMN     "chequeDate" DATE,
ADD COLUMN     "dueDate" DATE,
ADD COLUMN     "periodFrom" DATE,
ADD COLUMN     "periodTo" DATE,
ADD COLUMN     "taskId" UUID;

-- AlterTable
ALTER TABLE "Account" ADD COLUMN     "bankAddress" TEXT,
ADD COLUMN     "holderName" TEXT,
ADD COLUMN     "iban" TEXT,
ADD COLUMN     "overdraftLimit" DECIMAL(16,2),
ADD COLUMN     "upiId" TEXT;

-- AlterTable
ALTER TABLE "PaymentRequest" ADD COLUMN     "accountId" UUID,
ADD COLUMN     "boqId" UUID,
ADD COLUMN     "kind" TEXT NOT NULL DEFAULT 'other',
ADD COLUMN     "notes" TEXT,
ADD COLUMN     "number" TEXT,
ADD COLUMN     "orderId" UUID,
ADD COLUMN     "paymentMode" TEXT,
ADD COLUMN     "workOrderId" UUID;

-- AlterTable
ALTER TABLE "ProformaInvoice" ADD COLUMN     "clientId" UUID,
ADD COLUMN     "deletedAt" TIMESTAMP(3),
ADD COLUMN     "version" INTEGER NOT NULL DEFAULT 1,
ALTER COLUMN "boqId" DROP NOT NULL;

-- Requests made before they had numbers get PR-1, PR-2, ... in the order they were raised.
UPDATE "PaymentRequest" r SET "number" = 'PR-' || n.n
FROM (SELECT "id", ROW_NUMBER() OVER (PARTITION BY "companyId" ORDER BY "createdAt", "id") AS n FROM "PaymentRequest") n
WHERE n."id" = r."id";
INSERT INTO "DocumentNumber" ("companyId", "series", "key", "number")
SELECT "companyId", 'PR', LOWER("number"), "number" FROM "PaymentRequest";
ALTER TABLE "PaymentRequest" ALTER COLUMN "number" SET NOT NULL;
UPDATE "PaymentRequest" SET "kind" = 'bill' WHERE "billId" IS NOT NULL;

-- Proformas made so far are all from a BOQ, for the client in the saved bill.
UPDATE "ProformaInvoice" p SET "clientId" = c."id"
FROM "Party" c WHERE c."id"::text = p."body"->>'clientId';

-- CreateIndex
CREATE INDEX "PaymentRequest_billId_idx" ON "PaymentRequest"("billId");

-- CreateIndex
CREATE INDEX "ProformaInvoice_companyId_projectId_idx" ON "ProformaInvoice"("companyId", "projectId");

-- AddForeignKey
ALTER TABLE "Transaction" ADD CONSTRAINT "Transaction_taskId_fkey" FOREIGN KEY ("taskId") REFERENCES "Task"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PaymentRequest" ADD CONSTRAINT "PaymentRequest_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "PurchaseOrder"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PaymentRequest" ADD CONSTRAINT "PaymentRequest_workOrderId_fkey" FOREIGN KEY ("workOrderId") REFERENCES "WorkOrder"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PaymentRequest" ADD CONSTRAINT "PaymentRequest_boqId_fkey" FOREIGN KEY ("boqId") REFERENCES "Boq"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PaymentRequest" ADD CONSTRAINT "PaymentRequest_accountId_fkey" FOREIGN KEY ("accountId") REFERENCES "Account"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ProformaInvoice" ADD CONSTRAINT "ProformaInvoice_clientId_fkey" FOREIGN KEY ("clientId") REFERENCES "Party"("id") ON DELETE SET NULL ON UPDATE CASCADE;
