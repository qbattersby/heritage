// Fictional timeline. The only network target is the local practice tree.
const assert = require('node:assert/strict');
const { once } = require('node:events');
const { chromium, webkit } = require('playwright');
const { createPreview, previewDist } = require('../preview/server.cjs');
const { period, overlaps, intervals } = require('../../application/apps/heritage-app/src/components/tree2d/timeline/years.ts');

const { csvText } = require('../../application/apps/heritage-app/src/lib/csv.ts');
assert.equal(csvText([[' ~', '=2+2', '\t@cmd', 'A, "B"\nC', 'Émilie', 0]]),
  '\uFEFF" ~","\'=2+2","\'\t@cmd","A, ""B""\nC","Émilie","0"\r\n');
const dist = previewDist(process.argv[2]);
const button = (host, name) => host.getByRole('button', { name, exact: typeof name === 'string' });
const dates = ['14 MAR 1930', '1930-03-15', 'NOV 1930', 'ABT 1931', 'BEF 1940', 'AFT 1941'].map(period);
assert.deepEqual(dates.map(d => d.order), [19300314, 19300315, 19301100, 19310000, 19400000, 19410000]);
for (const raw of ['January 12, 1905', '12 janvier 1905', '12 Jan. 1905']) assert.equal(period(raw).order, 19050112);
for (const raw of [null, '', 'unknown', 'BET NOV 1902 AND JAN 1902', '31 FEB 1905', 'seen in the 1901 census', 'BET 1880 AND 1790', '@#DHEBREW@ 5765']) {
  assert.equal(period(raw), undefined);
}
assert.equal(overlaps(undefined, '', ''), true);
assert.equal(overlaps(undefined, '', '1900'), false);
for (const value of ['BET 1880 AND 1902', 'FROM 3 MAY 1880 TO 1902']) {
  const span = period(value);
  assert.equal(overlaps(span, '1885', '1895'), true);
  assert.equal(overlaps(span, '1902', ''), true);
  assert.equal(overlaps(span, '1903', ''), false);
  assert.equal(overlaps(span, '', '1879'), false);
  const bins = intervals([{ period: span }, { period: undefined }], '1885', '1895', 3);
  assert.deepEqual(bins.map(b => b.count), [1, 1, 1]);
  assert.equal(bins[0].from, '1885');
  assert.equal(bins.at(-1).to, '1895');
}
const huge = Array.from({length: 40000}, (_, i) => ({ period: dates[i % dates.length] }));
assert.equal(intervals(huge, '', '', 8).reduce((total, bin) => total + bin.count, 0), huge.length);

async function check(browser, width, fr = false, mode = 'owner') {
  const server = createPreview({ dist, guest: mode === 'guest' });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const origin = 'http://127.0.0.1:' + server.address().port;
  const page = await browser.newPage({ locale: fr ? 'fr-CA' : 'en-CA', viewport: { width, height: 844 },
    reducedMotion: 'reduce', serviceWorkers: 'block', hasTouch: width < 600 });
  const errors = [], calls = [], assets = [];
  page.on('pageerror', error => errors.push(error.message));
  page.setDefaultTimeout(5500);
  if (fr) await page.addInitScript(() => localStorage.setItem('heritage-theme', 'dark'));
  await page.route('**/*', async route => {
    const req = route.request();
    const url = new URL(req.url());
    if (url.origin !== origin) { errors.push(url.origin); return route.abort(); }
    if (url.pathname.startsWith('/assets/')) {
      assets.push(url.pathname);
      if (mode === 'bundle' && /\/Timeline-.*\.js$/.test(url.pathname)) return route.abort();
    }
    if (url.pathname === '/graphql') {
      const { operationName, query } = req.postDataJSON();
      if (!/^\s*query\b/.test(query)) { errors.push('unexpected mutation'); return route.abort(); }
      calls.push(operationName);
      if (operationName === 'TreeResearch' && mode === 'retry' && calls.filter(c => c === operationName).length === 1) {
        return route.fulfill({ status: 503, body: 'Offline' });
      }
      if (operationName === 'TreeResearch' && mode === 'dates') {
        const response = await route.fetch();
        const json = await response.json();
        const person = json.data.tree.persons.find(p => p.id === 'a');
        person.events.push({ id: 'no-year', type: 'OTHER', dateValue: 'during the war', place: null, citations: [] },
          { id: 'unplaced', type: 'OCCUPATION', dateValue: 'BET 1999 AND 2004', place: null, citations: [] });
        return route.fulfill({ response, json });
      }
    }
    return route.continue();
  });
  const capture = async name => {
    if (process.env.TIMELINE_SHOTS) await page.screenshot({ path: process.env.TIMELINE_SHOTS + '/' + width + '-' + name + '.png' });
  };
  const timeline = page.locator('dialog.family-timeline');
  async function download() {
    const result = page.waitForEvent('download');
    await button(timeline, fr ? 'Télécharger tous les résultats en CSV' : 'Download all results as CSV').click();
    const file = await result;
    const text = require('node:fs').readFileSync(await file.path(), 'utf8');
    await file.delete();
    return text;
  }
  const search = timeline.getByRole('searchbox');
  const list = timeline.locator('li button');
  const branch = timeline.getByRole('combobox', {name: fr ? 'Branche' : 'Branch', exact: true });
  const from = timeline.getByRole('textbox', {name: fr ? 'Année de début' : 'From year'});
  const to = timeline.getByRole('textbox', {name: fr ? 'Année de fin' : 'To year'});
  const storage = () => page.evaluate(() => JSON.stringify([localStorage, sessionStorage]));
  try {
    await page.goto(origin + '/trees/sample');
    await page.locator('.family-close').waitFor();
    const baseline = await storage();
    const menu = button(page, fr ? 'Menu de l’arbre' : 'Tree menu');
    await menu.click();
    const launch = button(page, fr ? 'Chronologie' : 'Timeline');
    assert.equal(assets.some(name => name.includes('/Timeline-')), false);
    assert.deepEqual(calls, ['TreeCanvas']);
    if (mode === 'guest') {
      assert.equal(await launch.count(), 0);
      return;
    }
    await launch.press('Enter');
    if (mode === 'bundle') {
      await page.getByRole('alert').filter({ hasText: 'Timeline unavailable' }).waitFor();
      await page.keyboard.press('Escape');
      await menu.click();
      await launch.waitFor();
      assert.deepEqual(calls, ['TreeCanvas']);
      return;
    }
    if (mode === 'retry') await button(timeline, 'Retry').click();
    await list.first().waitFor();
    await capture(mode);
    assert.equal(assets.some(name => /gazetteer|basemap|places\.worker/i.test(name)), false);
    assert.equal(await page.locator('html.dark').count(), Number(fr));
    assert(await timeline.evaluate(dialog => dialog.matches(':modal') && dialog.contains(document.activeElement) &&
      [dialog, ...dialog.querySelectorAll('.timeline-content, .timeline-filters, li, figure button')].every(e =>
        e.scrollWidth <= e.clientWidth + 1)));
    assert(await timeline.locator('figure button').evaluateAll(els => els.every(el => el.clientWidth >= 44 &&
      el.lastElementChild.clientHeight < 30)));
    if (mode === 'dates') {
      assert.match(await timeline.locator('figcaption').innerText(), /zoom in\. An event can span multiple periods/);
      await button(timeline, 'Unsorted dates (1)').click();
      assert.equal(await list.count(), 1);
      assert.match(await list.first().innerText(), /during the war/);
      await from.fill('2000');
      await to.fill('2000');
      assert.equal(await list.count(), 1);
      assert.match(await list.first().innerText(), /BET 1999 AND 2004/);
      return;
    }
    if (mode === 'retry') {
      assert.equal(calls.filter(c => c === 'TreeResearch').length, 2);
      return;
    }
    assert.equal(await list.count(), 30);
    const exported = await download();
    assert.equal(exported.trim().split('\r\n').length, 57);
    assert.match(exported, /Billie Reed/);
    assert.match(exported, /ABT 1899/);
    assert.match(await list.first().innerText(), /Julien Porter/);
    assert.match(await list.nth(1).innerText(), /ABT 1899/);
    await button(timeline, fr ? 'Suivante' : 'Next').click();
    await list.filter({ hasText: 'Billie Reed' }).waitFor();
    await button(timeline, fr ? 'Précédente' : 'Previous').click();
    const bin = timeline.locator('figure button').first();
    const [a, b] = (await bin.getAttribute('aria-label')).split(' · ')[0].split('–');
    await bin.click();
    assert.equal(await from.inputValue(), a);
    assert.equal(await to.inputValue(), b);
    await button(timeline, fr ? 'Toutes les années' : 'All years').click();
    await from.fill('2010');
    await to.fill('1900');
    await timeline.getByRole('alert').waitFor();
    await button(timeline, fr ? 'Réinitialiser' : 'Reset').click();
    await branch.selectOption('descendants');
    assert.equal(await list.count(), 3);
    assert.match(await list.last().innerText(), /Billie Reed/);
    await branch.selectOption('person');
    assert.equal(await list.count(), 4);
    assert.match(await list.last().innerText(), /Arlo Reed & Noa Brooks/);
    await branch.selectOption('ancestors');
    await search.fill('montreal');
    await timeline.getByRole('combobox', { name: 'Citations', exact: true }).selectOption('cited');
    await capture('filtered');
    const matches = await download();
    assert.match(matches, /August Reed & Émilie Porter/);
    assert.doesNotMatch(matches, /Billie Reed/);
    const marriage = list.filter({ hasText: 'August Reed & Émilie Porter' });
    assert.equal(await marriage.count(), 1);
    assert.deepEqual(calls, ['TreeCanvas', 'TreeResearch']);
    await marriage.click();
    await page.locator('.record-event[aria-current=true]').filter({hasText: 'Page 207'}).waitFor();
    await capture('union');
    await button(page, fr ? 'Retour à la chronologie' : 'Back to timeline').click();
    await marriage.waitFor();
    assert.equal(await search.inputValue(), 'montreal');
    assert(await marriage.evaluate(e => e === document.activeElement));
    const birth = list.filter({hasText:'1930'}).filter({hasText:'August Reed'});
    await birth.click();
    await page.locator('.record-event[aria-current=true]').filter({hasText:'Page 12'}).waitFor();
    await page.goBack();
    await birth.waitFor();
    assert(await birth.evaluate(e => e === document.activeElement));
    assert.equal(await branch.inputValue(), 'ancestors');
    assert.equal(await storage(), baseline);
    assert.doesNotMatch(await page.evaluate(() => JSON.stringify(history.state)), /montreal|August|1930|Reed/i);
    await page.keyboard.press('Escape');
    await timeline.waitFor({ state: 'hidden' });
    assert.equal(await page.url(), origin + '/trees/sample');
    assert.deepEqual(calls.filter(c => c !== 'TreeSources'), ['TreeCanvas', 'TreeResearch', 'UnionDetail', 'PersonDetail']);
  } catch (error) {
    await capture('error');
    console.error(width, mode, (await page.locator('body').innerText()).slice(-800), errors, calls);
    throw error;
  } finally {
    await page.close();
    await new Promise(resolve => server.close(resolve));
    assert.deepEqual(errors, []);
  }
}
(async () => {
  for (const engine of [chromium, webkit]) {
    const browser = await engine.launch();
    try {
      if (engine === chromium) {
        await check(browser, 1368);
        await check(browser, 320, true);
        for (const mode of ['guest', 'dates', 'retry', 'bundle']) await check(browser, 820, false, mode);
      } else await check(browser, 390, true);
      console.log(engine.name(), 'timeline passed');
    } finally { await browser.close(); }
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
