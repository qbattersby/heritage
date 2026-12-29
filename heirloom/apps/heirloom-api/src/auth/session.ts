// Modified 2026-12-29. AGPL-3.0-only.
import { createHash, randomBytes } from 'node:crypto';
import { UnauthorizedException } from '@nestjs/common';
import type { Response } from 'express';
import type { Prisma } from '../generated/prisma/client';
import type { PrismaService } from '../prisma/prisma.service';

const lifetime = 7 * 24 * 60 * 60 * 1000;
const digest = (token: string) => createHash('sha256').update(token).digest('hex');
const secure = () => process.env.FRONTEND_URL?.startsWith('https://') === true;
const options = () => ({
  httpOnly: true, sameSite: 'lax' as const, path: '/', secure: secure(),
});
// Cookies are shared across ports, so use a per-origin name for local installs.
const cookie = () => (secure() ? '__Host-' : '') + 'heritage_' +
  digest(process.env.FRONTEND_URL || '').slice(0, 12);
export type Cookies = Record<string, string> | undefined;

// Call in the transaction which created the account or locked and verified it.
// The controller only publishes the cookie after that transaction commits.
export async function createSession(tx: Prisma.TransactionClient, userId: string) {
  const token = randomBytes(32).toString('base64url');
  await tx.session.deleteMany({ where: { expiresAt: { lte: new Date() } } });
  await tx.session.create({ data: {
    digest: digest(token), userId, expiresAt: new Date(Date.now() + lifetime),
  } });
  return token;
}

export function setSessionCookie(res: Response, token: string) {
  res.cookie(cookie(), token, { ...options(), maxAge: lifetime });
}

function sessionDigest(cookies: Cookies) {
  const token = cookies?.[cookie()];
  if (typeof token !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(token)) return;
  return digest(token);
}

export async function lockAccount(tx: Prisma.TransactionClient, userId: string) {
  const rows = await tx.$queryRaw<{ id: string }[]>`
    SELECT id FROM "User" WHERE id = ${userId} AND "suspendedAt" IS NULL FOR UPDATE`;
  if (!rows.length) throw new UnauthorizedException('Account unavailable');
  return tx.user.findUniqueOrThrow({ where: { id: userId } });
}

// Account changes lock the user before deleting sessions. Take the same locks
// in the same order, including the exact session so ordinary logout also wins.
export async function lockSession(tx: Prisma.TransactionClient, cookies: Cookies, userId: string) {
  const hash = sessionDigest(cookies);
  if (!hash) throw new UnauthorizedException('Authentication required');
  const user = await lockAccount(tx, userId);
  const rows = await tx.$queryRaw<{ userId: string }[]>`
    SELECT "userId" FROM "Session" WHERE digest = ${hash}
      AND "userId" = ${userId} AND "expiresAt" > ${new Date()} FOR SHARE`;
  if (!rows.length) throw new UnauthorizedException('Authentication required');
  return user;
}

export async function currentUser(db: Pick<PrismaService, 'session'>, cookies: Cookies) {
  const hash = sessionDigest(cookies);
  if (!hash) return;
  const session = await db.session.findUnique({
    where: { digest: hash, expiresAt: { gt: new Date() } },
    include: { user: true },
  });
  return session?.user.suspendedAt == null ? session?.user : undefined;
}

export async function endSession(db: PrismaService, res: Response, cookies: Cookies) {
  const token = cookies?.[cookie()];
  if (typeof token === 'string')
    await db.session.deleteMany({ where: { digest: digest(token) } });
  res.clearCookie(cookie(), options());
}
