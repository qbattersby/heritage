// Added 2026-12-29. AGPL-3.0-only.
import { createHash, randomBytes } from 'node:crypto';
import {
  BadRequestException, ConflictException, HttpException, HttpStatus, Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import {
  generateAuthenticationOptions, generateRegistrationOptions,
  verifyAuthenticationResponse, verifyRegistrationResponse,
  type AuthenticationResponseJSON, type AuthenticatorTransport,
  type RegistrationResponseJSON,
} from '@simplewebauthn/server';
import { Prisma } from '../generated/prisma/client';
import type { PasskeyChallengeModel, UserModel } from '../generated/prisma/models';
import { PrismaService } from '../prisma/prisma.service';
import { verifyPassword } from './password';
import type { PasskeySettings } from './passkeys.settings';
import { createSession, lockAccount, lockSession, type Cookies } from './session';

const lifetime = 3 * 60 * 1000;
const credentialLimit = 10;
const challengeLimit = 512;
const accountChallengeLimit = 10;
const TRANSPORTS = new Set(['ble', 'cable', 'hybrid', 'internal', 'nfc', 'smart-card', 'usb']);
const digest = (value: string) => createHash('sha256').update(value).digest('hex');
const accountHandle = (id: string) => Buffer.from(id, 'utf8');

type Purpose = 'register' | 'login';
type ChallengeContext = {
  settings: PasskeySettings;
  purpose: Purpose;
  nonce?: string;
};
const unavailable = () => new UnauthorizedException('Passkey could not be verified');
const tooManyRequests = () => new HttpException('Too many attempts', HttpStatus.TOO_MANY_REQUESTS);

@Injectable()
export class PasskeysService {
  // Password reauthentication uses the same password verifier as normal sign-in.
  private readonly passwordAttempts = new Map<string, { count: number; expires: number }>();

  constructor(private readonly prisma: PrismaService) {}

  async list(userId: string) {
    return this.prisma.passkey.findMany({
      where: { userId },
      select: { id: true, label: true, createdAt: true, lastUsedAt: true },
      orderBy: { createdAt: 'asc' },
    });
  }

  async remove(cookies: Cookies, user: UserModel, id: string, password: string) {
    this.requirePassword(user, password);
    await this.prisma.$transaction(async tx => {
      await this.checkSession(tx, cookies, user);
      const result = await tx.passkey.deleteMany({ where: { id, userId: user.id } });
      if (result.count !== 1) throw new BadRequestException('Passkey unavailable');
    });
    return { ok: true };
  }

  async registrationOptions(cookies: Cookies, user: UserModel, password: string, label: string, context: ChallengeContext) {
    this.requirePassword(user, password);
    const existing = await this.prisma.passkey.findMany({
      where: { userId: user.id },
      select: { credential: true },
    });
    if (existing.length >= credentialLimit) throw new ConflictException('Passkey limit reached');
    const options = await generateRegistrationOptions({
      rpName: 'Heritage',
      rpID: context.settings.rpID,
      userID: accountHandle(user.id),
      userName: user.email,
      userDisplayName: user.displayName || user.email,
      attestationType: 'none',
      authenticatorSelection: { residentKey: 'required', userVerification: 'required' },
      excludeCredentials: existing.map(({ credential }) => ({ id: credential })),
      timeout: lifetime,
    });
    const nonce = await this.issue(context, user.id, options.challenge, { cookies, user, label });
    return { nonce, options };
  }

  async register(cookies: Cookies, user: UserModel, credential: RegistrationResponseJSON, context: ChallengeContext) {
    return this.withChallenge(context, user.id, async pending => {
      let result: Awaited<ReturnType<typeof verifyRegistrationResponse>>;
      try {
        result = await verifyRegistrationResponse({
          response: credential,
          expectedChallenge: pending.challenge,
          expectedOrigin: context.settings.origin,
          expectedRPID: context.settings.rpID,
          requireUserVerification: true,
        });
      } catch {
        throw unavailable();
      }
      if (!result.verified || !result.registrationInfo || !pending.label) throw unavailable();
      const key = result.registrationInfo.credential;
      const label = pending.label;
      const transports = Array.isArray(key.transports)
        ? [...new Set(key.transports.filter((item) => TRANSPORTS.has(item)))]
        : [];
      try {
        await this.prisma.$transaction(async (tx) => {
          await this.checkSession(tx, cookies, user);
          await this.consume(tx, pending);
          if (await tx.passkey.count({ where: { userId: user.id } }) >= credentialLimit) {
            throw new ConflictException('Passkey limit reached');
          }
          await tx.passkey.create({
            data: {
              userId: user.id, credential: key.id, publicKey: key.publicKey,
              counter: BigInt(key.counter), label, transports,
            },
          });
        });
      } catch (error) {
        if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
          throw new ConflictException('Passkey already registered');
        }
        throw error;
      }
      return { ok: true };
    });
  }

  async authenticationOptions(email: string, context: ChallengeContext) {
    const account = await this.prisma.user.findUnique({ where: { email, suspendedAt: null }, select: { id: true } });
    // Keep the options identical for known and unknown emails. The authenticator
    // selects a discoverable passkey and only verification reveals a match.
    const options = await generateAuthenticationOptions({
      rpID: context.settings.rpID, userVerification: 'required', timeout: lifetime,
    });
    const nonce = await this.issue(context, account?.id ?? digest(email), options.challenge);
    return { nonce, options };
  }

  async authenticate(credential: AuthenticationResponseJSON, context: ChallengeContext) {
    return this.withChallenge(context, undefined, async pending => {
      if (
        !credential.response ||
        credential.response.userHandle !== accountHandle(pending.accountId).toString('base64url')
      ) throw unavailable();
      const key = await this.prisma.passkey.findUnique({
        where: { credential: credential.id, userId: pending.accountId },
        include: { user: true },
      });
      if (!key || key.user.suspendedAt) throw unavailable();
      let result: Awaited<ReturnType<typeof verifyAuthenticationResponse>>;
      try {
        result = await verifyAuthenticationResponse({
          response: credential,
          expectedChallenge: pending.challenge,
          expectedOrigin: context.settings.origin,
          expectedRPID: context.settings.rpID,
          requireUserVerification: true,
          credential: {
            id: key.credential, publicKey: key.publicKey, counter: Number(key.counter),
            transports: key.transports as AuthenticatorTransport[],
          },
        });
      } catch {
        throw unavailable();
      }
      if (!result.verified) throw unavailable();
      return this.prisma.$transaction(async tx => {
        const user = await lockAccount(tx, pending.accountId);
        if (user.passwordHash !== key.user.passwordHash) throw unavailable();
        await this.consume(tx, pending);
        const updated = await tx.passkey.updateMany({
          where: { id: key.id, userId: user.id, credential: key.credential, publicKey: key.publicKey, counter: key.counter },
          data: { counter: BigInt(result.authenticationInfo.newCounter), lastUsedAt: new Date() },
        });
        if (updated.count !== 1) throw unavailable();
        return { user, sessionToken: await createSession(tx, user.id) };
      });
    });
  }

  private async checkSession(tx: Prisma.TransactionClient, cookies: Cookies, user: UserModel) {
    const current = await lockSession(tx, cookies, user.id);
    if (current.passwordHash !== user.passwordHash) throw unavailable();
  }

  private requirePassword(user: UserModel, password: string) {
    const now = Date.now();
    for (const [id, attempt] of this.passwordAttempts) {
      if (attempt.expires <= now) this.passwordAttempts.delete(id);
    }
    const attempt = this.passwordAttempts.get(user.id);
    if ((attempt?.count ?? 0) >= 10 || (!attempt && this.passwordAttempts.size >= challengeLimit)) {
      throw tooManyRequests();
    }
    if (!verifyPassword(password, user.passwordHash)) {
      this.passwordAttempts.set(user.id, { count: (attempt?.count ?? 0) + 1, expires: attempt?.expires ?? now + lifetime });
      throw new UnauthorizedException('Current password is incorrect');
    }
    this.passwordAttempts.delete(user.id);
  }

  private async issue(context: ChallengeContext, accountId: string, challenge: string,
    registration?: { cookies: Cookies; user: UserModel; label: string }) {
    const nonce = randomBytes(32).toString('base64url');
    const { purpose, settings } = context;
    const scope = { purpose, origin: settings.origin };
    await this.prisma.$transaction(async (tx) => {
      if (registration) await this.checkSession(tx, registration.cookies, registration.user);
      // One lock per database keeps storage bounded even with simultaneous requests.
      await tx.$queryRaw`SELECT 1 AS locked FROM pg_advisory_xact_lock(473852, 601)`;
      await tx.passkeyChallenge.deleteMany({ where: { expiresAt: { lte: new Date() } } });
      if (context.nonce) {
        await tx.passkeyChallenge.deleteMany({ where: { ...scope, id: digest(context.nonce) } });
      }
      const total = await tx.passkeyChallenge.count();
      const outstanding = await tx.passkeyChallenge.count({ where: { ...scope, accountId } });
      if (total >= challengeLimit || outstanding >= accountChallengeLimit) throw tooManyRequests();
      await tx.passkeyChallenge.create({
        data: { ...scope, id: digest(nonce), accountId, challenge, label: registration?.label,
          expiresAt: new Date(Date.now() + lifetime) },
      });
    });
    return nonce;
  }

  // Leave the challenge revocable during WebAuthn verification. A successful
  // operation must claim it under the account lock in the final transaction.
  private async withChallenge<T>(context: ChallengeContext, accountId: string | undefined,
    verify: (pending: PasskeyChallengeModel) => Promise<T>) {
    if (!context.nonce) throw unavailable();
    const pending = await this.prisma.passkeyChallenge.findUnique({
      where: { id: digest(context.nonce), purpose: context.purpose, accountId,
        origin: context.settings.origin, expiresAt: { gt: new Date() } },
    });
    if (!pending) throw unavailable();
    try {
      return await verify(pending);
    } catch (error) {
      // A failed verification (including rollback) also spends the nonce.
      await this.prisma.passkeyChallenge.deleteMany({ where: { id: pending.id } });
      throw error;
    }
  }

  private async consume(tx: Prisma.TransactionClient, pending: PasskeyChallengeModel) {
    const claimed = await tx.passkeyChallenge.deleteMany({
      where: { id: pending.id, accountId: pending.accountId, purpose: pending.purpose,
        origin: pending.origin, challenge: pending.challenge, expiresAt: { gt: new Date() } },
    });
    if (claimed.count !== 1) throw unavailable();
  }
}
