-- Payments out set against purchase bills ("settle outstanding bills").
CREATE TABLE "BillSettlement" (
    "id" UUID NOT NULL,
    "paymentId" UUID NOT NULL,
    "billId" UUID NOT NULL,
    "amount" DECIMAL(16,2) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "BillSettlement_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "BillSettlement_paymentId_billId_key" ON "BillSettlement"("paymentId", "billId");
CREATE INDEX "BillSettlement_billId_idx" ON "BillSettlement"("billId");

ALTER TABLE "BillSettlement" ADD CONSTRAINT "BillSettlement_paymentId_fkey" FOREIGN KEY ("paymentId") REFERENCES "Transaction"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "BillSettlement" ADD CONSTRAINT "BillSettlement_billId_fkey" FOREIGN KEY ("billId") REFERENCES "Transaction"("id") ON DELETE CASCADE ON UPDATE CASCADE;
