CREATE TYPE "TaskStatus" AS ENUM ('OPEN', 'ACTIVE', 'BLOCKED', 'DONE');
CREATE TYPE "TaskPriority" AS ENUM ('HIGH', 'NORMAL', 'LOW');
CREATE TYPE "TaskOutcome" AS ENUM ('PENDING', 'FOUND', 'NEGATIVE', 'CONFLICT', 'INCONCLUSIVE');

CREATE TABLE "ResearchTask" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "treeId" TEXT NOT NULL REFERENCES "Tree"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    "personId" TEXT REFERENCES "Person"("id") ON DELETE SET NULL ON UPDATE CASCADE,
    "eventId" TEXT REFERENCES "Event"("id") ON DELETE SET NULL ON UPDATE CASCADE,
    "assigneeId" TEXT REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE,
    "editorId" TEXT REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE,
    "question" TEXT NOT NULL,
    "collection" TEXT NOT NULL,
    "reference" TEXT NOT NULL,
    "notes" TEXT NOT NULL,
    "status" "TaskStatus" NOT NULL,
    "priority" "TaskPriority" NOT NULL,
    "outcome" "TaskOutcome" NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 1,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL
);

CREATE INDEX "ResearchTask_treeId_status_priority_updatedAt_idx" ON "ResearchTask"("treeId", "status", "priority", "updatedAt");
CREATE INDEX "ResearchTask_personId_idx" ON "ResearchTask"("personId");
CREATE INDEX "ResearchTask_eventId_idx" ON "ResearchTask"("eventId");
CREATE INDEX "ResearchTask_assigneeId_idx" ON "ResearchTask"("assigneeId");
CREATE INDEX "ResearchTask_editorId_idx" ON "ResearchTask"("editorId");
