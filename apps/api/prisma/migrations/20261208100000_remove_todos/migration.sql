-- To Do was removed from Offsite. Drop its tables and clean up what pointed at them.

-- Attachments that belonged to to-dos and their comments (the stored files are no longer reachable from the app).
DELETE FROM "FileObject" WHERE "ownerType" IN ('todo', 'todo_comment');

-- Notifications that linked to to-dos.
DELETE FROM "Notification" WHERE "type" = 'todo_assigned';

-- DropForeignKey
ALTER TABLE "Todo" DROP CONSTRAINT "Todo_assigneeId_fkey";

-- DropForeignKey
ALTER TABLE "Todo" DROP CONSTRAINT "Todo_projectId_fkey";

-- DropForeignKey
ALTER TABLE "TodoComment" DROP CONSTRAINT "TodoComment_todoId_fkey";

-- DropTable
DROP TABLE "Todo";

-- DropTable
DROP TABLE "TodoComment";

-- DropEnum
DROP TYPE "Priority";

-- DropEnum
DROP TYPE "TodoStatus";

