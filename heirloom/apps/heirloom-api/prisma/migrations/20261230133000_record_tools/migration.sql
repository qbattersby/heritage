CREATE TABLE "Bookmark" (
    "id" TEXT PRIMARY KEY,
    "userId" TEXT NOT NULL REFERENCES "User"("id") ON UPDATE CASCADE ON DELETE CASCADE,
    "personId" TEXT REFERENCES "Person"("id") ON UPDATE CASCADE ON DELETE CASCADE,
    "unionId" TEXT REFERENCES "Union"("id") ON UPDATE CASCADE ON DELETE CASCADE,
    "eventId" TEXT REFERENCES "Event"("id") ON UPDATE CASCADE ON DELETE CASCADE,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CHECK (num_nonnulls("personId","unionId","eventId") = 1)
);
CREATE UNIQUE INDEX "Bookmark_userId_personId_key" ON "Bookmark"("userId", "personId");
CREATE UNIQUE INDEX "Bookmark_userId_unionId_key" ON "Bookmark"("userId", "unionId");
CREATE UNIQUE INDEX "Bookmark_userId_eventId_key" ON "Bookmark"("userId", "eventId");

CREATE TABLE "Transcription" (
    "mediaId" TEXT PRIMARY KEY REFERENCES "Media"("id") ON UPDATE CASCADE ON DELETE CASCADE,
    "text" TEXT NOT NULL,
    "language" TEXT NOT NULL,
    "editorName" TEXT,
    "version" INTEGER NOT NULL DEFAULT 1,
    "updatedAt" TIMESTAMP(3) NOT NULL
);
