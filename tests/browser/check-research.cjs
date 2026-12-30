// Research is local to a tree tab. Only use the fictional sample on loopback.
const assert = require('node:assert/strict');
const { once } = require('node:events');
const { chromium, webkit } = require('playwright');
const { createPreview, previewDist } = require('../preview/server.cjs');
const dist = previewDist(process.argv[2]);
const button = (host, name) => host.getByRole('button', { name, exact: typeof name === 'string' });
const dir = { general: [], regional_and_community: {}, countries: { Canada: [
  { source: 'Meadow books', url: 'https://example.org/scan', notes: 'These volumes include an index.', language: ['English'], references: [] },
] } };
const send = (host, value) => host.locator('input[type=file]').setInputFiles({
  name: 'sample.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(value))
});
async function check(browser, width, fr, guest) {
  const server = createPreview({ dist, guest });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const base = 'http://127.0.0.1:' + server.address().port;
  const context = await browser.newContext({ locale: fr ? 'fr-CA' : 'en-CA', hasTouch: width < 600,
    serviceWorkers: 'block', viewport: { width, height: 860 }, reducedMotion: 'reduce' });
  context.setDefaultTimeout(5000);
  const problems = [], requests = [];
  context.on('weberror', e => problems.push(e.error().message));
  await context.route('**/*', route => {
    const request = route.request(), url = new URL(request.url());
    requests.push(url.href + (request.postData() || ""));
    if (url.origin !== base || (url.pathname === '/graphql' && request.method() === 'POST' &&
        !/^\s*query\b/.test(request.postDataJSON().query))) {
      problems.push(url.origin + url.pathname);
      return route.abort();
    }
    return route.continue();
  });
  const page = await context.newPage();
  if (fr) await page.addInitScript(() => localStorage.setItem('heirloom-theme', 'dark'));
  const capture = async tag => {
    if (process.env.DESK_SHOTS) await page.screenshot({ path: process.env.DESK_SHOTS + '/' + width + '-' + tag + '.png' });
  };
  try {
    await page.goto(base + '/trees/sample');
    await page.locator('.family-close').waitFor();
    const storage = () => page.evaluate(() => JSON.stringify([localStorage,sessionStorage]));
    const baseline = await storage();
    await button(page, fr ? 'Rechercher' : 'Find person').click();
    const search = page.getByRole('searchbox');
    await search.fill('August 1930');
    await search.press('Enter');
    await page.locator('.person-heading strong').filter({ hasText: 'August' }).waitFor();
    await button(page.locator('.family-current'), fr ? 'Profil' : 'Profile').click();
    const profile = page.locator('.profile-page');
    await profile.locator('.profile-name').waitFor();
    const launch = button(profile, fr ? 'Recherche' : 'Research');
    if (guest) { assert.equal(await launch.count(), 0); return; }
    await capture('person');
    await launch.press('Enter');
    const desk = page.locator('dialog.research-desk');
    await desk.locator('article').first().waitFor();
    const fits = () => desk.evaluate(el => [el,...el.querySelectorAll('.desk-content, article')].every(n =>
      n.scrollWidth <= n.clientWidth + 1) && el.matches(':modal') && el.contains(document.activeElement));
    assert(await fits());
    await capture('desk');
    assert.equal(await page.locator('html.dark').count(), Number(fr));
    assert(await desk.locator('select').evaluateAll(els => els.every(el => el.getBoundingClientRect().height >= 44)));
    assert(await desk.locator('article a').first().evaluate(el => getComputedStyle(el).color !== getComputedStyle(el).backgroundColor));
    const status = desk.locator('article select').first();
    await status.selectOption('found');
    await desk.locator('textarea').first().fill('Folio 8');
    await button(desk, /^(Private log|Journal privé)/).click();
    await capture('log');
    assert.equal(await desk.locator('textarea').inputValue(), 'Folio 8');
    await page.keyboard.press('Escape');
    await desk.waitFor({ state: 'hidden' });
    assert(await launch.evaluate(n => n === document.activeElement));
    await launch.click();
    const files = button(desk, fr ? 'Fichiers' : 'Files');
    await files.click();
    await send(desk, { format: 'heritage-research-book/v1', tree: 'other', entries: [], leads: [] });
    await desk.locator('.desk-notice').waitFor();
    assert.match(await desk.locator('.desk-notice').innerText(), /incompatible|Couldn/);
    await send(desk, dir); await desk.locator('.desk-nav button[aria-pressed=true]').filter({ hasText: /Directory|Répertoire/ }).waitFor();
    const filter = desk.locator('input[type=search]');
    await filter.fill('meadow');
    await desk.getByText('Meadow books', {exact:true}).waitFor();
    assert.equal(await desk.locator('article a').first().getAttribute('rel'), 'noopener noreferrer');
    await files.click();
    await send(desk, { format: 'heritage-research-book/v1', directory: dir, entries: [],
      leads: [{ title: 'School register', url: 'https://example.org/book', detail: 'Read page 7.', credit: 'Town archive',
        question: 'What school did August attend?', surnames: ['Reed'] }] });
    await desk.getByText('School register', {exact:true}).waitFor();
    await require('./section-tabs.cjs')(desk.locator('.desk-nav'));
    await capture('findings');
    assert(await fits());
    await files.click();
    const download = page.waitForEvent('download');
    await button(desk, fr ? 'Télécharger' : 'Download research').click();
    const book = JSON.parse(require('node:fs').readFileSync(await (await download).path(), 'utf8'));
    assert.equal(book.entries[0].note, 'Folio 8');
    assert.equal(book.leads.length, 1);
    assert.equal(book.entries[0].context.includes('2006'), true);
    assert(book.entries[0].event);
    await send(desk, { ...dir, padding: 'x'.repeat(8 * 1024 * 1024 - 240) });
    await desk.locator('.desk-notice').filter({ hasText: /incompatible|Couldn/ }).waitFor();
    page.once('dialog', prompt => prompt.accept());
    await send(desk, book);
    await button(desk, /^(Private log|Journal privé)/).click();
    assert.equal(await desk.locator('textarea').inputValue(), 'Folio 8');
    await desk.locator('textarea').fill('Folio 8\u202e');
    await desk.locator('.desk-notice').filter({ hasText: /refusée|not saved/ }).waitFor();
    assert.equal(await desk.locator('textarea').inputValue(), 'Folio 8');
    await page.goBack();
    await desk.waitFor({ state: 'hidden' });
    assert.equal(await storage(), baseline);
    assert.equal(page.url(), base + '/trees/sample');
    assert.doesNotMatch(await page.evaluate(() => JSON.stringify(history.state)), /August|Reed|Folio/);
    await page.reload();
    await page.locator('.family-close').waitFor();
    await button(page, fr ? 'Rechercher' : 'Find person').click();
    await search.fill('August 1930');
    await search.press('Enter');
    await page.locator('.person-heading strong').filter({ hasText: 'August' }).waitFor();
    await button(page.locator('.family-current'), fr ? 'Profil' : 'Profile').click();
    await launch.click();
    await files.click();
    const privateEntry = { ...book.entries[0], person: 'a', event: 'birth-a', context: 'Kingston · 1982',
      title: 'Kingston register', note: 'Cahier privé · Folio 93' };
    await send(desk, { ...book, entries: [...book.entries, privateEntry] });
    await desk.getByText('School register', {exact:true}).waitFor();
    await button(desk, /^(Private log|Journal privé)/).click();
    assert.equal(await desk.locator('textarea').inputValue(), 'Folio 8');
    const beforeLog = requests.length;
    await filter.fill('Arlo prive');
    assert.equal(await desk.locator('article').count(), 0);
    await desk.getByRole('combobox', {name: fr ? 'Portée du journal privé' : 'Private log scope'}).selectOption('tree');
    await desk.getByText('Kingston register', { exact: true }).waitFor();
    assert.equal(await desk.locator('textarea').inputValue(), privateEntry.note);
    await capture('private-search');
    await desk.locator('textarea').fill('Cahier');
    await desk.locator('textarea').pressSequentially(' 2026');
    await desk.locator('textarea').blur();
    assert.equal(await desk.locator('article').count(), 0);
    await filter.fill('cahier');
    assert.equal(await desk.locator('textarea').inputValue(), 'Cahier 2026');
    assert.equal(requests.length, beforeLog, 'Searching private notes generated a request');
    assert(!JSON.stringify(await page.evaluate(() => [localStorage, sessionStorage, history.state])).includes('Cahier'));
    await page.keyboard.press('Escape');
    if (width === 320) {
      for (const summary of await profile.locator('.record-more summary').all()) {
        await summary.click();
        assert(await profile.evaluate(el => el.scrollWidth <= el.clientWidth + 1));
        await summary.click();
      }
    }
    assert.deepEqual(problems, []);
    console.log(browser.browserType().name(), width, 'research, import, log, export, Back, privacy passed');
  } catch (error) {
    await capture('error');
    console.error((await page.locator('body').innerText()).slice(-650), problems);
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
    } finally { await browser.close(); }
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
