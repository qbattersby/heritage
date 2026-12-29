// Run against the populated, disposable localhost fixture from check-install.cjs.
// Supply HERITAGE_URL, HERITAGE_TEST_EMAIL (.test), and HERITAGE_TEST_PASSWORD.
'use strict';

delete process.env.DEBUG;
delete process.env.PWDEBUG;

const assert = require('node:assert/strict');
const { setTimeout: delay } = require('node:timers/promises');
const { chromium } = require('playwright');

const { HERITAGE_URL: url, HERITAGE_TEST_EMAIL: email, HERITAGE_TEST_PASSWORD: password } = process.env;
const backupPath = '/api/auth/administration/backups';
let phase = 'preflight';

class CheckFailure extends Error {}

function check(value, explanation) {
  if (!value) throw new CheckFailure(explanation);
}

function expectStatus(response, status, label) {
  check(response.status() === status, `${label} returned HTTP ${response.status()}, expected ${status}.`);
  return response;
}

async function signIn(context, address) {
  const send = () => context.request.post('/api/auth/login', { data: { email: address, password } });
  let response = await send();
  for (let attempt = 0; attempt < 3 && response.status() === 429; attempt++) {
    await delay(6100);
    response = await send();
  }
  return (await expectStatus(response, 201, 'Synthetic fixture login').json()).user;
}

function button(scope, name) {
  return scope.getByRole('button', { name, exact: true });
}

function backupResponse(response, method, origin) {
  return response.url() === origin + backupPath && response.request().method() === method;
}

async function readReport(response, status, label) {
  expectStatus(response, status, label);
  assert.match(response.headers()['cache-control'] ?? '', /\bno-store\b/);
  assert.equal(response.headers()['content-disposition'], undefined);
  const report = await response.json();
  assert.deepEqual(Object.keys(report).sort(), ['lastCompletedAt', 'state']);
  return report;
}

async function checkDate(section, timestamp, locale) {
  const time = section.locator('time');
  await time.waitFor();
  assert.equal(await time.getAttribute('datetime'), timestamp);
  const expected = await time.evaluate((element, language) => new Intl.DateTimeFormat(language, {
    dateStyle: 'medium', timeStyle: 'short',
  }).format(new Date(element.dateTime)), locale);
  assert.equal(await time.textContent(), expected);
}

async function checkDroppedStart(page, section, done) {
  // Intercept only this page after the real backup has completed. Never submit a second real job.
  let report = done;
  let posts = 0;
  await page.route('**' + backupPath, route => {
    if (route.request().method() === 'POST') {
      posts++;
      return route.abort('connectionreset');
    }
    return route.fulfill({ json: report });
  });
  const warning = section.getByText(/Heritage couldn’t confirm that the backup started/);
  const complete = section.getByText('Backup complete', { exact: true });
  const start = button(section, 'Create backup');
  const next = () => ({ state: 'complete', lastCompletedAt: new Date(Date.parse(report.lastCompletedAt) + 60_000).toISOString() });
  async function drop() {
    await start.click();
    const dialog = page.getByRole('dialog', { name: 'Confirm backup', exact: true });
    await dialog.getByLabel('Current password', { exact: true }).fill('synthetic dropped request');
    await button(dialog, 'Create backup').click();
    await warning.waitFor();
    await checkDate(section, report.lastCompletedAt, 'en-CA');
    assert(await warning.isVisible(), 'The previous completion must not confirm a new backup.');
    assert(!await complete.isVisible());
  }

  await drop();
  report = { ...report, state: 'running' };
  await section.getByText('Creating backup…', { exact: true }).waitFor();
  assert(!await warning.isVisible());
  assert(await start.isDisabled());
  report = next();
  await complete.waitFor();
  await checkDate(section, report.lastCompletedAt, 'en-CA');

  await drop();
  report = next();
  await button(section, 'Check status again').click();
  await complete.waitFor();
  await checkDate(section, report.lastCompletedAt, 'en-CA');
  assert(!await warning.isVisible());
  assert.equal(posts, 2, 'Only explicit confirmations can submit a backup.');
}

async function main() {
  check(/^http:\/\/localhost:\d+\/?$/.test(url ?? ''), 'Supply the disposable localhost URL.');
  check(/^[\w.+-]+@[\w.-]+\.test$/.test(email ?? ''), 'Supply a synthetic .test owner email.');
  check(password?.length >= 12 && password.length <= 200, 'Supply the synthetic fixture password.');
  const { origin } = new URL(url);
  const ownerEmail = email.toLowerCase();
  const domain = ownerEmail.split('@')[1];
  const viewerEmail = ownerEmail === `fixture-viewer@${domain}` ? `fixture-viewer-alt@${domain}` : `fixture-viewer@${domain}`;
  const browser = await chromium.launch(process.env.HERITAGE_CHROMIUM === 'bundled' ? {} : { channel: 'chrome' });
  try {
    async function context(overrides) {
      const active = await browser.newContext({
        baseURL: origin, extraHTTPHeaders: { Origin: origin }, locale: 'en-CA', serviceWorkers: 'block',
        reducedMotion: 'reduce', timezoneId: 'America/Toronto', ...overrides,
      });
      active.setDefaultTimeout(10000);
      await active.route('**/*', route => new URL(route.request().url()).origin === origin ? route.continue() : route.abort());
      return active;
    }
    const [owner, viewer, anonymous] = await Promise.all([context(), context(), context()]);
    assert.equal((await signIn(viewer, viewerEmail)).role, 'MEMBER');
    assert.equal((await signIn(owner, ownerEmail)).role, 'ADMIN');

    phase = 'signed-out and member access';
    for (const [visitor, status] of [[anonymous, 401], [viewer, 403]]) {
      expectStatus(await visitor.request.get(backupPath), status, 'Denied backup status');
      expectStatus(await visitor.request.post(backupPath, { data: { currentPassword: password } }), status, 'Denied backup action');
    }
    const viewerPage = await viewer.newPage();
    let viewerRequests = 0;
    viewerPage.on('request', request => { if (request.url() === origin + backupPath) viewerRequests++; });
    await viewerPage.goto('/account');
    await viewerPage.getByRole('heading', { name: 'Password and devices', exact: true }).waitFor();
    assert.equal(await viewerPage.getByRole('region', { name: 'Backups', exact: true }).count(), 0);
    assert.equal(await button(viewerPage, 'Create backup').count(), 0);
    assert.equal(viewerRequests, 0);

    phase = 'administrator Account and confirmation';
    const page = await owner.newPage();
    let browserDownloads = 0;
    page.on('download', () => { browserDownloads++; });
    const initialRead = page.waitForResponse(response => backupResponse(response, 'GET', origin));
    await page.goto('/account');
    const before = await readReport(await initialRead, 200, 'Administrator backup status');
    check(before.state !== 'running', 'Use a fixture with no backup currently running.');
    const section = page.getByRole('region', { name: 'Backups', exact: true });
    const start = button(section, 'Create backup');
    const dialog = page.getByRole('dialog', { name: 'Confirm backup', exact: true });
    const secret = dialog.getByLabel('Current password', { exact: true });
    await section.locator('button.account-backup-start:enabled').waitFor();
    await start.press('Enter');
    await dialog.waitFor();
    assert.equal(await secret.getAttribute('autocomplete'), 'current-password');
    assert(await secret.evaluate(element => element === document.activeElement));
    await page.keyboard.press('Escape');
    await dialog.waitFor({ state: 'hidden' });
    assert(await start.evaluate(element => element === document.activeElement));

    phase = 'incorrect current password';
    const wrong = password === 'incorrect fictional password' ? 'other fictional password' : 'incorrect fictional password';
    const rejected = page.waitForResponse(response => backupResponse(response, 'POST', origin));
    await start.click();
    await secret.fill(wrong);
    await button(dialog, 'Create backup').click();
    expectStatus(await rejected, 403, 'Incorrect current password');
    await dialog.getByRole('alert').getByText('Check your current password and try again.', { exact: true }).waitFor();
    assert.equal(await secret.inputValue(), '');

    phase = 'creation, progress polling and host-only completion';
    const accepted = page.waitForResponse(response => backupResponse(response, 'POST', origin));
    const polled = page.waitForResponse(response => backupResponse(response, 'GET', origin));
    await secret.fill(password);
    await button(dialog, 'Create backup').click();
    const queued = await readReport(await accepted, 202, 'Create backup');
    assert.equal(queued.state, 'running');
    await dialog.waitFor({ state: 'hidden' });
    await section.getByText('Creating backup…', { exact: true }).waitFor();
    assert(await start.isDisabled());
    await readReport(await polled, 200, 'Progress poll');
    await section.getByText('Backup complete', { exact: true }).waitFor({ timeout: 180000 });
    const done = await readReport(await owner.request.get(backupPath), 200, 'Completed backup');
    assert.equal(done.state, 'complete');
    assert.match(done.lastCompletedAt ?? '', /^\d{4}-\d{2}-\d{2}T.+Z$/);
    assert.notEqual(done.lastCompletedAt, before.lastCompletedAt);
    await checkDate(section, done.lastCompletedAt, 'en-CA');
    assert.equal(await section.getByRole('link').count(), 0);
    assert.equal(await section.getByRole('button', { name: /download/i }).count(), 0);
    assert.equal(browserDownloads, 0);
    const install = await expectStatus(await owner.request.get('/api/auth/status'), 200, 'Installation status').json();
    const collect = './heritage collect' + (install.instance && install.instance !== 'main' ? ` --instance ${install.instance}` : '');
    assert.equal(await section.locator('code').textContent(), collect);
    assert.equal(await page.evaluate(value => [location.href, JSON.stringify(localStorage), JSON.stringify(sessionStorage)]
      .some(entry => entry.includes(value)), password), false);

    phase = 'completion persists across refresh';
    await page.reload();
    await section.getByText('Backup complete', { exact: true }).waitFor();
    await checkDate(section, done.lastCompletedAt, 'en-CA');
    assert(await start.isEnabled());

    phase = 'French mobile Account and password confirmation';
    const phone = await context({ locale: 'fr-CA', viewport: { width: 320, height: 748 }, isMobile: true, hasTouch: true });
    assert.equal((await signIn(phone, ownerEmail)).role, 'ADMIN');
    const phonePage = await phone.newPage();
    await phonePage.goto('/account');
    const mobileSection = phonePage.getByRole('region', { name: 'Sauvegardes', exact: true });
    await mobileSection.getByText('Sauvegarde terminée', { exact: true }).waitFor();
    await checkDate(mobileSection, done.lastCompletedAt, 'fr-CA');
    const fits = element => element.scrollWidth <= element.clientWidth;
    assert(await mobileSection.evaluate(fits));
    const mobileStart = button(mobileSection, 'Créer une sauvegarde');
    await mobileStart.tap();
    const mobileDialog = phonePage.getByRole('dialog', { name: 'Confirmer la sauvegarde', exact: true });
    await mobileDialog.getByLabel('Mot de passe actuel', { exact: true }).waitFor();
    assert(await mobileDialog.evaluate(fits));
    await button(mobileDialog, 'Annuler').tap();
    await mobileDialog.waitFor({ state: 'hidden' });

    phase = 'recovery after a dropped backup response';
    await checkDroppedStart(page, section, done);
    console.log('Heritage web backup passed: access, password confirmation, progress, host-only completion, refresh, French mobile and dropped-response recovery.');
  } finally {
    await browser.close();
  }
}

main().catch(error => {
  // Exclude browser call logs, credentials and response bodies from test output.
  const location = error.stack?.match(/check-web-backup\.cjs:(\d+):\d+/)?.[1];
  const message = error instanceof CheckFailure ? error.message : `${error.name}${location ? ` at line ${location}` : ''}.`;
  console.error(`Heritage web backup failed during ${phase}. ${message}`);
  process.exitCode = 1;
});
