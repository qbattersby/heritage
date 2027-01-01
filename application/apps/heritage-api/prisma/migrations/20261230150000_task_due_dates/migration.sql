-- A calendar deadline stays the same date for every editor, regardless of time zone.
ALTER TABLE "ResearchTask" ADD COLUMN "dueDate" DATE;
CREATE INDEX "ResearchTask_treeId_dueDate_idx" ON "ResearchTask"("treeId", "dueDate");
