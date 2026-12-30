-- No fabricated baseline. Only corrections made after this upgrade are recorded.
CREATE TABLE "PersonRevision" (
    "id" SERIAL PRIMARY KEY,
    "personId" TEXT NOT NULL REFERENCES "Person"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    "eventId" TEXT REFERENCES "Event"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    "eventType" TEXT,
    "actorId" TEXT NOT NULL,
    "actorName" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "changes" JSONB NOT NULL,
    "undoOf" INTEGER
);
CREATE INDEX "PersonRevision_personId_id_idx" ON "PersonRevision"("personId", "id");
CREATE INDEX "PersonRevision_eventId_id_idx" ON "PersonRevision"("eventId", "id");
