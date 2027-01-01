// Modified 2026-12-29. AGPL-3.0-only.
import { randomBytes, timingSafeEqual } from 'node:crypto';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createSession, currentUser as sessionUser, lockSession, type Cookies } from './session';
import { lockAccess } from './admin-lock';
import type { UserModel } from '../generated/prisma/models';
import { TreeRole } from '../generated/prisma/enums';
import { PrismaService } from '../prisma/prisma.service';
import { hashPassword, verifyPassword } from './password';

const INVITATION_DEFAULT_DAYS = 7;

@Injectable()
export class AuthService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService,
  ) {}

  async login(email: string, password: string) {
    const { user, sessionToken } = await this.prisma.$transaction(async tx => {
      // Verify only after acquiring the same row lock recovery and revocation
      // need. Either the new session is revoked too, or we see the new state.
      const [row] = await tx.$queryRaw<{ id: string }[]>`
        SELECT id FROM "User" WHERE email = ${email.toLowerCase()} AND "suspendedAt" IS NULL FOR SHARE`;
      const user = row && await tx.user.findUnique({ where: { id: row.id } });
      if (!user || !verifyPassword(password, user.passwordHash)) {
        throw new UnauthorizedException('Invalid credentials');
      }
      return { user, sessionToken: await createSession(tx, user.id) };
    });
    return { user: await this.account(user), sessionToken };
  }

  async setupRequired() {
    return (await this.prisma.user.count()) === 0;
  }

  // A setup code and a database lock protect even a simultaneous first run.
  async setupFirstAdmin(email: string, password: string, displayName?: string, code?: string) {
    const expected = Buffer.from(
      (this.config.get<string>('HERITAGE_SETUP_CODE') ?? this.config.get<string>('HEIRLOOM_SETUP_CODE')) || '',
    );
    const supplied = Buffer.from(code || '');
    if (expected.length < 24 || supplied.length !== expected.length ||
        !timingSafeEqual(supplied, expected)) {
      throw new ForbiddenException('Invalid setup code');
    }
    const { user, sessionToken } = await this.prisma.$transaction(async (tx) => {
      await tx.$executeRaw`LOCK TABLE "User" IN SHARE ROW EXCLUSIVE MODE`;
      if (await tx.user.count() !== 0)
        throw new ForbiddenException('Setup already complete');
      const user = await this.createUser(email, password, 'ADMIN', displayName, tx);
      return { user, sessionToken: await createSession(tx, user.id) };
    });
    return { user: await this.account(user), sessionToken };
  }

  async account(user: UserModel) {
    const trees = user.role === 'ADMIN' ? [] : await this.prisma.treeMembership.findMany({
      where: { userId: user.id, implicit: false },
      select: { treeId: true, role: true },
      orderBy: { treeId: 'asc' },
    });
    return { ...this.safe(user), canvasVersion: 1, treeRoles: Object.fromEntries(trees.map(m => [m.treeId, m.role])) };
  }

  async accountSecurity(cookies: Cookies, userId: string, currentPassword: string, newPassword?: string) {
    await this.prisma.$transaction(async tx => {
      await lockAccess(tx);
      const user = await lockSession(tx, cookies, userId);
      if (!verifyPassword(currentPassword, user.passwordHash))
        throw new ForbiddenException('Check your current password');
      if (newPassword !== undefined) {
        if (currentPassword === newPassword) throw new BadRequestException('Choose a different password');
        await tx.user.update({ where: { id: userId }, data: { passwordHash: hashPassword(newPassword) } });
      }
      await tx.archiveGrant.deleteMany({ where: { userId } });
      await tx.session.deleteMany({ where: { userId } });
      await tx.passkeyChallenge.deleteMany({ where: { accountId: userId } });
    });
  }

  // ------------------------------------------------------------------ invites

  async createInvitation(
    cookies: Cookies,
    treeId: string,
    role: TreeRole,
    expiresInDays = INVITATION_DEFAULT_DAYS,
  ) {
    if (process.env.HERITAGE_INVITES === 'off') throw new ForbiddenException('Invitations are disabled');
    const { tree, invitation } = await this.prisma.$transaction(async tx => {
      await lockAccess(tx);
      const actor = await sessionUser(tx, cookies);
      if (actor?.role !== 'ADMIN') throw new ForbiddenException('Administrator access required');
      const tree = await tx.tree.findUnique({ where: { id: treeId } });
      if (!tree) throw new NotFoundException('Tree unavailable');
      const invitation = await tx.invitation.create({
        data: {
          token: randomBytes(24).toString('base64url'), treeId, role, createdById: actor.id,
          expiresAt: new Date(Date.now() + expiresInDays * 24 * 3600 * 1000),
        },
      });
      return { tree, invitation };
    });
    const frontend = this.config.get<string>('FRONTEND_URL') ?? '';
    return {
      token: invitation.token,
      role: invitation.role,
      treeId,
      treeName: tree.name,
      expiresAt: invitation.expiresAt,
      url: `${frontend}/invite/${invitation.token}`,
    };
  }

  async getInvitation(token: string) {
    const invitation = await this.prisma.invitation.findUnique({
      where: { token },
      include: { tree: { select: { name: true } } },
    });
    if (process.env.HERITAGE_INVITES === 'off' || !invitation || invitation.usedAt || invitation.expiresAt <= new Date()) {
      throw new NotFoundException('Invitation not found or expired');
    }
    return invitation;
  }

  // Anonymous visitors create an account; logged-in users just gain access
  async acceptInvitation(
    cookies: Cookies,
    token: string,
    currentUser: UserModel | undefined,
    account?: { email: string; password: string; displayName?: string },
  ) {
    const invitation = await this.getInvitation(token);

    // Claim, account creation and membership are one unit. A duplicate email
    // leaves a usable invitation, and a lost race never leaves a stray account.
    const user = await this.prisma.$transaction(async (tx) => {
      await lockAccess(tx);
      const now = new Date();
      const claimed = await tx.invitation.updateMany({
        where: { id: invitation.id, usedAt: null, expiresAt: { gt: now }, role: invitation.role,
          createdBy: { role: 'ADMIN', suspendedAt: null } },
        data: { usedAt: now },
      });
      if (claimed.count !== 1) throw new ConflictException('Invitation is no longer valid');
      let member = await sessionUser(tx, cookies);
      if (member?.id !== currentUser?.id) throw new UnauthorizedException();
      if (!member) {
        if (!account)
          throw new BadRequestException('Email and password are required to create an account');
        member = await this.createUser(
          account.email, account.password, 'MEMBER', account.displayName, tx,
        );
      }
      const pair = { userId: member.id, treeId: invitation.treeId };
      const previous = await tx.treeMembership.findUnique({ where: { userId_treeId: pair } });
      // A Viewer invitation cannot downgrade an already assigned Editor.
      const role = previous?.role === 'CONTRIBUTOR' && !previous.implicit ? previous.role : invitation.role;
      await tx.treeMembership.upsert({
        where: { userId_treeId: pair },
        create: { ...pair, role }, update: { role, implicit: false },
      });
      const sessionToken = currentUser ? undefined : await createSession(tx, member.id);
      return { member, role, sessionToken };
    });
    return { user: await this.account(user.member), treeId: invitation.treeId, role: user.role,
      sessionToken: user.sessionToken };
  }

  // -------------------------------------------------------------- self person

  async getSelfPersonId(userId: string, treeId: string): Promise<string | null> {
    const membership = await this.prisma.treeMembership.findUnique({
      where: { userId_treeId: { userId, treeId } },
      select: { selfPersonId: true },
    });
    return membership?.selfPersonId ?? null;
  }

  // Identifying an administrator for kinship is not a membership grant.
  async setSelfPerson(userId: string, treeId: string, personId: string | null) {
    return this.prisma.$transaction(async tx => {
      await lockAccess(tx);
      const actor = await tx.user.findUnique({ where: { id: userId, role: 'ADMIN', suspendedAt: null } });
      if (!actor) throw new ForbiddenException('Administrator access required');
      if (personId && !await tx.person.findUnique({ where: { id: personId, treeId } }))
        throw new BadRequestException('Person must belong to this tree');
      await tx.treeMembership.upsert({
        where: { userId_treeId: { userId, treeId } },
        create: { userId, treeId, role: 'VIEWER', selfPersonId: personId, implicit: true },
        update: { selfPersonId: personId },
      });
      return true;
    });
  }

  // ------------------------------------------------------------------ members

  async listMembers(treeId: string) {
    const memberships = await this.prisma.treeMembership.findMany({
      where: { treeId, implicit: false, user: { role: 'MEMBER' } },
      include: { user: { select: { email: true, displayName: true, suspendedAt: true } } },
      orderBy: { createdAt: 'asc' },
    });
    return memberships.map((membership) => ({
      userId: membership.userId,
      email: membership.user.email,
      displayName: membership.user.displayName,
      suspended: membership.user.suspendedAt !== null,
      role: membership.role,
      since: membership.createdAt,
    }));
  }

  async listPendingInvitations(treeId: string) {
    const invitations = await this.prisma.invitation.findMany({
      where: { treeId, usedAt: null, expiresAt: { gt: new Date() } },
      orderBy: { createdAt: 'desc' },
    });
    const frontend = this.config.get<string>('FRONTEND_URL') ?? '';
    return invitations.map((invitation) => ({
      id: invitation.id,
      role: invitation.role,
      expiresAt: invitation.expiresAt,
      url: `${frontend}/invite/${invitation.token}`,
    }));
  }

  async revokeInvitation(cookies: Cookies, id: string) {
    return this.prisma.$transaction(async (tx) => {
      await lockAccess(tx);
      const actor = await sessionUser(tx, cookies);
      if (actor?.role !== 'ADMIN') throw new ForbiddenException('Administrator access required');
      const result = await tx.invitation.deleteMany({ where: { id, usedAt: null } });
      if (!result.count) throw new NotFoundException('Invitation not found');
      return { ok: true };
    });
  }

  // ------------------------------------------------------------------ helpers

  private async createUser(
    email: string,
    password: string,
    role: 'ADMIN' | 'MEMBER',
    displayName?: string,
    db: Pick<PrismaService, 'user'> = this.prisma,
  ) {
    const existing = await db.user.findUnique({
      where: { email: email.toLowerCase() },
    });
    if (existing) throw new ConflictException('Email already registered');
    return db.user.create({
      data: {
        email: email.toLowerCase(),
        passwordHash: hashPassword(password),
        role,
        displayName,
      },
    });
  }

  safe(user: UserModel) {
    return {
      id: user.id,
      email: user.email,
      displayName: user.displayName,
      role: user.role,
    };
  }
}
