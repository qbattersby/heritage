// Run with node tests/browser/check-map-links.cjs [compiled-client-directory].
// All records are fictional. Catch the first request of a new tab at context
// level, before creating any page. No Google request is ever continued.
const assert = require('node:assert/strict');
const { once } = require('node:events');
const { chromium, webkit } = require('playwright');
const { createPreview, previewDist } = require('../preview/server.cjs');

const dist = previewDist(process.argv[2]);
const montreal = 'Montréal, Québec, Canada';
const address = '27, rue des Épreuves, app. 4B\n' + montreal;
const button = (host, name) => host.getByRole('button', { name, exact: true });

async function check(browser, fr, guest) {
  const server = createPreview({ dist, guest });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const base = 'http://127.0.0.1:' + server.address().port;
  const context = await browser.newContext({
    locale: fr ? 'fr-CA' : 'en-CA', hasTouch: fr, serviceWorkers: 'block',
    viewport: { width: fr ? 375 : 1368, height: 820 }, reducedMotion: 'reduce',
    colorScheme: fr ? 'dark' : 'light',
  });
  context.setDefaultTimeout(6500);
  const outside = [], errors = [];
  context.on('weberror', e => errors.push(e.error().message));
  await context.route('**/*', route => {
    const request = route.request(), url = new URL(request.url());
    if (url.origin === base) return route.continue();
    outside.push(request);
    if (url.origin !== 'https://www.google.com' || !request.isNavigationRequest()) return route.abort();
    return route.fulfill({ contentType: 'text/html', body: '<!doctype html><title>Intercepted locally</title>' });
  });
  try {
    const page = await context.newPage();
    const profile = page.locator('.profile-page');
    const dialog = page.locator('dialog.map-review[open]');
    const here = base + '/trees/sample';
    let approved = 0;
    async function review(trigger, text, action) {
      await trigger.waitFor();
      assert.equal(await trigger.getAttribute('title'), null, 'native tooltip obscures the place');
      assert.match(await trigger.getAttribute('aria-description'), /Google Maps/);
      if (!fr) await trigger.hover();
      assert(await trigger.evaluate(el => {
        const style = getComputedStyle(el), rect = el.getBoundingClientRect();
        const label = el.querySelector('span'), pin = el.querySelector('svg[aria-hidden="true"]');
        const parent = el.parentElement.getBoundingClientRect();
        const icon = pin.getBoundingClientRect(), line = label.getBoundingClientRect();
        const firstLine = line.top + parseFloat(getComputedStyle(label).lineHeight) / 2;
        return parseFloat(style.paddingInlineStart) >= 8 && style.paddingInlineStart === style.paddingInlineEnd &&
          rect.height >= 44 && rect.width >= 44 && rect.left >= 0 && rect.right <= innerWidth + 1 &&
          el.scrollWidth <= el.clientWidth + 1 && Math.abs(icon.left - parent.left) <= 1 &&
          icon.width >= 14 && icon.right < line.left && Math.abs(icon.top + icon.height / 2 - firstLine) <= 3 &&
          style.textDecorationLine === 'none' &&
          (!matchMedia('(hover: hover)').matches || (style.backgroundColor === 'rgba(0, 0, 0, 0)' &&
            getComputedStyle(label).textDecorationLine === 'underline'));
      }), 'Locations need a visible pin, balanced hover and an aligned, unclipped label');
      if (text.includes('\n')) assert(await trigger.locator('span').evaluate(el =>
        el.offsetHeight > parseFloat(getComputedStyle(el).lineHeight)), 'multiline address collapsed');
      if (fr && action !== 'escape') await trigger.tap();
      else await trigger.press('Enter');
      await dialog.waitFor();
      assert.equal(await dialog.locator('bdi').textContent(), text);
      const cancel = button(dialog, fr ? 'Annuler' : 'Cancel');
      assert(await cancel.evaluate(el => el === document.activeElement), 'initial focus must not send a search');
      assert.equal(await page.locator('[href*="google.com/maps"]').count(), 0, 'no link for prefetchers');
      assert(await dialog.evaluate(el => el.matches(':modal') && el.contains(document.activeElement) &&
        el.scrollWidth <= el.clientWidth + 1 && el.getBoundingClientRect().right <= innerWidth));
      assert.equal(outside.length, approved, 'review must stay local');
      if (action === 'open') {
        const open = dialog.locator('[data-map-open]');
        const [tab] = await Promise.all([context.waitForEvent('page'), fr ? open.tap() : open.click()]);
        await tab.waitForLoadState('domcontentloaded');
        assert.equal(await tab.title(), 'Intercepted locally');
        assert(await tab.evaluate(() => window.opener === null && document.referrer === ''));
        assert.equal(outside.length, ++approved, 'one request per confirmation');
        const request = outside.at(-1);
        assert.equal(request.method(), 'GET');
        // WebKit may expose an empty referrer header where Chromium omits it.
        assert.equal(await request.headerValue('referer') ?? '', '');
        const url = new URL(request.url());
        assert.equal(url.origin + url.pathname, 'https://www.google.com/maps/search/');
        assert.deepEqual(Array.from(url.searchParams), [['api', '1'], ['query', text]]);
        assert.equal(url.hash, '');
        assert.equal(tab.url(), request.url());
        await tab.close();
      } else if (action === 'escape') {
        await page.keyboard.press('Escape');
      } else {
        await cancel.click();
      }
      await dialog.waitFor({ state: 'hidden' });
      assert(await trigger.evaluate(el => el === document.activeElement), 'return focus to the location');
      assert.equal(page.url(), here);
      assert.equal(outside.length, approved, 'unexpected off-site request');
    }

    await page.goto(here);
    await button(page, fr ? 'Rechercher' : 'Find person').click();
    const search = page.getByRole('searchbox');
    await search.fill('August 1930');
    await search.press('Enter');
    await page.locator('.person-heading strong').filter({ hasText: 'August' }).waitFor();
    await button(page.locator('.family-current'), fr ? 'Profil' : 'Profile').click();
    const timeline = profile.locator('.record-event');
    await timeline.first().waitFor();
    assert.match(await timeline.first().innerText(), /Montréal/);
    if (guest) {
      assert.equal(await profile.locator('.map-lookup, [data-action="places"], [data-map-open]').count(), 0);
    } else {
      if (await profile.locator('.profile-vitals').count()) {
        await review(profile.locator('.profile-vitals .map-lookup').first(), montreal, 'escape');
      }
      await review(timeline.filter({ hasText: '1956' }).locator('.map-lookup'), montreal, 'cancel');
      await review(timeline.filter({ hasText: '1959' }).locator('.map-lookup'), 'Toronto, Ontario, Canada', 'open');
      const contact = profile.locator('.record-details').filter({ hasText: 'Contact' });
      const disclosures = profile.locator('.record-details summary');
      const positions = () => disclosures.evaluateAll(items => items.map(item => {
        const box = item.getBoundingClientRect(), nav = item.closest('nav').getBoundingClientRect();
        return [Math.round(box.x - nav.x), Math.round(box.y - nav.y), Math.round(box.width)];
      }));
      const closed = await positions();
      if (!fr) {
        const distances = await profile.evaluate(el => {
          const gap = (node, bar) => Math.min(node.top - bar.top, bar.bottom - node.bottom);
          const top = el.querySelector('.family-row'), actions = el.querySelector('.profile-parts');
          return [gap(top.querySelector('button').getBoundingClientRect(), top.getBoundingClientRect()),
            gap(actions.querySelector('summary').getBoundingClientRect(), actions.getBoundingClientRect())];
        });
        assert(distances.every(n => n >= 8), 'Give each hover target space above and below');
      }
      const contentTop = () => profile.locator('.profile-columns').evaluate(el => el.offsetTop);
      const start = await contentTop();
      await contact.locator('summary').click();
      assert.deepEqual(await positions(), closed, 'Opening Contact shifted the profile controls');
      await disclosures.first().press('Enter');
      assert.equal(await profile.locator('.record-details[open]').count(), 1);
      if (!fr) assert.equal(await contentTop(), start, 'Desktop details must not move the timeline');
      assert.deepEqual(await positions(), closed, 'Identity and Contact must keep the same positions');
      await page.keyboard.press('Escape');
      await profile.locator('.record-details[open]').waitFor({ state: 'detached' });
      assert(await disclosures.first().evaluate(el => document.activeElement === el));
      await contact.locator('summary').click();
      await review(contact.locator('.map-lookup'), address, 'open');
      await profile.locator('[data-action="places"]').click();
      const atlas = page.locator('.atlas');
      await atlas.locator('.atlas-map').waitFor();
      if (fr) await button(atlas, 'Liste').tap();
      await atlas.locator('.atlas-list button').filter({ hasText: 'Montréal' }).click();
      await atlas.locator('.atlas-timeline').waitFor();
      await review(atlas.locator('h2 .map-lookup'), montreal, 'escape');
      await atlas.locator('.atlas-back').click();
      await atlas.locator('.atlas-list').waitFor();
      if (fr) await atlas.locator('.atlas-mode-select').selectOption('regions');
      else await button(atlas, 'Regions').click();
      await atlas.locator('.atlas-list button').filter({ hasText: 'Ontario' }).click();
      // The region heading is an inference. Only the individual event
      // carries the wording recorded for this particular person.
      const occupation = atlas.locator('.atlas-timeline li').filter({ hasText: '1959' });
      await review(occupation.locator('.map-lookup'), 'Toronto, Ontario, Canada', 'cancel');
      assert.equal(await atlas.locator('h2 .map-lookup').count(), 0);
    }
    assert.equal(context.pages().length, 1);
    assert.equal(outside.length, guest ? 0 : 2);
    assert.deepEqual(errors, []);
  } finally {
    await context.close();
    await new Promise(resolve => server.close(resolve));
  }
}

(async () => {
  for (const engine of [chromium, webkit]) {
    const chrome = engine === chromium && process.env.HERITAGE_CHROMIUM === 'chrome';
    const browser = await engine.launch(chrome ? { channel: 'chrome' } : {});
    try {
      for (const guest of [false, true]) await check(browser, engine === webkit, guest);
      console.log(engine.name(), 'owner map review, cancellation, intercepted tabs and guest restrictions passed');
    } finally {
      await browser.close();
    }
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
