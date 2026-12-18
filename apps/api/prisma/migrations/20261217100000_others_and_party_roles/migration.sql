-- "Others": a payment, expense or payment request with people who aren't kept as parties (e.g. one-day workers).
ALTER TABLE "Transaction" ADD COLUMN "otherParty" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "PaymentRequest" ADD COLUMN "otherParty" BOOLEAN NOT NULL DEFAULT false;

-- Staff parties can carry one of the company's roles (Site Engineer, HR, Accountant, ...).
ALTER TABLE "Party" ADD COLUMN "roleId" UUID;
CREATE INDEX "Party_roleId_idx" ON "Party"("roleId");
ALTER TABLE "Party" ADD CONSTRAINT "Party_roleId_fkey" FOREIGN KEY ("roleId") REFERENCES "Role"("id") ON DELETE SET NULL ON UPDATE CASCADE;
