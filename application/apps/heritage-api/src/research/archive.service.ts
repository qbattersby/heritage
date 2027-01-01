// Heritage. AGPL-3.0-only.
import { ForbiddenException, Injectable } from '@nestjs/common';
import { createHash, randomBytes } from 'node:crypto';
import { lockAccess } from '../auth/admin-lock';
import type { Prisma } from '../generated/prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { conflict, invalid, key, object, parseProposal, planArchive } from './archive-plan';

type Tx = Prisma.TransactionClient;
const digest = (token: string) => createHash('sha256').update(token).digest('hex');
function denied(): never {
  throw new ForbiddenException('Archive access unavailable');
}

async function contributor(tx: Tx, treeId: string, userId: string) {
  const [actor] = await tx.$queryRaw<{ id: string; displayName: string | null; treeName: string }[]>`
    SELECT u.id, u."displayName", t.name AS "treeName"
    FROM "Tree" t JOIN "TreeMembership" m ON m."treeId" = t.id JOIN "User" u ON m."userId" = u.id
    WHERE t.id = ${treeId} AND u.id = ${userId} AND u."suspendedAt" IS NULL
      AND u.role = 'MEMBER' AND NOT m.implicit AND m.role = 'CONTRIBUTOR'
    FOR UPDATE OF t FOR SHARE OF u, m`;
  return actor ?? denied();
}

function active(expiresAt: Date) {
  if (expiresAt.getTime() <= Date.now()) conflict();
}

@Injectable()
export class ArchiveService {
  constructor(private readonly db: PrismaService) {}

  // Host terminal only. These methods have no controller or MCP binding.
  async issue(treeId: string, userId: string) {
    const token = randomBytes(32).toString('base64url');
    return this.db.$transaction(async tx => {
      await lockAccess(tx);
      await contributor(tx, key(treeId), key(userId));
      await tx.archiveGrant.deleteMany({ where: { treeId, userId } });
      const expiresAt = new Date(Date.now() + 7 * 86400_000);
      await tx.archiveGrant.create({ data: { treeId, userId, digest: digest(token), expiresAt } });
      return { treeId, token, expiresAt };
    });
  }

  async revoke(treeId: string, userId: string) {
    return this.db.$transaction(async tx => {
      await lockAccess(tx);
      return tx.archiveGrant.deleteMany({ where: { treeId: key(treeId), userId: key(userId) } });
    });
  }

  async ownerReview(previewId: string, confirmFingerprint?: string) {
    return this.db.$transaction(async tx => {
      await lockAccess(tx);
      const preview = await tx.archivePreview.findUnique({ where: { id: key(previewId) }, include: { grant: true } });
      if (!preview?.proposal || preview.appliedAt || preview.approvedAt) conflict();
      const { treeId, userId, expiresAt } = preview.grant;
      const actor = await contributor(tx, treeId, userId);
      const plan = await planArchive(tx, treeId, parseProposal(JSON.parse(preview.proposal)));
      active(expiresAt);
      active(preview.expiresAt);
      if (preview.fingerprint !== plan.fingerprint) conflict();
      const review = { actor, previewId, expiresAt: preview.expiresAt, ...plan.review };
      const fingerprint = digest(JSON.stringify(review));
      if (confirmFingerprint !== undefined) {
        if (confirmFingerprint !== fingerprint) conflict();
        await tx.archivePreview.update({ where: { id: previewId }, data: { approvedAt: new Date() } });
      }
      return { review, fingerprint };
    });
  }

  async request(treeId: string, token: string | undefined, operation: string, body: unknown) {
    if (typeof token !== 'string' || !/^[a-zA-Z0-9_-]{43}$/.test(token)) denied();
    const where = { digest: digest(token), treeId: key(treeId) };
    // Invalid tokens must not queue on the global account administration lock.
    if (!await this.db.archiveGrant.findUnique({ where, select: { id: true } })) denied();
    return this.db.$transaction(async tx => {
      await lockAccess(tx);
      const grant = await tx.archiveGrant.findUnique({ where });
      if (!grant) denied();
      const actor = await contributor(tx, treeId, grant.userId);
      if (grant.expiresAt <= new Date()) denied();
      if (operation === 'connection') {
        object(body, []);
        return { status: 'connected', treeId, expiresAt: grant.expiresAt };
      }
      const grantId = grant.id;
      if (operation === 'preview') {
        const proposal = parseProposal(body);
        const plan = await planArchive(tx, treeId, proposal);
        if (plan.existing) return { status: 'unchanged', ...plan.existing };
        await tx.archivePreview.deleteMany({ where: { grantId, appliedAt: null } });
        const expiresAt = new Date(Math.min(grant.expiresAt.getTime(), Date.now() + 15 * 60_000));
        const preview = await tx.archivePreview.create({ data: {
          grantId, proposal: JSON.stringify(proposal), fingerprint: plan.fingerprint, expiresAt,
        } });
        return { status: 'pending', previewId: preview.id, expiresAt, changes: plan.review.changes };
      }

      if (operation !== 'apply' && operation !== 'status') invalid();
      const previewId = key(object(body, ['previewId']).previewId);
      const preview = await tx.archivePreview.findUnique({ where: { id: previewId, grantId } });
      if (!preview) conflict();
      if (preview.receipt) return { status: 'applied', previewId, ...JSON.parse(preview.receipt) };
      active(preview.expiresAt);
      if (operation === 'status') {
        return { status: preview.approvedAt ? 'approved' : 'pending', previewId, expiresAt: preview.expiresAt };
      }
      if (!preview.approvedAt || !preview.proposal) denied();
      const plan = await planArchive(tx, treeId, parseProposal(JSON.parse(preview.proposal)));
      if (plan.fingerprint !== preview.fingerprint) conflict();
      active(preview.expiresAt);
      const receipt = await plan.apply(actor);
      active(preview.expiresAt);
      await tx.archivePreview.update({ where: { id: previewId }, data: {
        appliedAt: new Date(), proposal: null, receipt: JSON.stringify(receipt),
      } });
      return { status: 'applied', previewId, ...receipt };
    });
  }
}
