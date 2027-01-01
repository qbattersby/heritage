// Use only the disposable loopback preview. Corrections must remain on demand.
const assert = require('node:assert/strict');
const { once } = require('node:events');
const { chromium, webkit } = require('playwright');
const { createPreview, previewDist } = require('../preview/server.cjs');
const dist = previewDist(process.argv[2]);
const button = (host, name) => host.getByRole('button', { name, exact: true });
async function check(browser, width, fr, guest) {
  const server = createPreview({ dist, guest });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const base = 'http://127.0.0.1:' + server.address().port;
  const context = await browser.newContext({ locale: fr ? 'fr-CA' : 'en-CA', hasTouch: width < 600,
    serviceWorkers: 'block', viewport: { width, height: 860 }, reducedMotion: 'reduce' });
  context.setDefaultTimeout(5000);
  const errors = [], fetched = [];
  context.on('weberror', event => errors.push(event.error().message));
  await context.route('**/*', route => {
    const url = new URL(route.request().url());
    if (url.origin !== base) { errors.push(url.origin); return route.abort(); }
    if (/RevisionHistory|\/revisions/.test(url.pathname)) fetched.push(url.pathname);
    return route.continue();
  });
  const page = await context.newPage();
  const capture = async tag => {
    if (process.env.REVISION_SHOTS) await page.screenshot({ path: process.env.REVISION_SHOTS + '/' + width + '-' + tag + '.png' });
  };
  const update = async (operationName, id, input) => {
    const response = await context.request.post(base + '/graphql', { data: {
      query: 'mutation ' + operationName, operationName, variables: { id, input },
    } });
    assert(response.ok());
  };
  try {
    if (fr) await page.addInitScript(() => localStorage.setItem('heritage-theme', 'dark'));
    if (!guest) {
      await update('UpdateEvent', 'birth-a', { place: 'Ottawa, Ontario, Canada' });
      await update('UpdatePerson', 'a', { firstName: 'Alex' });
    }
    await page.goto(base + '/trees/sample');
    await page.locator('.family-close').waitFor();
    await button(page, fr ? 'Rechercher' : 'Find person').click();
    const search = page.getByRole('searchbox');
    await search.fill(guest ? 'Arlo' : 'Alex');
    await search.press('Enter');
    await page.locator('.person-heading strong').filter({ hasText: guest ? 'Arlo' : 'Alex' }).waitFor();
    await button(page.locator('.family-current'), fr ? 'Profil' : 'Profile').click();
    const profile = page.locator('.profile-page');
    await profile.locator('.profile-name').waitFor();
    const launch = button(profile, fr ? 'Historique des modifications' : 'Revision history');
    assert.deepEqual(fetched, []);
    if (guest) {
      assert.equal(await launch.count(), 0);
      const url = base + '/api/trees/sample/people/a/revisions';
      assert.equal((await context.request.get(url)).status(), 403);
      assert.equal((await context.request.post(url + '/1/undo')).status(), 403);
      return;
    }
    await capture('profile');
    await launch.press('Enter');
    const desk = page.locator('dialog.revision-history');
    const first = desk.locator('article').first();
    await first.waitFor();
    const fits = () => desk.evaluate(el => [el, ...el.querySelectorAll('.revision-scroll, article')].every(n =>
      n.scrollWidth <= n.clientWidth + 1) && el.matches(':modal') && el.contains(document.activeElement));
    assert(await fits());
    await capture('desk');
    assert.deepEqual(await first.locator('dd').allTextContents(), ['Arlo', 'Alex']);
    assert.match(await desk.locator('article').last().innerText(), /Ottawa/);
    const undo = button(first, fr ? 'Annuler cette modification' : 'Undo correction');
    const confirm = button(first, fr ? 'Rétablir' : 'Restore previous values');
    await undo.click();
    await capture('confirm');
    await button(first, fr ? 'Annuler' : 'Cancel').click();
    assert(!fetched.some(url => url.endsWith('/undo')));
    await undo.click();
    await confirm.click();
    await desk.locator('.revision-status[role=status]').waitFor();
    assert.deepEqual(await first.locator('dd').allTextContents(), ['Alex', 'Arlo']);
    assert.equal(await desk.locator('article').count(), 3);
    assert(await fits());
    await capture('restored');
    await page.keyboard.press('Escape');
    await desk.waitFor({ state: 'hidden' });
    assert(await launch.evaluate(n => n === document.activeElement));
    await profile.locator('.profile-name').filter({ hasText: 'Arlo' }).waitFor();
    await launch.click();
    await undo.click();
    await update('UpdatePerson', 'a', { firstName: 'Robin' });
    await confirm.click();
    await desk.getByRole('alert').waitFor();
    await button(desk, fr ? 'Actualiser' : 'Refresh history').click();
    await first.waitFor();
    assert.deepEqual(await first.locator('dd').allTextContents(), ['Arlo', 'Robin']);
    await page.keyboard.press('Escape');
    await desk.waitFor({ state: 'hidden' });
    await profile.locator('.profile-name').filter({ hasText: 'Robin' }).waitFor();
    if (width > 600) {
      // Exercise the real editor's autosave, followed by a second visit.
      await button(profile, 'Edit').click();
      const form = page.locator('aside .record-editor');
      const input = form.getByLabel('Given names (comma-separated)', { exact: true });
      await input.fill('Eloise');
      await input.press('Tab');
      await form.getByText('Changes saved', { exact: true }).waitFor();
      await button(page.locator('aside.person-editor'), 'Close').click();
      await profile.locator('.profile-name').filter({ hasText: 'Eloise' }).waitFor();
      await button(profile, 'Close').click();
      await button(page.locator('.family-current'), 'Profile').click();
      await launch.click();
      await first.waitFor();
      assert.deepEqual(await first.locator('dd').allTextContents(), ['Robin', 'Eloise']);

      // Native Back can leave a modal even if the close button is disabled.
      // A reopened editor must wait for the undo before reading its fields.
      let release;
      const hold = new Promise(resolve => { release = resolve; });
      await page.route('**/revisions/*/undo', async route => { await hold; await route.continue(); });
      try {
        await undo.click();
        const sent = page.waitForRequest('**/revisions/*/undo');
        await confirm.click();
        assert.deepEqual((await sent).postDataJSON(), { actor: 'owner' });
        assert(await button(desk, 'Close').isDisabled());
        await page.keyboard.press('Escape');
        assert(await desk.isVisible());
        await page.goBack();
        await desk.waitFor({ state: 'hidden' });
        await button(profile, 'Edit').click();
        await page.locator('aside.family-drawer:not(.profile-page)').waitFor();
        assert.equal(await input.count(), 0);
      } finally { release(); }
      await input.waitFor();
      assert.equal(await input.inputValue(), 'Robin');
    }
    assert.deepEqual(errors, []);
  } catch (error) {
    await capture('error');
    console.error((await page.locator('body').innerText()).slice(-500), errors);
    throw error;
  } finally {
    await context.close();
    await new Promise(resolve => server.close(resolve));
  }
}
(async () => {
  for (const engine of [chromium, webkit]) {
    const browser = await engine.launch();
    try {
      const phone = engine === webkit;
      await check(browser, phone ? 390 : 1368, phone, false);
      if (phone) await check(browser, 320, false, false);
      await check(browser, phone ? 390 : 1368, phone, true);
      console.log(engine.name() + ': history, undo, conflict, access and lazy loading passed');
    } finally { await browser.close(); }
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
