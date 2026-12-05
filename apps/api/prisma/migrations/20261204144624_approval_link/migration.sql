-- AlterTable
ALTER TABLE "ApprovalRequest" ADD COLUMN     "allowSkip" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "link" TEXT;
