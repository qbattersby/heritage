// Heritage host-only recovery. Modified 2026-12-29. AGPL-3.0-only.
// Input is piped by the local CLI. There is no HTTP recovery endpoint.
import { readFileSync } from 'node:fs';
import { ConfigService } from '@nestjs/config';
import { lockAccess } from './auth/admin-lock';
import { hashPassword } from './auth/password';
import { PrismaService } from './prisma/prisma.service';

async function main() {
  if ((process.env.HERITAGE_MODE ?? process.env.HEIRLOOM_MODE) !== 'standalone') throw new Error();
  const input = JSON.parse(readFileSync(0, 'utf8'));
  if (typeof input.email !== 'string' || !input.email ||
      typeof input.password !== 'string' || [...input.password].length < 12 ||
      [...input.password].length > 200 || typeof input.removePasskeys !== 'boolean') throw new Error();
  const db = new PrismaService(new ConfigService());
  try {
    const passwordHash = hashPassword(input.password);
    await db.$transaction(async (tx) => {
      await lockAccess(tx);
      const account = await tx.user.update({
        where: { email: input.email.trim().toLowerCase() },
        data: { passwordHash },
        select: { id: true },
      });
      await tx.archiveGrant.deleteMany({ where: { userId: account.id } });
      await tx.session.deleteMany({ where: { userId: account.id } });
      await tx.passkeyChallenge.deleteMany({ where: { accountId: account.id } });
      if (input.removePasskeys) await tx.passkey.deleteMany({ where: { userId: account.id } });
    });
    console.log('Password changed. All sessions for the account were revoked.');
  } finally {
    await db.$disconnect();
  }
}
main().catch(() => {
  console.error('Password recovery failed. Check the account email and installation status.');
  process.exitCode = 1;
});
