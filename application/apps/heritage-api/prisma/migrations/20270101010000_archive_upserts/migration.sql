CREATE TABLE "ArchiveKey" (
    "treeId" TEXT NOT NULL REFERENCES "Tree"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    "archive" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "key" TEXT NOT NULL,
    "recordId" TEXT NOT NULL,
    PRIMARY KEY ("treeId", "archive", "kind", "key")
);
CREATE TABLE "ArchiveGrant" (
    "id" TEXT PRIMARY KEY,
    "digest" TEXT NOT NULL UNIQUE,
    "userId" TEXT NOT NULL,
    "treeId" TEXT NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    UNIQUE ("userId", "treeId"),
    FOREIGN KEY ("userId", "treeId") REFERENCES "TreeMembership"("userId", "treeId")
        ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE TABLE "ArchivePreview" (
    "id" TEXT PRIMARY KEY,
    "grantId" TEXT NOT NULL REFERENCES "ArchiveGrant"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    "proposal" TEXT,
    "fingerprint" TEXT NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "approvedAt" TIMESTAMP(3),
    "appliedAt" TIMESTAMP(3),
    "receipt" TEXT
);
CREATE INDEX "ArchivePreview_grantId_appliedAt_idx" ON "ArchivePreview"("grantId", "appliedAt");
