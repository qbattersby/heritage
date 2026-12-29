// Run with node tests/browser/check-account.cjs [compiled-client-directory].
// A separate, disposable tree per role. Never send edits to a running preview.
const assert = require('node:assert/strict');
const { once } = require('node:events');
const { chromium, webkit } = require('playwright');
const { createPreview, previewDist } = require('../preview/server.cjs');
const dist = previewDist(process.argv[2]);
const button = (host, name) => host.getByRole('button', { name, exact: true });
const change = { operationName: 'SetSelfPerson', variables: { treeId: 'sample', personId: 'b' } };

async function check(browser, guest) {
  const server = createPreview({ dist, guest });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const base = 'http://127.0.0.1:' + server.address().port;
  const phone = browser.browserType() === webkit;
  const context = await browser.newContext({
    viewport: { width: phone ? 390 : 1368, height: 844 }, locale: 'en-CA',
    serviceWorkers: 'block', reducedMotion: 'reduce', colorScheme: phone ? 'dark' : 'light',
  });
  context.setDefaultTimeout(6500);
  const writes = [], grants = [], errors = [];
  let signouts = 0;
  context.on('weberror', e => errors.push(e.error().message));
  await context.route('**/*', async route => {
    const request = route.request(), url = new URL(request.url());
    if (url.origin !== base) {
      errors.push('Unexpected request to ' + url.origin);
      return route.abort();
    }
    if (url.pathname === '/api/auth/logout' && request.method() === 'POST' && ++signouts === 1) {
      return route.fulfill({ status: 503, json: { message: 'Try again' } });
    }
    if (url.pathname === '/api/auth/administration/users/guest/trees/sample' && request.method() === 'POST') {
      grants.push(request.postDataJSON());
      if (guest || grants.length !== 1) return route.abort();
      return route.fulfill({ json: { ok: true } });
    }
    if (url.pathname === '/api/auth/administration' && request.method() === 'GET' && grants.length) {
      const response = await route.fetch({ maxRedirects: 0 });
      const json = await response.json();
      json.users.find(person => person.id === 'guest').memberships.find(tree => tree.treeId === 'sample').role = grants[0].role;
      return route.fulfill({ response, json });
    }
    if (url.pathname === '/graphql' && request.method() === 'POST') {
      const { operationName, query, variables } = request.postDataJSON();
      if (!/^\s*query\b/.test(query)) {
        writes.push({ operationName, variables });
        if (guest || operationName !== change.operationName || writes.length !== 1) return route.abort();
      }
    }
    return route.continue();
  });
  try {
    const page = await context.newPage();
    const avatar = page.locator('.family-header .family-menu');
    const menu = page.locator('.family-header .family-account[open]');
    const mine = menu.getByRole('button', { name: /My profile/ });
    const profile = page.locator('.profile-page');
    async function portrait(id) {
      const path = '/api/media/portrait-' + id + '/file';
      const photo = avatar.locator('img[src$="' + path + '"]');
      await photo.waitFor();
      assert.equal(await photo.evaluate(async el => {
        await el.decode();
        return new URL(el.currentSrc).pathname;
      }), path);
    }
    async function visit(query, name) {
      await button(page, 'Find person').click();
      const search = page.getByRole('searchbox');
      await search.fill(query);
      await search.press('Enter');
      await page.locator('.person-heading strong').filter({ hasText: name }).waitFor();
      await button(page.locator('.family-current'), 'Profile').click();
      await profile.locator('.profile-name').filter({ hasText: name }).waitFor();
    }
    await page.goto(base + '/trees/sample');
    const current = page.locator('.family-switch button[aria-pressed=true]');
    const next = page.locator('.family-switch button[aria-pressed=false]').first();
    const state = item => item.evaluate(el => {
      const { backgroundColor, boxShadow, textDecorationLine } = getComputedStyle(el);
      return { backgroundColor, boxShadow, textDecorationLine };
    });
    await current.waitFor();
    const activeView = await state(current);
    assert.notEqual(activeView.boxShadow, 'none', 'active view has no indicator');
    await current.hover();
    assert.deepEqual(await state(current), activeView, 'active view also took the hover background');
    const baseView = await state(next);
    await next.hover();
    const hoverView = await state(next);
    assert.notEqual(hoverView.backgroundColor, baseView.backgroundColor, 'no hover feedback on alternate view');
    await page.mouse.down();
    assert.notEqual((await state(next)).backgroundColor, hoverView.backgroundColor, 'pressed view still looks hovered');
    await page.mouse.move(1, 1);
    await page.mouse.up();
    await visit('August 1930', 'August Reed');
    if (guest) assert.equal(await avatar.locator('img').count(), 0);
    else await portrait('a');
    const ring = () => avatar.evaluate(el => getComputedStyle(el.firstElementChild).boxShadow);
    const idle = await ring();
    await avatar.hover();
    const over = await ring();
    assert.notEqual(over, idle, 'no avatar hover feedback');
    await page.mouse.down();
    assert.notEqual(await ring(), over, 'pressed avatar is indistinguishable from hover');
    await page.mouse.up();
    await menu.waitFor();
    assert.notEqual(await ring(), over, 'open menu and avatar hover look identical');
    const account = menu.getByRole('link', { name: 'Account', exact: true });
    assert.equal(await account.getAttribute('href'), '/account');
    const peopleAccess = menu.getByRole('link', { name: 'People & access', exact: true });
    if (guest) assert.equal(await peopleAccess.count(), 0);
    else assert.equal(await peopleAccess.getAttribute('href'), '/administration');
    await button(menu, 'Sign out').waitFor();
    const appearance = menu.getByRole('combobox', { name: 'Appearance' });
    const plain = () => appearance.evaluate(el => [el, el.parentElement, el.parentElement.querySelector('span')]
      .every(node => !getComputedStyle(node).textDecorationLine.includes('underline')));
    await appearance.hover();
    assert(await plain(), 'underlined Appearance on hover');
    await page.mouse.move(1, 1);
    await (guest ? account : peopleAccess).press(phone ? 'Alt+Tab' : 'Tab');
    assert(await appearance.evaluate(el => el === document.activeElement), 'keyboard did not reach Appearance');
    assert(await plain(), 'underlined Appearance on focus');
    if (!phone) assert(await appearance.evaluate(el => {
      const style = getComputedStyle(el.parentElement);
      return el.matches(':focus-visible') && style.outlineStyle !== 'none' && parseFloat(style.outlineWidth) >= 2;
    }), 'Appearance has no visible keyboard focus');

    if (guest) {
      assert.equal(await mine.count(), 0);
      await page.keyboard.press('Escape');
      await menu.waitFor({ state: 'hidden' });
    } else {
      assert.match(await mine.innerText(), /Arlo Reed/);
      const background = () => mine.evaluate(el => getComputedStyle(el).backgroundColor);
      const rest = await background();
      await mine.hover();
      const hover = await background();
      assert.notEqual(hover, rest, 'no hover feedback on My profile');
      await page.mouse.down();
      assert.notEqual(await background(), hover, 'no pressed feedback on My profile');
      await page.mouse.up();
      await profile.locator('.profile-name').filter({ hasText: 'Arlo Reed' }).waitFor();
      await portrait('a');
      await visit('Noa Brooks', 'Noa Brooks');
      await portrait('a');
      assert.deepEqual(writes, []);
      await button(profile, 'Edit').click();
      await button(page, 'This is me').click();
      await portrait('b');
      await page.reload();
      await portrait('b');
      await avatar.click();
      assert.match(await mine.innerText(), /Noa Brooks/);
      await page.keyboard.press('Escape');
    }
    await avatar.click();
    if (phone) await menu.getByRole('combobox', { name: 'Language' }).selectOption('fr');
    const administrationName = phone ? 'Personnes et accès' : 'People & access';
    if (guest) {
      assert.equal(await menu.getByRole('link', { name: administrationName, exact: true }).count(), 0);
      assert.equal((await context.request.get(base + '/api/auth/administration')).status(), 403);
      await page.goto(base + '/administration');
      await page.waitForURL(base + '/trees');
    } else {
      await menu.getByRole('link', { name: administrationName, exact: true }).click();
      await page.waitForURL(base + '/administration');
      await page.getByRole('heading', { name: administrationName, exact: true }).waitFor();
      const search = page.getByRole('searchbox', { name: phone ? 'Rechercher des comptes' : 'Search accounts', exact: true });
      const directory = page.getByRole('region', { name: phone ? 'Comptes' : 'Accounts', exact: true });
      const row = directory.getByRole('button', { name: /guest@example\.invalid/ });
      await row.waitFor();
      await search.fill('guest@example.invalid');
      await directory.getByText('preview@example.invalid', { exact: true }).waitFor({ state: 'detached' });
      await row.press('Enter');
      const details = page.getByRole('region', { name: 'Guest', exact: true });
      await details.locator('h2:focus').waitFor();
      const changeRole = phone ? 'Modifier le rôle' : 'Change role';
      const edit = button(details, changeRole + ' · Meadow Family');
      await edit.click();
      const confirmation = page.getByRole('dialog', { name: changeRole, exact: true });
      await confirmation.waitFor();
      const save = button(confirmation, phone ? 'Enregistrer le rôle' : 'Save tree role');
      assert(await save.isDisabled());
      const role = confirmation.getByRole('combobox', { name: phone ? 'Rôle' : 'Role', exact: true });
      await role.selectOption('CONTRIBUTOR');
      await button(confirmation, phone ? 'Annuler' : 'Cancel').click();
      await confirmation.waitFor({ state: 'detached' });
      assert.deepEqual(grants, []);
      await edit.click();
      await role.selectOption('CONTRIBUTOR');
      await confirmation.locator('input[autocomplete="current-password"]').fill('fictional current password');
      await save.click();
      await confirmation.waitFor({ state: 'detached' });
      await page.locator('.admin-memberships li').filter({ hasText: 'Meadow Family' })
        .getByText(phone ? 'Éditeur' : 'Editor', { exact: true }).waitFor();
      assert.deepEqual(grants, [{ role: 'CONTRIBUTOR', currentPassword: 'fictional current password' }]);
      if (phone) await page.setViewportSize({ width: 320, height: 844 });
      assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    }
    await avatar.click();
    const accountName = phone ? 'Compte' : 'Account';
    const signOutName = phone ? 'Déconnexion' : 'Sign out';
    await menu.getByRole('link', { name: accountName, exact: true }).click();
    await page.waitForURL(base + '/account');
    await page.getByRole('heading', { name: accountName, exact: true }).waitFor();
    await page.locator('.profile-intro p').getByText(guest ? 'guest@example.invalid' : 'preview@example.invalid').waitFor();
    await page.getByText(phone ? 'Les clés d’accès ne sont pas disponibles sur cette installation.' :
      'Passkeys are unavailable on this installation.', { exact: true }).waitFor();
    await avatar.click();
    await button(menu, signOutName).click();
    await menu.getByRole('alert').getByText(phone ? 'Déconnexion impossible. Réessayez.' :
      'Could not sign out. Try again.', { exact: true }).waitFor();
    assert.equal(page.url(), base + '/account');
    await button(menu, signOutName).click();
    await page.waitForURL(base + '/login');
    await page.getByRole('heading', { name: phone ? 'Bon retour' : 'Welcome back', exact: true }).waitFor();
    assert.equal((await context.request.get(base + '/api/auth/me')).status(), 401);
    await page.goto(base + '/trees/sample');
    await page.waitForURL(base + '/login');
    assert.equal(signouts, 2);
    assert.deepEqual(writes, guest ? [] : [change]);
    assert.deepEqual(errors, []);
  } finally {
    await context.close();
    await new Promise(resolve => server.close(resolve));
  }
}

async function accountSecurity(browser, passwordChange) {
  const server = createPreview({ dist, guest: !passwordChange });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const base = 'http://127.0.0.1:' + server.address().port;
  const endpoint = passwordChange ? '/api/auth/password' : '/api/auth/sessions/revoke';
  const fr = browser.browserType() === webkit;
  const context = await browser.newContext({ locale: fr ? 'fr-CA' : 'en-CA',
    viewport: { width: fr ? 320 : 1280, height: 840 }, serviceWorkers: 'block' });
  context.setDefaultTimeout(6500);
  const requests = [];
  await context.route('**/*', async route => {
    const request = route.request();
    const { origin, pathname } = new URL(request.url());
    if (origin !== base) return route.abort();
    if (pathname !== endpoint || request.method() !== 'POST') return route.continue();
    requests.push(request.postDataJSON());
    if (requests.length === 1) return route.fulfill({ status: 403, json: { code: 'CURRENT_PASSWORD' } });
    const response = await route.fetch({ url: base + '/api/auth/logout', maxRedirects: 0 });
    return route.fulfill({ response });
  });
  try {
    const page = await context.newPage();
    await page.goto(base + '/account');
    const account = page.getByRole('heading', { name: fr ? 'Compte' : 'Account', exact: true });
    await account.waitFor();
    const action = passwordChange ? 'Change password' : 'Déconnecter tous les appareils';
    await button(page, action).click();
    const replacement = page.locator('input[autocomplete="new-password"]');
    const form = page.locator('form').filter(passwordChange ? { has: replacement } : { hasNot: replacement });
    await form.waitFor();
    assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    const current = form.locator('input[autocomplete="current-password"]');
    const submit = form.locator('button[type="submit"]');
    const currentPassword = 'fictional current password';
    const newPassword = 'fictional replacement password';
    async function send() {
      await current.fill(currentPassword);
      for (const field of await form.locator('input[autocomplete="new-password"]').all()) await field.fill(newPassword);
      await submit.click();
    }
    if (passwordChange) {
      await current.fill(currentPassword);
      await form.getByLabel('New password', { exact: true }).fill(newPassword);
      await form.getByLabel('Confirm new password', { exact: true }).fill('fictional mismatched password');
      await submit.click();
      await form.getByRole('alert').getByText('New passwords do not match.', { exact: true }).waitFor();
    }
    assert.deepEqual(requests, []);
    await send();
    await form.getByRole('alert').getByText(fr ? 'Vérifiez votre mot de passe actuel.' :
      'Check your current password.', { exact: true }).waitFor();
    assert.equal(page.url(), base + '/account');
    await send();
    await page.waitForURL(base + '/login');
    await page.getByRole('heading', { name: fr ? 'Bon retour' : 'Welcome back', exact: true }).waitFor();
    const body = passwordChange ? { currentPassword, newPassword } : { currentPassword };
    assert.deepEqual(requests, [body, body]);
    assert.equal((await context.request.get(base + '/api/auth/me')).status(), 401);
  } finally {
    await context.close();
    await new Promise(resolve => server.close(resolve));
  }
}

(async () => {
  for (const engine of [chromium, webkit]) {
    const browser = await engine.launch(engine === chromium && process.env.HERITAGE_CHROMIUM === 'chrome'
      ? { channel: 'chrome' } : {});
    try {
      for (const guest of [false, true]) await check(browser, guest);
      await accountSecurity(browser, engine === chromium);
      console.log(engine.name(), 'linked account, administration, keyboard access, sign out and account security passed');
    } finally {
      await browser.close();
    }
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
