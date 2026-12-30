// Real single-select controls on the fictional tree. Pass a compiled preview directory if needed.
const assert = require('node:assert/strict');
const { once } = require('node:events');
const { chromium, webkit } = require('playwright');
const { createPreview, previewDist } = require('../preview/server.cjs');
const button = (host, name) => host.getByRole('button', { name, exact: typeof name === 'string' });

async function checkArrow(select, compact = false) {
  await select.waitFor();
  const field = await select.evaluate(el => {
    const css = getComputedStyle(el);
    const rect = el.getBoundingClientRect();
    return {
      label: el.selectedOptions[0].label, appearance: css.appearance, image: css.backgroundImage,
      x: css.backgroundPositionX, y: css.backgroundPositionY, size: parseFloat(css.backgroundSize),
      padding: parseFloat(css.paddingInlineEnd), repeat: css.backgroundRepeat,
      height: rect.height, fits: rect.left >= 0 && rect.right <= innerWidth + 1
    };
  });
  const detail = JSON.stringify(field);
  assert.equal(field.appearance, 'none', detail);
  assert.match(field.image, /^url\(["']?data:image\/svg\+xml/, detail);
  assert.equal(field.repeat, 'no-repeat', detail);
  assert.equal(field.y, '50%', detail);
  const inset = Number(field.x.match(/^calc\(100% - ([\d.]+)px\)$/)?.[1]);
  assert(compact ? inset >= 5 : inset === 10, detail);
  assert(field.size >= (compact ? 14 : 16), detail);
  // The label must end before the icon begins, even if it needs to truncate.
  assert(field.padding >= Math.max(compact ? 22 : 32, inset + field.size), detail);
  assert(field.fits && field.height >= 44, detail);
}

async function check(engine, base, fr) {
  const browser = await engine.launch();
  try {
    const page = await browser.newPage({
      locale: fr ? 'fr-CA' : 'en-CA', viewport: { width: fr ? 320 : 1368, height: 860 },
      hasTouch: fr, reducedMotion: 'reduce', serviceWorkers: 'block'
    });
    page.setDefaultTimeout(6000);
    await page.route('**/*', route => {
      const request = route.request(), url = new URL(request.url());
      const query = url.pathname === '/graphql' && request.method() === 'POST' &&
        /^\s*query\b/.test(request.postDataJSON().query);
      return url.origin === base && (request.method() === 'GET' || query) ? route.continue() : route.abort();
    });
    if (fr) await page.addInitScript(() => localStorage.setItem('heirloom-theme', 'dark'));
    await page.goto(base + '/trees/sample');
    await page.locator('.family-close').waitFor();
    await button(page, fr ? 'Rechercher' : 'Find person').click();
    await page.locator('.search-advanced').click();
    const filter = page.locator('.finder-filters select');
    await filter.selectOption('date');
    if (fr) assert.equal(await filter.locator(':checked').textContent(), 'Année de naissance manquante');
    await checkArrow(filter);
    if (engine === chromium) {
      await page.locator('.finder-filters input').press('Tab');
      assert(await filter.evaluate(el => el.matches(':focus-visible') && getComputedStyle(el).outlineStyle !== 'none'));
      await page.emulateMedia({ forcedColors: 'active' });
      assert(await filter.evaluate(el => {
        const css = getComputedStyle(el);
        return css.appearance !== 'none' && css.backgroundImage === 'none';
      }));
      await page.emulateMedia({ forcedColors: 'none' });
    }
    await page.keyboard.press('Escape');
    const view = async (value, name) => {
      const picker = page.locator('.family-view-select select');
      if (await picker.isVisible()) await picker.selectOption(value);
      else await button(page.locator('.family-switch'), name).click();
    };
    await view('fan', fr ? 'Éventail' : 'Fan');
    const generations = page.locator('.fan-controls select');
    await generations.selectOption('3');
    await checkArrow(generations, true);
    await view('places', fr ? 'Lieux' : 'Places');
    if (fr) {
      const grouping = page.locator('.atlas-mode-select');
      await grouping.selectOption('regions');
      await checkArrow(grouping, true);
    }
    await page.locator('.atlas-filter').click();
    await checkArrow(page.locator('.atlas-dialog select').first());
    await page.keyboard.press('Escape');
    await view('family', fr ? 'Famille' : 'Family');
    await button(page, fr ? 'Rechercher' : 'Find person').click();
    const search = page.getByRole('searchbox');
    await search.fill('August 1930');
    await search.press('Enter');
    await page.locator('.person-heading strong').filter({ hasText: 'August' }).waitFor();
    await button(page.locator('.family-current'), fr ? 'Profil' : 'Profile').click();
    await button(page.locator('.profile-page'), fr ? 'Recherche' : 'Research').click();
    const desk = page.locator('dialog.research-desk');
    const status = desk.locator('article select').first();
    await status.selectOption('found');
    await checkArrow(status);
    await button(desk, /^(Private log|Journal privé)/).click();
    const all = desk.getByRole('combobox', { name: fr ? 'Tous les états' : 'All statuses', exact: true });
    await checkArrow(all);
    await all.selectOption('found');
    assert.equal(await all.inputValue(), 'found');
    console.log(engine.name(), fr ? '320px French dark' : '1368px English light', 'selects passed');
  } finally { await browser.close(); }
}

(async () => {
  const server = createPreview({ dist: previewDist(process.argv[2]) });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  try {
    const base = 'http://127.0.0.1:' + server.address().port;
    await check(chromium, base, false);
    await check(webkit, base, true);
  } finally { await new Promise(resolve => server.close(resolve)); }
})().catch(error => { console.error(error); process.exitCode = 1; });
