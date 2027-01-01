// Heritage. Exercise account bookmarks, recent profiles and exact family dates.
const assert = require('node:assert/strict');
const { once } = require('node:events');
const { chromium, webkit } = require('playwright');
const { createPreview, previewDist } = require('../preview/server.cjs');
const dist = previewDist(process.argv[2]);
const button = (host, name) => host.getByRole('button', { name, exact: true });
async function check(engine, width, fr, guest = false) {
  const server = createPreview({ dist, guest });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const origin = 'http://127.0.0.1:' + server.address().port;
  const browser = await engine.launch();
  try {
    const page = await browser.newPage({ viewport: { width, height: 850 }, locale: fr ? 'fr-CA' : 'en-CA',
      reducedMotion: 'reduce', serviceWorkers: 'block', hasTouch: width < 600 });
    page.setDefaultTimeout(5000);
    if (fr) await page.addInitScript(() => localStorage.setItem('heritage-theme', 'dark'));
    const errors = [], calls = [];
    page.on('pageerror', error => errors.push(error.message));
    page.on('request', req => {
      if (/bookmarks|recent|Library-/.test(req.url())) calls.push(req.url());
      if (new URL(req.url()).origin !== origin) errors.push(req.url());
    });
    const menu = button(page, fr ? 'Menu de l’arbre' : 'Tree menu');
    const launch = button(page, fr ? 'Signets et dates' : 'Bookmarks & dates');
    const dialog = page.locator('dialog.record-library');
    const rows = dialog.locator('.library-link');
    const shoot = async name => {
      assert(await dialog.evaluate(el => [el, ...el.querySelectorAll('.desk-content, button')].every(n =>
        n.scrollWidth <= n.clientWidth + 1) && el.matches(':modal')));
      await dialog.evaluate(async el => {
        await document.fonts.ready;
        await Promise.all([...el.querySelectorAll('img')].filter(img => img.getBoundingClientRect().top < innerHeight)
          .map(img => img.decode().catch(() => {})));
      });
      if (process.env.LIBRARY_SHOTS) await page.screenshot({ path: process.env.LIBRARY_SHOTS + '/' + width + '-' + name + '.png' });
    };
    await page.goto(origin + '/trees/sample');
    await menu.click();
    assert.deepEqual(calls, []);
    if (guest) { assert.equal(await launch.count(), 0); return; }
    if (width === 1440) await page.route('**/bookmarks', route => route.fulfill({ status: 503 }), { times: 1 });
    await launch.press('Enter');
    if (width === 1440) await button(dialog, 'Try again').click();
    await dialog.locator('.desk-empty').waitFor();
    assert(await dialog.evaluate(el => el.contains(document.activeElement)));
    const add = button(dialog, fr ? 'Ajouter' : 'Add bookmark');
    const select = dialog.getByRole('combobox');
    await add.click();
    await rows.first().waitFor();
    await select.selectOption({index: 1});
    await add.click();
    await rows.nth(1).waitFor();
    await select.selectOption({index: await select.locator("option").count() - 1});
    await add.click();
    await rows.nth(2).waitFor();
    await shoot('saved');
    await page.reload();
    await menu.click(); await launch.click();
    await rows.nth(2).waitFor();
    await rows.nth(1).click();
    await page.locator('.record-event[aria-current=true]').waitFor();
    const back = button(page, fr ? 'Retour aux signets et dates' : 'Back to bookmarks and dates');
    await back.click();
    await rows.nth(1).waitFor();
    assert(await rows.nth(1).evaluate(el => el === document.activeElement));
    await dialog.locator('.library-row').first().locator('button').last().click();
    await rows.nth(2).waitFor({ state: 'detached' });
    await button(dialog, fr ? 'Modifications' : 'Recent changes').click();
    await rows.nth(4).waitFor();
    const namesakes = rows.filter({ hasText: 'August Reed' });
    assert.equal(await namesakes.filter({ hasText: '1930' }).count(), 1);
    assert.equal(await namesakes.filter({ hasText: '1960' }).count(), 1);
    await require('./section-tabs.cjs')(dialog.locator('.desk-nav'));
    assert(await rows.first().locator('time').evaluate(el =>
      el.getBoundingClientRect().height < 2 * parseFloat(getComputedStyle(el).lineHeight)), 'Edit timestamp wrapped');
    await shoot('recent');
    await button(dialog, fr ? 'Calendrier' : 'Calendar').click();
    await rows.filter({ hasText: 'August Reed' }).waitFor();
    await shoot('calendar');
    await select.selectOption('8');
    await rows.filter({ hasText: '2007' }).click();
    await page.locator('.record-event[aria-current=true]').filter({ hasText: '2007' }).waitFor();
    await back.click();
    assert.equal(await select.inputValue(), '8');
    await select.selectOption('3');
    await rows.filter({ hasText: 'August Reed' }).click();
    await page.locator('.record-event[aria-current=true]').waitFor();
    await page.goBack();
    assert.equal(await select.inputValue(), '3');
    await page.keyboard.press('Escape');
    await dialog.waitFor({ state: 'detached' });
    assert.deepEqual(errors, []);
    console.log(width, 'bookmarks, recent edits, family calendar and return actions passed');
  } finally { await browser.close(); server.close(); }
}
(async () => {
  await check(chromium, 1440, false);
  await check(webkit, 390, true);
  await check(chromium, 320, false);
  await check(chromium, 1280, false, true);
})().catch(e => { console.error(e); process.exitCode = 1; });
