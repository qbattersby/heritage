// Modified 2026-12-29. AGPL-3.0-only.
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  HttpException,
  HttpStatus,
  Injectable,
  NotFoundException,
  UnauthorizedException,
  ServiceUnavailableException,
} from '@nestjs/common';
import type { Prisma } from '../generated/prisma/client';
import type { TreeRole } from '../generated/prisma/enums';
import { PrismaService } from '../prisma/prisma.service';
import { lockAccess } from './admin-lock';
import { verifyPassword } from './password';
import { currentUser } from './session';

export const accountActions = ['promote', 'demote', 'suspend', 'reactivate', 'revoke-sessions'] as const;
type AccountAction = typeof accountActions[number];
type Cookies = Record<string, string> | undefined;

@Injectable()
export class AdminService {
  private readonly passwordAttempts = new Map<string, { count: number; expires: number }>();

  constructor(private readonly prisma: PrismaService) {}

  async overview(cookies: Cookies) {
    return this.withAdmin(cookies, async (tx, actorId) => {
      const users = await tx.user.findMany({
        orderBy: { email: 'asc' },
        select: {
          id: true,
          email: true,
          displayName: true,
          role: true,
          suspendedAt: true,
          memberships: {
            where: { implicit: false },
            select: { treeId: true, role: true },
          },
        },
      });
      const trees = await tx.tree.findMany({
        orderBy: [{ name: 'asc' }, { id: 'asc' }],
        select: { id: true, name: true },
      });
      return { currentUserId: actorId, users, trees };
    });
  }

  async backupStatus(cookies: Cookies) {
    // Check the current administrator in the database before contacting
    // the private service. Its response is metadata only.
    return this.withAdmin(cookies, () => this.backupRequest('status'));
  }

  async startBackup(cookies: Cookies, currentPassword: string) {
    if (!currentPassword) throw new BadRequestException('Current password is required');
    return this.withAdmin(cookies, () => this.backupRequest('start'), currentPassword);
  }

  private async backupRequest(action: 'status' | 'start') {
    const secret = process.env.HERITAGE_BACKUP_TOKEN;
    if (!secret || !/^[a-f0-9]{64}$/.test(secret)) throw new ServiceUnavailableException();
    try {
      const response = await fetch('http://backup:7080/' + action, {
        method: action === 'start' ? 'POST' : 'GET',
        headers: { Authorization: 'Bearer ' + secret },
        signal: AbortSignal.timeout(2000), redirect: 'error',
      });
      if (response.status === 409) throw new ConflictException('A backup is already running');
      if (response.status === 429) throw new HttpException('Wait before starting another backup', 429);
      if (!response.ok) throw new ServiceUnavailableException();
      const { state, lastCompletedAt } = await response.json() as Record<string, unknown>;
      if (typeof state !== 'string' || !['idle', 'running', 'complete', 'failed'].includes(state)) {
        throw new ServiceUnavailableException();
      }
      if (lastCompletedAt !== null && (typeof lastCompletedAt !== 'string' ||
          !Number.isFinite(Date.parse(lastCompletedAt)))) throw new ServiceUnavailableException();
      return { state, lastCompletedAt: lastCompletedAt === null ? null : new Date(lastCompletedAt).toISOString() };
    } catch (error) {
      if (error instanceof HttpException) throw error;
      throw new ServiceUnavailableException('Backup service unavailable');
    }
  }

  async changeAccount(cookies: Cookies, userId: string, action: AccountAction, currentPassword: string) {
    if (!currentPassword) throw new BadRequestException('Current password is required');
    return this.withAdmin(cookies, async (tx, actorId) => {
      if (actorId === userId) {
        throw new ConflictException({ code: 'OWN_ACCOUNT', message: 'Choose another account' });
      }
      const target = await tx.user.findUnique({
        where: { id: userId },
        select: { role: true, suspendedAt: true },
      });
      if (!target) throw new NotFoundException('Account not found');
      const active = target.suspendedAt === null;
      const admin = target.role === 'ADMIN';
      const losesAdminAccess = action === 'demote' || action === 'suspend';
      if (admin && active && losesAdminAccess) {
        const remaining = await tx.user.count({
          where: { id: { not: userId }, role: 'ADMIN', suspendedAt: null },
        });
        if (remaining === 0) {
          throw new ConflictException({ code: 'LAST_ADMIN', message: 'Keep at least one active administrator' });
        }
      }

      let update: Prisma.UserUpdateInput | undefined;
      switch (action) {
        case 'promote':
          if (admin || !active) throw new ConflictException('Choose an active member');
          update = { role: 'ADMIN' };
          break;
        case 'demote':
          if (!admin) throw new ConflictException('Choose an administrator');
          update = { role: 'MEMBER' };
          await tx.treeMembership.deleteMany({ where: { userId, implicit: true } });
          break;
        case 'suspend':
          if (!active) throw new ConflictException('Account is already suspended');
          update = { suspendedAt: new Date() };
          break;
        case 'reactivate':
          if (active) throw new ConflictException('Account is already active');
          update = { suspendedAt: null };
          break;
        case 'revoke-sessions':
          // Session creation takes a shared lock on this row. Let an in-flight
          // sign-in commit before revoking it, or start after this change.
          await tx.$queryRaw`SELECT "id" FROM "User" WHERE "id" = ${userId} FOR UPDATE`;
          break;
      }
      if (update) await tx.user.update({ where: { id: userId }, data: update });
      if (action !== 'reactivate') {
        await tx.archiveGrant.deleteMany({ where: { userId } });
        await tx.session.deleteMany({ where: { userId } });
        await tx.passkeyChallenge.deleteMany({ where: { accountId: userId } });
      }
      if (losesAdminAccess) await tx.invitation.deleteMany({ where: { createdById: userId, usedAt: null } });
      return { ok: true as const };
    }, currentPassword);
  }

  async setTreeMembership(cookies: Cookies, userId: string, treeId: string, role: TreeRole, currentPassword: string) {
    if (!currentPassword) throw new BadRequestException('Current password is required');
    return this.withAdmin(cookies, async tx => {
      const user = await tx.user.findUnique({ where: { id: userId }, select: { id: true } });
      if (!user) throw new NotFoundException('Account not found');
      const tree = await tx.tree.findUnique({ where: { id: treeId }, select: { id: true } });
      if (!tree) throw new NotFoundException('Tree not found');
      if (role !== 'CONTRIBUTOR') await tx.archiveGrant.deleteMany({ where: { userId, treeId } });
      await tx.treeMembership.upsert({
        where: { userId_treeId: { userId, treeId } },
        create: { userId, treeId, role },
        update: { role, implicit: false },
      });
      return { ok: true as const };
    }, currentPassword);
  }

  async removeTreeMembership(cookies: Cookies, userId: string, treeId: string) {
    return this.withAdmin(cookies, async tx => {
      const removed = await tx.treeMembership.deleteMany({ where: { userId, treeId, implicit: false } });
      if (!removed.count) throw new NotFoundException('Membership not found');
      return { ok: true as const };
    });
  }

  private withAdmin<T>(
    cookies: Cookies,
    operation: (tx: Prisma.TransactionClient, actorId: string) => Promise<T>,
    currentPassword?: string,
  ): Promise<T> {
    return this.prisma.$transaction(async tx => {
      await lockAccess(tx);
      const actor = await currentUser(tx, cookies);
      if (!actor) throw new UnauthorizedException('Authentication required');
      if (actor.role !== 'ADMIN' || actor.suspendedAt !== null) throw new ForbiddenException('Insufficient role');
      if (currentPassword !== undefined) this.requirePassword(actor.id, currentPassword, actor.passwordHash);
      return operation(tx, actor.id);
    });
  }

  private requirePassword(actorId: string, password: string, hash: string) {
    const now = Date.now();
    for (const [id, attempt] of this.passwordAttempts) {
      if (attempt.expires <= now) this.passwordAttempts.delete(id);
    }
    const attempt = this.passwordAttempts.get(actorId);
    if (attempt && attempt.count >= 10) {
      throw new HttpException('Too many attempts', HttpStatus.TOO_MANY_REQUESTS);
    }
    if (!verifyPassword(password, hash)) {
      this.passwordAttempts.set(actorId, { count: (attempt?.count ?? 0) + 1, expires: attempt?.expires ?? now + 300_000 });
      throw new ForbiddenException({ code: 'CURRENT_PASSWORD', message: 'Incorrect current password' });
    }
    this.passwordAttempts.delete(actorId);
  }
}
