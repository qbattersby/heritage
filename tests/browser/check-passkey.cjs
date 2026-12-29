// Run against an isolated, initialized Heritage instance with a synthetic owner.
const assert = require('node:assert/strict');
const { chromium, request } = require('playwright');

const base = process.env.HERITAGE_URL || process.argv[2];
assert.match(base ?? '', /^http:\/\/localhost:\d+$/);
const email = process.env.HERITAGE_TEST_EMAIL;
const password = process.env.HERITAGE_TEST_PASSWORD;
assert(email?.endsWith('.test'), 'Use a synthetic owner with a .test address');
assert(password, 'Set the synthetic owner password');
const path = '/api/auth/passkeys';
const label = 'Test device';

async function check() {
  const browser = await chromium.launch();
  try {
    const context = await browser.newContext({ locale: 'en-CA', reducedMotion: 'reduce' });
    const page = await context.newPage();
    const cdp = await context.newCDPSession(page);
    await cdp.send('WebAuthn.enable');
    const { authenticatorId } = await cdp.send('WebAuthn.addVirtualAuthenticator', {
      options: {
        protocol: 'ctap2', transport: 'internal',
        hasResidentKey: true, hasUserVerification: true,
        automaticPresenceSimulation: true, isUserVerified: true,
      },
    });
    const endpoint = (suffix) => base + '/api/auth' + suffix;
    const post = (suffix, data) => context.request.post(endpoint(suffix), {
      headers: { Origin: base }, data,
    });
    const status = await context.request.get(endpoint('/status'));
    assert(status.ok());
    const installed = await status.json();
    assert.equal(installed.passkeysEnabled, true);
    assert.equal((await context.request.get(base + path)).status(), 401);
    assert.equal((await context.request.post(base + path + '/login/options', {
      headers: { Origin: 'https://unrelated.example.test' }, data: { email },
    })).status(), 403);

    assert.equal(installed.setupRequired, false, 'Initialize the isolated instance first');
    const login = await post('/login', { email, password });
    assert(login.ok(), 'Synthetic fixture sign-in failed: HTTP ' + login.status());

    await page.goto(base + '/account');
    const card = page.getByRole('region', { name: 'Passkeys' });
    const add = () => card.getByRole('button', { name: 'Add a passkey', exact: true });
    const remove = () => card.getByRole('button', { name: 'Remove ' + label, exact: true });
    const currentPassword = () => card.getByLabel('Current password');
    await add().click();
    await card.getByLabel('Passkey name').fill(label);
    await currentPassword().fill('incorrect fixture password');
    await add().click();
    await card.getByText('Check your current password and try again.').waitFor();
    await currentPassword().fill(password);
    await add().click();
    await card.getByText('Passkey added.').waitFor();
    await remove().waitFor();
    const authenticators = await cdp.send('WebAuthn.getCredentials', { authenticatorId });
    assert.equal(authenticators.credentials.length, 1);

    const list = await context.request.get(base + path);
    assert(list.headers()['cache-control'].split(',').map(x => x.trim()).includes('no-store'));
    const [key] = await list.json();
    assert.deepEqual(Object.keys(key).sort(), ['createdAt', 'id', 'label', 'lastUsedAt']);
    assert.equal(key.label, label);
    assert.equal(key.lastUsedAt, null);

    assert((await post('/logout', {})).ok());
    await page.goto(base + '/account');
    await page.waitForURL(base + '/login');
    const withPasskey = () => page.getByRole('button', { name: 'Sign in with a passkey', exact: true });
    const passkeyEmail = () => page.getByLabel('Email address for your passkey');
    await withPasskey().click();
    await passkeyEmail().fill('unrecognized@example.test');
    await withPasskey().click();
    await page.getByText('Could not sign in with a passkey. You can use your password.').waitFor();
    assert.equal((await context.request.get(endpoint('/me'))).status(), 401);

    await passkeyEmail().fill(email);
    const sentVerification = page.waitForRequest(base + path + '/login/verify');
    const verificationResult = page.waitForResponse(base + path + '/login/verify');
    await withPasskey().click();
    const sent = await sentVerification;
    const verified = await verificationResult;
    assert(verified.ok(), 'Passkey sign-in failed: HTTP ' + verified.status());
    const result = await verified.json();
    assert.deepEqual(Object.keys(result), ['user']);
    assert.equal(result.user.email, email);
    const sessionCookies = (await context.cookies(base)).filter(cookie =>
      /^heritage_[a-f0-9]{12}$/.test(cookie.name));
    assert.equal(sessionCookies.length, 1);
    assert.equal(sessionCookies[0].httpOnly, true);
    await page.waitForURL(base + '/account');
    await card.getByText(/^Last used /).waitFor();

    const replayClient = await request.newContext();
    try {
      const capturedCookie = (await sent.allHeaders()).cookie || '';
      assert.match(capturedCookie, /heritage_passkey_login_/);
      const verify = (cookie) => replayClient.post(base + path + '/login/verify', {
        headers: { Origin: base, ...(cookie ? { Cookie: cookie } : {}) }, data: sent.postDataJSON(),
      });
      assert.equal((await verify()).status(), 401, 'An unbound browser accepted the assertion');
      assert.equal((await verify(capturedCookie)).status(), 401, 'The consumed challenge was accepted twice');
    } finally {
      await replayClient.dispose();
    }

    await remove().click();
    await currentPassword().fill('incorrect fixture password');
    const confirmRemove = () => card.getByRole('button', { name: 'Remove', exact: true });
    await confirmRemove().click();
    await card.getByText('Check your current password and try again.').waitFor();
    await currentPassword().fill(password);
    await confirmRemove().click();
    await card.getByText('Passkey removed.').waitFor();
    await card.getByText('No passkeys registered.').waitFor();

    assert((await post('/logout', {})).ok());
    await page.goto(base + '/account');
    await page.waitForURL(base + '/login');
    await withPasskey().click();
    await passkeyEmail().fill(email);
    await withPasskey().click();
    await page.getByText('Could not sign in with a passkey. You can use your password.').waitFor();
    assert.equal((await context.request.get(endpoint('/me'))).status(), 401);

    assert((await post('/login', { email, password })).ok());
    await page.evaluate(() => localStorage.setItem('heirloom-lang', 'fr'));
    await page.goto(base + '/account');
    await page.getByRole('region', { name: 'Clés d’accès' }).getByText('Aucune clé d’accès enregistrée.').waitFor();
    console.log('Passkey enrollment, account-bound sign-in, replay rejection, removal, password recovery, and French account UI passed.');
  } finally {
    await browser.close();
  }
}

check().catch(error => {
  console.error(error.message);
  process.exitCode = 1;
});
