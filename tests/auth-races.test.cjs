// Run from a built heritage-api workspace with node --test /path/to/tests/auth-races.test.cjs.
// Prisma's development dependencies provide an ephemeral in-memory database.
// No running installation or DATABASE_URL is used.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { createRequire } = require('node:module');
const { randomUUID } = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const api = createRequire(path.resolve('package.json'));
const cli = createRequire(api.resolve('prisma/package.json'));
const dev = createRequire(cli.resolve('@prisma/dev'));
const { PGlite } = dev('@electric-sql/pglite');
const { PGLiteSocketServer } = dev('@electric-sql/pglite-socket');
const { PrismaPg } = api('@prisma/adapter-pg');
const { PrismaClient } = api('./dist/generated/prisma/client.js');
const { AuthService } = api('./dist/auth/auth.service.js');
const { AuthController } = api('./dist/auth/auth.controller.js');
const { currentUser } = api('./dist/auth/session.js');
const { hashPassword } = api('./dist/auth/password.js');

// Only the authenticator's verdict is simulated. Each test can finish another
// operation in the gap between taking the credential snapshot and returning it.
const webauthn = api('@simplewebauthn/server');
const moduleEntry = api.cache[api.resolve('@simplewebauthn/server')];
moduleEntry.exports = {
  ...webauthn,
  async verifyRegistrationResponse({ response }) {
    await response.duringVerification?.();
    return { verified: true, registrationInfo: { credential: {
      id: response.id, publicKey: Buffer.from([1, 2, 3]), counter: 0, transports: ['internal'],
    } } };
  },
  async verifyAuthenticationResponse({ response }) {
    await response.duringVerification?.();
    return { verified: !response.invalid, authenticationInfo: { newCounter: 1 } };
  },
};
const { PasskeysService } = api('./dist/auth/passkeys.service.js');
const { PasskeysController } = api('./dist/auth/passkeys.controller.js');
const { passkeySettings } = api('./dist/auth/passkeys.settings.js');
moduleEntry.exports = webauthn;

const origin = 'https://family.example.test';
const password = 'synthetic test password';
const replacement = 'different synthetic password';
const settings = { origin, secure: true, rpID: new URL(origin).hostname };
let engine, server, folder, db, auth, keys;
before(async () => {
  Object.assign(process.env, {
    FRONTEND_URL: origin, HERITAGE_MODE: 'standalone', HERITAGE_PASSKEYS: 'on', HERITAGE_INVITES: 'on',
  });
  delete process.env.HEIRLOOM_MODE;
  engine = await PGlite.create();
  for (const name of fs.readdirSync('prisma/migrations').filter(n => /^\d/.test(n)).sort()) {
    await engine.exec(fs.readFileSync(path.join('prisma/migrations', name, 'migration.sql'), 'utf8'));
  }
  folder = fs.mkdtempSync('/tmp/heritage-auth-');
  server = new PGLiteSocketServer({ db: engine, path: path.join(folder, '.s.PGSQL.5432') });
  await server.start();
  db = new PrismaClient({ adapter: new PrismaPg({
    host: folder, port: 5432, user: 'postgres', database: 'postgres', max: 1, ssl: false,
  }) });
  auth = new AuthService(db);
  keys = new PasskeysService(db);
});
after(async () => {
  await db?.$disconnect();
  await server?.stop();
  await engine?.close();
  if (folder) fs.rmSync(folder, { recursive: true, force: true });
});

function browser() {
  const cookies = {};
  return {
    cookies,
    request: () => ({ cookies: { ...cookies }, method: 'POST', get: () => origin }),
    response: {
      cookie(name, value, options) {
        assert.equal(options.httpOnly, true);
        assert.equal(options.secure, true);
        cookies[name] = value;
      },
      clearCookie(name) { delete cookies[name]; },
    },
  };
}

async function withEnv(values, run) {
  const saved = {};
  for (const key of Object.keys(values)) {
    saved[key] = process.env[key];
    if (values[key] === undefined) delete process.env[key];
    else process.env[key] = values[key];
  }
  try {
    return await run();
  } finally {
    for (const key of Object.keys(saved)) {
      if (saved[key] === undefined) delete process.env[key];
      else process.env[key] = saved[key];
    }
  }
}

const configFor = values => ({
  get: key => key === 'FRONTEND_URL' ? origin : values[key],
});

async function account() {
  const email = randomUUID() + '@example.test';
  const user = await db.user.create({ data: { email, passwordHash: hashPassword(password) } });
  const client = browser();
  const body = await new AuthController(auth, db).login({ email, password }, client.response);
  assert.deepEqual(Object.keys(body), ['user']);
  assert.equal((await currentUser(db, client.cookies)).id, user.id);
  return { user, cookies: client.cookies, credential: randomUUID() };
}

// Run a competing change immediately before the transaction that persists
// the result. No sleeps or guesses about scheduler timing are needed.
function beforeTransaction(change) {
  return new Proxy(db, { get(target, key) {
    if (key !== '$transaction') return target[key];
    return async callback => {
      await change();
      return target.$transaction(callback);
    };
  } });
}

async function recover(user) {
  await db.$transaction(async tx => {
    await tx.user.update({ where: { id: user.id }, data: { passwordHash: hashPassword(replacement) } });
    await tx.session.deleteMany({ where: { userId: user.id } });
    await tx.passkeyChallenge.deleteMany({ where: { accountId: user.id } });
  });
}

async function registration({ cookies, user, credential }) {
  const { nonce } = await keys.registrationOptions(cookies, user, password, 'Test device', { settings, purpose: 'register' });
  return duringVerification => keys.register(cookies, user, { id: credential, duringVerification },
    { settings, purpose: 'register', nonce });
}

async function signIn(person) {
  const { user, credential } = person;
  await (await registration(person))();
  const client = browser();
  const controller = new PasskeysController(keys, auth);
  await controller.authenticationOptions(client.request(), client.response, { email: user.email });
  const request = client.request();
  const verify = (duringVerification, invalid = false) => controller.authenticate(request, client.response, {
    credential: { id: credential, response: { userHandle: Buffer.from(user.id).toString('base64url') },
      duringVerification, invalid },
  });
  return { verify, client };
}

test('setup and invitation acceptance expose the session only in the cookie', async () => {
  const setupCode = randomUUID();
  const service = new AuthService(db, configFor({ HERITAGE_SETUP_CODE: setupCode }));
  const controller = new AuthController(service, db);
  const admin = browser();
  const owner = await controller.setup({ email: 'owner@example.test', password, setupCode }, admin.response);
  assert.deepEqual(Object.keys(owner), ['user']);
  assert.equal((await currentUser(db, admin.cookies)).id, owner.user.id);
  const tree = await db.tree.create({ data: { name: 'Test' } });
  const invitation = await service.createInvitation(admin.cookies, tree.id, 'VIEWER');
  const guest = browser();
  const member = await controller.acceptInvitation(guest.request(), invitation.token, undefined,
    { email: 'guest@example.test', password }, guest.response);
  assert.deepEqual(Object.keys(member).sort(), ['role', 'treeId', 'user']);
  assert.equal((await currentUser(db, guest.cookies)).id, member.user.id);
});

test('setup code prefers HERITAGE_SETUP_CODE and does not fall through an invalid new value', async () => {
  const current = 'n'.repeat(24);
  const legacy = 'l'.repeat(24);
  const passed = { message: 'setup passed the code check' };
  const unreachable = { $transaction() { throw Error(passed.message); } };
  const attempt = (values, code) => new AuthService(unreachable, configFor(values))
    .setupFirstAdmin('owner@example.test', password, undefined, code);
  await assert.rejects(attempt({ HERITAGE_SETUP_CODE: current }, current), passed);
  await assert.rejects(attempt({ HEIRLOOM_SETUP_CODE: legacy }, legacy), passed);
  await assert.rejects(attempt({ HERITAGE_SETUP_CODE: current, HEIRLOOM_SETUP_CODE: legacy }, current), passed);
  await assert.rejects(attempt({ HERITAGE_SETUP_CODE: current, HEIRLOOM_SETUP_CODE: legacy }, legacy),
    { message: 'Invalid setup code' });
  for (const bad of ['', 'short', 'n'.repeat(23)]) {
    await assert.rejects(attempt({ HERITAGE_SETUP_CODE: bad, HEIRLOOM_SETUP_CODE: legacy }, legacy),
      { message: 'Invalid setup code' });
  }
  for (const values of [{}, { HERITAGE_SETUP_CODE: '', HEIRLOOM_SETUP_CODE: '' }]) {
    await assert.rejects(attempt(values, current), { message: 'Invalid setup code' });
  }
});

test('passkey settings prefer HERITAGE_MODE and preserve origin checks', async () => {
  await withEnv({ FRONTEND_URL: origin, HERITAGE_MODE: 'standalone', HEIRLOOM_MODE: undefined }, () => {
    assert.deepEqual(passkeySettings(), settings);
  });
  await withEnv({ FRONTEND_URL: origin, HERITAGE_MODE: undefined, HEIRLOOM_MODE: 'standalone' }, () => {
    assert.deepEqual(passkeySettings(), settings);
  });
  await withEnv({ FRONTEND_URL: origin, HERITAGE_MODE: 'standalone', HEIRLOOM_MODE: 'production' }, () => {
    assert.deepEqual(passkeySettings(), settings);
  });
  for (const mode of ['production', '', 'STANDALONE']) {
    await withEnv({ FRONTEND_URL: origin, HERITAGE_MODE: mode, HEIRLOOM_MODE: 'standalone' }, () => {
      assert.equal(passkeySettings(), undefined);
    });
  }
  for (const bad of [
    origin + '/', origin + '/path', origin + '?query', 'http://family.example.test',
    'http://localhost', 'ftp://family.example.test',
  ]) {
    await withEnv({ FRONTEND_URL: bad, HERITAGE_MODE: 'standalone', HEIRLOOM_MODE: undefined }, () => {
      assert.equal(passkeySettings(), undefined);
    });
  }
  await withEnv({ FRONTEND_URL: 'http://localhost:5173', HERITAGE_MODE: 'standalone', HEIRLOOM_MODE: undefined }, () => {
    assert.deepEqual(passkeySettings(), { origin: 'http://localhost:5173', rpID: 'localhost', secure: false });
  });
  await withEnv({ FRONTEND_URL: origin, HERITAGE_MODE: 'standalone', HERITAGE_PASSKEYS: 'off' }, () => {
    assert.equal(passkeySettings(), undefined);
  });
});

function recoverMode(values, input = '') {
  const env = { ...process.env };
  delete env.HERITAGE_MODE;
  delete env.HEIRLOOM_MODE;
  Object.assign(env, values);
  return spawnSync(process.execPath, ['-e', `
    const Module = require('node:module');
    const load = Module._load;
    Module._load = function(request) {
      if (request === './prisma/prisma.service') return { PrismaService: class {
        async $transaction(fn) {
          let locked = false, revoked = false;
          await fn({
            $executeRaw: async sql => { locked = sql[0].includes('pg_advisory_xact_lock'); },
            archiveGrant: { deleteMany: async ({ where }) => { revoked = locked && where.userId === 'synthetic'; } },
            user: { update: async () => ({ id: 'synthetic' }) },
            session: { deleteMany: async () => ({ count: 0 }) },
            passkeyChallenge: { deleteMany: async () => ({ count: 0 }) },
            passkey: { deleteMany: async () => ({ count: 0 }) },
          });
          if (!revoked) throw Error('Expected archive revocation under the access lock');
        }
        async $disconnect() {}
      } };
      return load.apply(this, arguments);
    };
    require('./dist/recover.js');
  `], { cwd: process.cwd(), env, input, encoding: 'utf8' });
}

test('recover prefers HERITAGE_MODE and does not fall through an invalid new value', () => {
  const input = JSON.stringify({ email: 'owner@example.test', password, removePasskeys: true });
  for (const values of [
    { HERITAGE_MODE: 'standalone' },
    { HEIRLOOM_MODE: 'standalone' },
    { HERITAGE_MODE: 'standalone', HEIRLOOM_MODE: 'production' },
  ]) {
    const result = recoverMode(values, input);
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, /Password changed/);
  }
  for (const values of [
    {},
    { HERITAGE_MODE: 'production', HEIRLOOM_MODE: 'standalone' },
    { HERITAGE_MODE: '', HEIRLOOM_MODE: 'standalone' },
  ]) {
    const result = recoverMode(values, input);
    assert.equal(result.status, 1);
    assert.match(result.stderr, /Password recovery failed/);
    assert.equal(result.stdout, '');
  }
});

test('recovery wins before a password login can create its session', async () => {
  const { user } = await account();
  const delayed = beforeTransaction(() => recover(user));
  const client = browser();
  const controller = new AuthController(new AuthService(delayed), delayed);
  await assert.rejects(controller.login({ email: user.email, password }, client.response), { status: 401 });
  assert.deepEqual(client.cookies, {});
  assert.equal(await db.session.count({ where: { userId: user.id } }), 0);
  await new AuthController(auth, db).login({ email: user.email, password: replacement }, client.response);
  assert.equal((await currentUser(db, client.cookies)).id, user.id);
});

test('an expired guard snapshot cannot issue a registration challenge or remove a key', async () => {
  const person = await account();
  const { user, cookies } = person;
  await (await registration(person))();
  const [key] = await keys.list(user.id);
  const delayed = new PasskeysService(beforeTransaction(() => recover(user)));
  await assert.rejects(delayed.registrationOptions(cookies, user, password, 'Lost', { settings, purpose: 'register' }),
    { status: 401 });
  assert.equal(await db.passkeyChallenge.count({ where: { accountId: user.id } }), 0);
  await assert.rejects(keys.remove(cookies, user, key.id, password), { status: 401 });
  assert.equal((await keys.list(user.id)).length, 1);
});

for (const [action, change] of [
  ['sign-out', ({ user }) => db.session.deleteMany({ where: { userId: user.id } })],
  ['recovery', ({ user }) => recover(user)],
  ['session revocation', ({ cookies, user }) => auth.accountSecurity(cookies, user.id, password)],
  ['suspension', ({ user }) => db.user.update({ where: { id: user.id }, data: { suspendedAt: new Date() } })],
  ['challenge revocation', ({ user }) => db.passkeyChallenge.deleteMany({ where: { accountId: user.id } })],
]) {
  test('passkey enrollment fails after ' + action + ' during verification', async () => {
    const person = await account();
    const complete = await registration(person);
    await assert.rejects(complete(() => change(person)), { status: 401 });
    assert.deepEqual(await keys.list(person.user.id), []);
  });
}

for (const action of ['recovery', 'session revocation', 'suspension', 'key removal', 'challenge expiration']) {
  test('passkey sign-in fails after ' + action + ' during verification', async () => {
    const person = await account();
    const { user, cookies } = person;
    const { verify, client } = await signIn(person);
    const [key] = await keys.list(user.id);
    await assert.rejects(verify(async () => {
      switch (action) {
        case 'recovery': return recover(user);
        case 'session revocation': return auth.accountSecurity(cookies, user.id, password);
        case 'suspension': return db.user.update({ where: { id: user.id }, data: { suspendedAt: new Date() } });
        case 'key removal': return keys.remove(cookies, user, key.id, password);
        case 'challenge expiration': return db.passkeyChallenge.updateMany({
          where: { accountId: user.id }, data: { expiresAt: new Date(0) },
        });
      }
    }), { status: 401 });
    assert.deepEqual(client.cookies, {});
    const revoked = ['recovery', 'session revocation'].includes(action);
    assert.equal(await db.session.count({ where: { userId: user.id } }), revoked ? 0 : 1);
    const [remaining] = await keys.list(user.id);
    if (action === 'key removal') assert.equal(remaining, undefined);
    else assert.equal(remaining.lastUsedAt, null);
  });
}

test('a failed session insert rolls back the passkey counter and spends the challenge', async () => {
  const person = await account();
  const { verify, client } = await signIn(person);
  await db.$executeRaw`ALTER TABLE "Session" ADD CONSTRAINT reject_test_session CHECK (false) NOT VALID`;
  try {
    await assert.rejects(verify(), /reject_test_session/);
  } finally {
    await db.$executeRaw`ALTER TABLE "Session" DROP CONSTRAINT reject_test_session`;
  }
  const key = await db.passkey.findUniqueOrThrow({ where: { credential: person.credential } });
  assert.equal(key.counter, 0n);
  assert.equal(key.lastUsedAt, null);
  assert.deepEqual(client.cookies, {});
  await assert.rejects(verify(), { status: 401 });
});

test('a valid assertion issues one cookie, and failed and successful challenges cannot be replayed', async () => {
  const person = await account();
  const { verify, client } = await signIn(person);
  const body = await verify();
  assert.deepEqual(Object.keys(body), ['user']);
  assert.equal((await currentUser(db, client.cookies)).id, person.user.id);
  await assert.rejects(verify(), { status: 401 });
  const second = await signIn(await account());
  await assert.rejects(second.verify(undefined, true), { status: 401 });
  await assert.rejects(second.verify(), { status: 401 });
});
