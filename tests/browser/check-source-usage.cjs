// Exercise the visible-page batch and both kinds of destination in the fictional preview.
const assert = require('node:assert/strict');
const { once } = require('node:events');
const { chromium, webkit } = require('playwright');
const { createPreview, previewDist } = require('../preview/server.cjs');
const dist = previewDist(process.argv[2]);
const button = (host, name) => host.getByRole('button', { name, exact: true });
async function run(engine, width, fr, guest) {
  const server = createPreview({ dist, guest });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const origin = 'http://127.0.0.1:' + server.address().port;
  const browser = await engine.launch();
  const context = await browser.newContext({ locale: fr ? 'fr-CA' : 'en-CA', hasTouch: width < 600,
    serviceWorkers: 'block', viewport: { width, height: 860 }, reducedMotion: 'reduce' });
  context.setDefaultTimeout(5000);
  const errors = [], calls = [];
  let retry = width === 320;
  context.on('weberror', event => errors.push(event.error().message));
  await context.route('**/*', route => {
    const url = new URL(route.request().url());
    if (url.origin !== origin) { errors.push(url.origin); return route.abort(); }
    if (url.pathname.includes('/sources/')) {
      calls.push(url.pathname);
      if (retry && url.pathname.endsWith('/citations')) {
        retry = false;
        return route.fulfill({ status: 503, json: {} });
      }
    }
    return route.continue();
  });
  const page = await context.newPage();
  const capture = async name => {
    if (process.env.PROFILE_SHOTS) await page.screenshot({ path: process.env.PROFILE_SHOTS + '/' + width + '-sources-' + name + '.png' });
  };
  try {
    if (fr) await page.addInitScript(() => localStorage.setItem('heirloom-theme', 'dark'));
    await page.goto(origin + '/trees/sample');
    await page.locator('.family-close').waitFor();
    assert.deepEqual(calls, []);
    await button(page, fr ? 'Menu de l’arbre' : 'Tree menu').click();
    await button(page.getByRole('dialog'), 'Sources').click();
    const drawer = page.locator('aside.family-drawer');
    const usage = button(drawer, '3 citations · Meadow register');
    await usage.waitFor();
    assert.deepEqual(calls, ['/api/trees/sample/sources/usage']);
    assert.equal(await button(drawer, fr ? 'Ajouter une source' : 'Add a source').count(), Number(!guest));
    assert(await drawer.locator('.source-unused').count() > 0);
    await usage.click();
    if (width === 320) await button(drawer, 'Citations unavailable. Try again').click();
    const links = drawer.locator('.source-record');
    await links.first().waitFor();
    assert.equal(await links.count(), 3);
    assert(await drawer.evaluate(node => [node, ...node.querySelectorAll('.source-entry, .source-record')]
      .every(item => item.scrollWidth <= item.clientWidth + 1)));
    await capture('links');
    await links.filter({ hasText: 'Page 12, line 9' }).click();
    const event = drawer.locator('.record-event[aria-current=true]');
    await event.getByText('Page 12, line 9', { exact: true }).waitFor();
    assert.match(await drawer.locator('.profile-name').innerText(), /August/);
    await page.goBack();
    await usage.click();
    await links.filter({ hasText: 'Page 207, line 14' }).click();
    await event.getByText('Page 207, line 14', { exact: true }).waitFor();
    assert.match(await event.innerText(), /1956/);
    assert.deepEqual(errors, []);
    console.log(width + ': counts, person and union citation links passed');
  } catch (error) {
    await capture('error');
    console.error((await page.locator('body').innerText()).slice(-500), calls, errors);
    throw error;
  } finally {
    await browser.close();
    await new Promise(resolve => server.close(resolve));
  }
}
(async () => {
  await run(chromium, 1368, false, false);
  await run(webkit, 390, true, true);
  await run(webkit, 320, false, true);
})().catch(error => { console.error(error); process.exitCode = 1; });
