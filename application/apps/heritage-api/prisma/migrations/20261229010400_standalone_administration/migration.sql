ALTER TABLE "User" ADD COLUMN "suspendedAt" TIMESTAMP(3);

ALTER TABLE "TreeMembership" ADD COLUMN "implicit" BOOLEAN NOT NULL DEFAULT false;

-- In the previous standalone release, only the administrator's self-profile
-- link created CONTRIBUTOR rows. Invitations granted VIEWER memberships.
UPDATE "TreeMembership" AS membership
SET "implicit" = true, "role" = 'VIEWER'
FROM "User" AS account
WHERE membership."userId" = account."id"
  AND account."role" = 'ADMIN'
  AND membership."role" = 'CONTRIBUTOR';
