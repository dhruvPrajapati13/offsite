-- Staff and worker parties, paid petty cash or salary.
ALTER TYPE "PartyType" ADD VALUE 'staff';
ALTER TYPE "PartyType" ADD VALUE 'worker';

CREATE TYPE "StaffPaymentType" AS ENUM ('petty_cash', 'salary');

ALTER TABLE "Transaction" ADD COLUMN "staffPaymentType" "StaffPaymentType";
