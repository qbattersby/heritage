// Read-only checks against the fictional preview, with synthetic conflicts.
const assert = require('node:assert/strict');
const { once } = require('node:events');
const { readFileSync } = require('node:fs');
const { chromium, webkit } = require('playwright');
const { createPreview, previewDist } = require('../preview/server.cjs');
const { exactYear } = require('../../heirloom/apps/heirloom-app/src/components/tree2d/timeline/years.ts');
const { review } = require('../../heirloom/apps/heirloom-app/src/components/tree2d/review.ts');
const dist = previewDist(process.argv[2]);
const button = (host, name) => host.getByRole('button', { name, exact: true });
function logic() {
  const people = new Map(), facts = new Map();
  const event = (id, type, dateValue) => ({ id, type, dateValue, citations: [{ id: 's' }] });
  for (const [i, year] of ['1900', '3 JUN 1900', 'BET 1900 AND 1901', 'ABT 1900', 'AFT 1900', 'unknown'].entries()) {
    const id = 'p' + i;
    people.set(id, { id, firstName: 'Jean', lastName: 'Côté' });
    facts.set(id, { id, events: [event(id, 'BIRTH', year), event('d' + id, 'DEATH', i ? '1920' : '1899')] });
  }
  const unions = [{ id: 'u', partnerIds: ['p0', 'p1'] }];
  const data = { people: facts, unions: new Map([['u', { events: [{ id: 'm', type: 'MARRIAGE', citations: [] }] }]]) };
  const before = structuredClone(data);
  const { findings: results, cited, total } = review(people, unions, data, exactYear, 'Unnamed');
  assert.deepEqual([cited, total], [12, 13]);
  assert.deepEqual(review(new Map(), [], data, exactYear, ''), { findings: [], total: 0, cited: 0 });
  const shared = structuredClone(data);
  shared.unions.get('u').events[0].citations.push({ id: 's' }, { id: 's2' });
  const complete = review(people, unions.concat(unions), shared, exactYear, '');
  assert.deepEqual([complete.cited, complete.total], [13, 13]);
  assert.deepEqual(results.map(r => [r.kind, r.links.map(l => l.event.id)]),
    [['chronology', ['p0', 'dp0']], ['namesakes', ['p0', 'p1']], ['uncited', ['m']]]);
  assert.deepEqual(data, before);
  facts.get('p1').events.push(event('b2', 'BIRTH', '1902'));
  assert(!review(people, unions, data, exactYear, '').findings.some(r => r.kind === 'namesakes'));
}
async function check(engine, width, fr, guest = false) {
  const server = createPreview({ dist, guest });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const origin = 'http://127.0.0.1:' + server.address().port;
  const browser = await engine.launch();
  try {
    const page = await browser.newPage({ viewport: { width, height: 840 }, locale: fr ? 'fr-CA' : 'en-CA',
      reducedMotion: 'reduce', serviceWorkers: 'block', hasTouch: width < 600 });
    page.setDefaultTimeout(5000);
    if (fr) await page.addInitScript(() => localStorage.setItem('heirloom-theme', 'dark'));
    const errors = [], calls = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.route('**/*', route => {
      const req = route.request(), url = new URL(req.url());
      if (url.origin !== origin) { errors.push(url.origin); return route.abort(); }
      if (url.pathname === '/graphql') {
        const { query, operationName } = req.postDataJSON();
        if (!/^\s*query\b/.test(query)) errors.push('Unexpected mutation');
        calls.push(operationName);
      }
      return route.continue();
    });
    await page.goto(origin + '/trees/sample');
    await page.locator('.family-close').waitFor();
    await button(page, fr ? 'Menu de l’arbre' : 'Tree menu').click();
    const launch = button(page, fr ? 'Vérifier l’arbre' : 'Review tree');
    assert.deepEqual(calls, ['TreeCanvas']);
    if (guest) { assert.equal(await launch.count(), 0); return; }
    await launch.press('Enter');
    const dialog = page.locator('dialog.tree-review');
    const findings = dialog.locator('article');
    await findings.first().waitFor();
    assert(await dialog.evaluate(el => [el, ...el.querySelectorAll('.desk-content, article, button')].every(n =>
      n.scrollWidth <= n.clientWidth + 1) && el.matches(':modal') && el.contains(document.activeElement)));
    if (process.env.REVIEW_SHOTS) await page.screenshot({ path: process.env.REVIEW_SHOTS + '/' + width + '.png' });
    const coverage = dialog.locator('.review-coverage');
    assert.match(await coverage.locator('p').innerText(), /7 (of|sur) 56/);
    assert.match(await coverage.locator('strong').innerText(), /12[.,]5\s*%/);
    await coverage.getByRole('button').click();
    assert.equal(await dialog.getByRole('combobox').inputValue(), 'uncited');
    assert.match(await dialog.getByRole('status').innerText(), /^49 /);
    await coverage.getByRole('button').click();
    assert.equal(await dialog.getByRole('combobox').inputValue(), '');
    await dialog.getByRole('combobox').selectOption('uncited');
    const field = dialog.getByRole('searchbox');
    await field.fill('Reed');
    const [download] = await Promise.all([page.waitForEvent('download'),
      button(dialog, fr ? 'Télécharger la sélection' : 'Download results').click()]);
    const text = readFileSync(await download.path(), 'utf8');
    assert(text.includes('Reed') && text.includes(fr ? 'Sans citation' : 'Missing citation'));
    await findings.first().getByRole('button').click();
    await button(page, fr ? 'Retour aux vérifications' : 'Back to review').click();
    await findings.first().waitFor();
    assert.equal(await field.inputValue(), 'Reed');
    assert.equal(await dialog.getByRole('combobox').inputValue(), 'uncited');
    assert.equal(calls.filter(id => id === 'TreeResearch').length, 1);
    await page.keyboard.press('Escape');
    await dialog.waitFor({ state: 'hidden' });
    assert.deepEqual(errors, []);
    console.log(engine.name(), width, 'review passed');
  } finally { await browser.close(); server.close(); }
}
(async () => {
  logic();
  await check(chromium, 1400, false);
  await check(webkit, 390, true);
  await check(chromium, 320, false);
  await check(chromium, 1280, false, true);
})().catch(error => { console.error(error); process.exitCode = 1; });
