-- Party opening balance, staff/worker parties linked to a login (by mobile number), and expenses/payments
-- paid out of the petty cash a staff/worker party holds.
-- Written to be safe on databases where an earlier local draft (petty_cash_wallet) already added some of this.

ALTER TABLE "Party" ADD COLUMN IF NOT EXISTS "openingBalance" DECIMAL(16,2) NOT NULL DEFAULT 0;
ALTER TABLE "Party" ADD COLUMN IF NOT EXISTS "memberId" UUID;
-- One person may have several parties (e.g. a salary account and a site account): not unique.
DROP INDEX IF EXISTS "Party_companyId_memberId_key";
CREATE INDEX IF NOT EXISTS "Party_memberId_idx" ON "Party"("memberId");
DO $$ BEGIN
  ALTER TABLE "Party" ADD CONSTRAINT "Party_memberId_fkey" FOREIGN KEY ("memberId") REFERENCES "CompanyMember"("id") ON DELETE SET NULL ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

ALTER TABLE "Transaction" ADD COLUMN IF NOT EXISTS "chargedToPartyId" UUID;
CREATE INDEX IF NOT EXISTS "Transaction_chargedToPartyId_idx" ON "Transaction"("chargedToPartyId");
DO $$ BEGIN
  ALTER TABLE "Transaction" ADD CONSTRAINT "Transaction_chargedToPartyId_fkey" FOREIGN KEY ("chargedToPartyId") REFERENCES "Party"("id") ON DELETE SET NULL ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- Left over from the local draft; not used.
ALTER TABLE "Transaction" DROP COLUMN IF EXISTS "expenseStatus";
DROP TYPE IF EXISTS "ExpenseStatus";
