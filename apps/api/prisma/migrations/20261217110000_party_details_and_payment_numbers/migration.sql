-- Party ID, employment details and identity numbers; an inactive party stays in the books but is hidden from pickers.
ALTER TABLE "Party" ADD COLUMN "code" TEXT;
ALTER TABLE "Party" ADD COLUMN "active" BOOLEAN NOT NULL DEFAULT true;
ALTER TABLE "Party" ADD COLUMN "departmentId" UUID;
ALTER TABLE "Party" ADD COLUMN "joiningDate" DATE;
ALTER TABLE "Party" ADD COLUMN "aadhaar" TEXT;
ALTER TABLE "Party" ADD COLUMN "pan" TEXT;
CREATE INDEX "Party_departmentId_idx" ON "Party"("departmentId");
ALTER TABLE "Party" ADD CONSTRAINT "Party_departmentId_fkey" FOREIGN KEY ("departmentId") REFERENCES "Department"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- Existing parties are numbered in the order they were added.
UPDATE "Party" p SET "code" = n.rn::text
FROM (SELECT "id", ROW_NUMBER() OVER (PARTITION BY "companyId" ORDER BY "createdAt", "id") AS rn FROM "Party") n
WHERE n."id" = p."id";
CREATE UNIQUE INDEX "Party_companyId_code_key" ON "Party"("companyId", "code");

-- Payment number (payments in and out). Existing payments are numbered by date.
ALTER TABLE "Transaction" ADD COLUMN "number" TEXT;
UPDATE "Transaction" t SET "number" = 'PAY-' || n.rn
FROM (
  SELECT "id", ROW_NUMBER() OVER (PARTITION BY "companyId" ORDER BY "date", "createdAt", "id") AS rn
  FROM "Transaction" WHERE "type" IN ('payment_in', 'payment_out')
) n
WHERE n."id" = t."id";
CREATE UNIQUE INDEX "Transaction_companyId_number_key" ON "Transaction"("companyId", "number");
