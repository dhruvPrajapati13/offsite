-- Google's permanent id for someone who signs in with Google. They may have no password.
ALTER TABLE "User" ADD COLUMN "googleSub" TEXT;
ALTER TABLE "User" ALTER COLUMN "passwordHash" DROP NOT NULL;
CREATE UNIQUE INDEX "User_googleSub_key" ON "User"("googleSub");

-- The password mailed with an invitation. Empty when the person already had an account.
ALTER TABLE "Invitation" ADD COLUMN "passwordHash" TEXT;
