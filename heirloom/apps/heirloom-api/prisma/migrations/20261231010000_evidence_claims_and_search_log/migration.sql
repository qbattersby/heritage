-- CreateEnum
CREATE TYPE "EvidenceGrade" AS ENUM ('PROVEN', 'PROBABLE', 'POSSIBLE', 'RECORDED', 'UNRESOLVED', 'DISPROVED', 'LEGEND');

-- CreateEnum
CREATE TYPE "ClaimReviewState" AS ENUM ('QUARANTINED', 'REVIEWED', 'ACCEPTED');

-- CreateEnum
CREATE TYPE "SearchOutcome" AS ENUM ('FOUND', 'NEGATIVE', 'BLOCKED', 'GAP');

-- AlterTable: allow direct person-level citations alongside event-level citations
ALTER TABLE "Citation"
    ALTER COLUMN "eventId" DROP NOT NULL,
    ADD COLUMN "personId" TEXT REFERENCES "Person"("id") ON UPDATE CASCADE ON DELETE CASCADE,
    ADD CONSTRAINT "Citation_owner_xor_check" CHECK (num_nonnulls("eventId", "personId") = 1);

CREATE UNIQUE INDEX "Citation_personId_sourceId_page_key" ON "Citation"("personId", "sourceId", "page");
CREATE INDEX "Citation_personId_idx" ON "Citation"("personId");

-- CreateTable: EvidenceClaim
CREATE TABLE "EvidenceClaim" (
    "id" TEXT NOT NULL,
    "treeId" TEXT NOT NULL,
    "personId" TEXT NOT NULL,
    "eventId" TEXT,
    "unionId" TEXT,
    "claim" TEXT NOT NULL,
    "grade" "EvidenceGrade" NOT NULL DEFAULT 'POSSIBLE',
    "reviewState" "ClaimReviewState" NOT NULL DEFAULT 'QUARANTINED',
    "evidenceSummary" TEXT NOT NULL DEFAULT '',
    "conflicts" TEXT NOT NULL DEFAULT '',
    "reasoning" TEXT NOT NULL DEFAULT '',
    "version" INTEGER NOT NULL DEFAULT 1,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "EvidenceClaim_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "EvidenceClaim_treeId_fkey" FOREIGN KEY ("treeId") REFERENCES "Tree"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "EvidenceClaim_personId_fkey" FOREIGN KEY ("personId") REFERENCES "Person"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "EvidenceClaim_eventId_fkey" FOREIGN KEY ("eventId") REFERENCES "Event"("id") ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT "EvidenceClaim_unionId_fkey" FOREIGN KEY ("unionId") REFERENCES "Union"("id") ON DELETE SET NULL ON UPDATE CASCADE
);

CREATE INDEX "EvidenceClaim_treeId_reviewState_updatedAt_idx" ON "EvidenceClaim"("treeId", "reviewState", "updatedAt");
CREATE INDEX "EvidenceClaim_personId_reviewState_idx" ON "EvidenceClaim"("personId", "reviewState");
CREATE INDEX "EvidenceClaim_eventId_idx" ON "EvidenceClaim"("eventId");
CREATE INDEX "EvidenceClaim_unionId_idx" ON "EvidenceClaim"("unionId");

-- CreateTable: EvidenceClaimCitation
CREATE TABLE "EvidenceClaimCitation" (
    "claimId" TEXT NOT NULL,
    "citationId" TEXT NOT NULL,

    CONSTRAINT "EvidenceClaimCitation_pkey" PRIMARY KEY ("claimId", "citationId"),
    CONSTRAINT "EvidenceClaimCitation_claimId_fkey" FOREIGN KEY ("claimId") REFERENCES "EvidenceClaim"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "EvidenceClaimCitation_citationId_fkey" FOREIGN KEY ("citationId") REFERENCES "Citation"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE INDEX "EvidenceClaimCitation_citationId_idx" ON "EvidenceClaimCitation"("citationId");

-- CreateTable: SearchLog
CREATE TABLE "SearchLog" (
    "id" TEXT NOT NULL,
    "treeId" TEXT NOT NULL,
    "personId" TEXT,
    "repository" TEXT NOT NULL,
    "collection" TEXT NOT NULL DEFAULT '',
    "queryTerms" TEXT NOT NULL DEFAULT '',
    "dateRange" TEXT NOT NULL DEFAULT '',
    "outcome" "SearchOutcome" NOT NULL DEFAULT 'NEGATIVE',
    "notes" TEXT NOT NULL DEFAULT '',
    "searchedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "SearchLog_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "SearchLog_treeId_fkey" FOREIGN KEY ("treeId") REFERENCES "Tree"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "SearchLog_personId_fkey" FOREIGN KEY ("personId") REFERENCES "Person"("id") ON DELETE SET NULL ON UPDATE CASCADE
);

CREATE INDEX "SearchLog_treeId_searchedAt_idx" ON "SearchLog"("treeId", "searchedAt");
CREATE INDEX "SearchLog_personId_searchedAt_idx" ON "SearchLog"("personId", "searchedAt");
