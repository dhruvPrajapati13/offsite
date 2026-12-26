-- New values can only be used once the transaction that adds them is over, so they come first, on their own.
-- AlterEnum
ALTER TYPE "TransactionType" ADD VALUE 'party_payment';

-- AlterEnum
ALTER TYPE "MaterialEntryType" ADD VALUE 'sold';
