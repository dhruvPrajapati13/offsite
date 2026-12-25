-- CreateEnum
CREATE TYPE "TaskStatus" AS ENUM ('not_started', 'ongoing', 'on_hold', 'needs_revision', 'cancelled', 'completed');

-- CreateEnum
CREATE TYPE "TaskLinkType" AS ENUM ('fs', 'ss');

-- CreateEnum
CREATE TYPE "TaskResourceKind" AS ENUM ('material', 'labour');

-- CreateEnum
CREATE TYPE "TaskDelayKind" AS ENUM ('delay', 'at_risk');

-- CreateEnum
CREATE TYPE "Priority" AS ENUM ('low', 'medium', 'high');

-- CreateEnum
CREATE TYPE "TodoStatus" AS ENUM ('open', 'done');

-- DropForeignKey
ALTER TABLE "Task" DROP CONSTRAINT "Task_dependsOnId_fkey";

-- AlterTable
ALTER TABLE "Task" ADD COLUMN     "actualEnd" DATE,
ADD COLUMN     "actualStart" DATE,
ADD COLUMN     "status" "TaskStatus" NOT NULL DEFAULT 'not_started';

-- AlterTable
ALTER TABLE "Attendance" ADD COLUMN     "taskId" UUID;

-- CreateTable
CREATE TABLE "TaskDependency" (
    "id" UUID NOT NULL,
    "taskId" UUID NOT NULL,
    "dependsOnId" UUID NOT NULL,
    "type" "TaskLinkType" NOT NULL DEFAULT 'fs',
    "offsetDays" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "TaskDependency_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "TaskBaseline" (
    "id" UUID NOT NULL,
    "companyId" UUID NOT NULL,
    "projectId" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "isPrimary" BOOLEAN NOT NULL DEFAULT true,
    "createdById" UUID,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "TaskBaseline_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "TaskBaselineItem" (
    "baselineId" UUID NOT NULL,
    "taskId" UUID NOT NULL,
    "startDate" DATE NOT NULL,
    "endDate" DATE NOT NULL,

    CONSTRAINT "TaskBaselineItem_pkey" PRIMARY KEY ("baselineId","taskId")
);

-- CreateTable
CREATE TABLE "TaskResource" (
    "id" UUID NOT NULL,
    "taskId" UUID NOT NULL,
    "kind" "TaskResourceKind" NOT NULL,
    "materialId" UUID,
    "trade" TEXT,
    "quantity" DECIMAL(14,3) NOT NULL,
    "sort" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "TaskResource_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "TaskDelay" (
    "id" UUID NOT NULL,
    "taskId" UUID NOT NULL,
    "kind" "TaskDelayKind" NOT NULL DEFAULT 'delay',
    "category" TEXT NOT NULL,
    "date" DATE NOT NULL,
    "days" INTEGER NOT NULL,
    "reason" TEXT NOT NULL,
    "createdById" UUID NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "TaskDelay_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "TodoType" (
    "id" UUID NOT NULL,
    "companyId" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "TodoType_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "TodoSeries" (
    "id" UUID NOT NULL,
    "kind" TEXT NOT NULL,
    "days" INTEGER[],
    "until" DATE NOT NULL,
    "lastDue" DATE NOT NULL,
    "stoppedAt" TIMESTAMP(3),

    CONSTRAINT "TodoSeries_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Todo" (
    "id" UUID NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 1,
    "companyId" UUID NOT NULL,
    "projectId" UUID NOT NULL,
    "title" TEXT NOT NULL,
    "description" TEXT,
    "assigneeId" UUID,
    "taskId" UUID,
    "typeId" UUID,
    "seriesId" UUID,
    "dueDate" DATE,
    "dueTime" TEXT,
    "priority" "Priority" NOT NULL DEFAULT 'medium',
    "isPrivate" BOOLEAN NOT NULL DEFAULT false,
    "status" "TodoStatus" NOT NULL DEFAULT 'open',
    "completedAt" TIMESTAMP(3),
    "completedById" UUID,
    "createdById" UUID NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "deletedAt" TIMESTAMP(3),

    CONSTRAINT "Todo_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "TodoComment" (
    "id" UUID NOT NULL,
    "todoId" UUID NOT NULL,
    "authorId" UUID NOT NULL,
    "body" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "TodoComment_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "TaskDependency_dependsOnId_idx" ON "TaskDependency"("dependsOnId");

-- CreateIndex
CREATE UNIQUE INDEX "TaskDependency_taskId_dependsOnId_key" ON "TaskDependency"("taskId", "dependsOnId");

-- CreateIndex
CREATE INDEX "TaskBaseline_projectId_idx" ON "TaskBaseline"("projectId");

-- CreateIndex
CREATE INDEX "TaskBaselineItem_taskId_idx" ON "TaskBaselineItem"("taskId");

-- CreateIndex
CREATE INDEX "TaskResource_taskId_idx" ON "TaskResource"("taskId");

-- CreateIndex
CREATE INDEX "TaskDelay_taskId_date_idx" ON "TaskDelay"("taskId", "date");

-- CreateIndex
CREATE UNIQUE INDEX "TodoType_companyId_name_key" ON "TodoType"("companyId", "name");

-- CreateIndex
CREATE INDEX "Todo_companyId_projectId_status_idx" ON "Todo"("companyId", "projectId", "status");

-- CreateIndex
CREATE INDEX "Todo_assigneeId_status_idx" ON "Todo"("assigneeId", "status");

-- CreateIndex
CREATE UNIQUE INDEX "Todo_seriesId_dueDate_key" ON "Todo"("seriesId", "dueDate");

-- CreateIndex
CREATE INDEX "TodoComment_todoId_idx" ON "TodoComment"("todoId");

-- CreateIndex
CREATE INDEX "Attendance_taskId_idx" ON "Attendance"("taskId");

-- AddForeignKey
ALTER TABLE "TaskDependency" ADD CONSTRAINT "TaskDependency_taskId_fkey" FOREIGN KEY ("taskId") REFERENCES "Task"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TaskDependency" ADD CONSTRAINT "TaskDependency_dependsOnId_fkey" FOREIGN KEY ("dependsOnId") REFERENCES "Task"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TaskBaseline" ADD CONSTRAINT "TaskBaseline_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TaskBaselineItem" ADD CONSTRAINT "TaskBaselineItem_baselineId_fkey" FOREIGN KEY ("baselineId") REFERENCES "TaskBaseline"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TaskBaselineItem" ADD CONSTRAINT "TaskBaselineItem_taskId_fkey" FOREIGN KEY ("taskId") REFERENCES "Task"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TaskResource" ADD CONSTRAINT "TaskResource_taskId_fkey" FOREIGN KEY ("taskId") REFERENCES "Task"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TaskResource" ADD CONSTRAINT "TaskResource_materialId_fkey" FOREIGN KEY ("materialId") REFERENCES "Material"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TaskDelay" ADD CONSTRAINT "TaskDelay_taskId_fkey" FOREIGN KEY ("taskId") REFERENCES "Task"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TodoType" ADD CONSTRAINT "TodoType_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Todo" ADD CONSTRAINT "Todo_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Todo" ADD CONSTRAINT "Todo_assigneeId_fkey" FOREIGN KEY ("assigneeId") REFERENCES "CompanyMember"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Todo" ADD CONSTRAINT "Todo_taskId_fkey" FOREIGN KEY ("taskId") REFERENCES "Task"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Todo" ADD CONSTRAINT "Todo_typeId_fkey" FOREIGN KEY ("typeId") REFERENCES "TodoType"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Todo" ADD CONSTRAINT "Todo_seriesId_fkey" FOREIGN KEY ("seriesId") REFERENCES "TodoSeries"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TodoComment" ADD CONSTRAINT "TodoComment_todoId_fkey" FOREIGN KEY ("todoId") REFERENCES "Todo"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Attendance" ADD CONSTRAINT "Attendance_taskId_fkey" FOREIGN KEY ("taskId") REFERENCES "Task"("id") ON DELETE SET NULL ON UPDATE CASCADE;


-- Copy each task's single link. A task linked to its own group (or the other way) can't be scheduled, so those are left out.
INSERT INTO "TaskDependency" ("id", "taskId", "dependsOnId")
SELECT gen_random_uuid(), t."id", t."dependsOnId"
FROM "Task" t
JOIN "Task" d ON d."id" = t."dependsOnId"
WHERE t."deletedAt" IS NULL AND d."deletedAt" IS NULL AND t."projectId" = d."projectId"
  AND t."id" <> d."id" AND t."parentId" IS DISTINCT FROM d."id" AND d."parentId" IS DISTINCT FROM t."id";

-- Status used to be worked out from progress. Keep what each task showed, with actual dates from its progress entries.
UPDATE "Task" t
SET "status" = (CASE WHEN t."doneQty" >= t."plannedQty" THEN 'completed' ELSE 'ongoing' END)::"TaskStatus",
    "actualStart" = COALESCE(p."first", LEAST(t."startDate", CURRENT_DATE)),
    "actualEnd" = CASE WHEN t."doneQty" >= t."plannedQty" THEN GREATEST(COALESCE(p."last", LEAST(t."endDate", CURRENT_DATE)), COALESCE(p."first", LEAST(t."startDate", CURRENT_DATE))) END
FROM "Task" x
LEFT JOIN (SELECT "taskId", MIN("date") AS "first", MAX("date") AS "last" FROM "TaskProgress" GROUP BY "taskId") p ON p."taskId" = x."id"
WHERE x."id" = t."id" AND t."doneQty" > 0;
