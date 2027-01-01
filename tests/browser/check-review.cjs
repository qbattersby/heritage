// Read-only checks against the fictional preview, with synthetic conflicts.
const assert = require('node:assert/strict');
const { once } = require('node:events');
const { readFileSync } = require('node:fs');
const { chromium, webkit } = require('playwright');
const { createPreview, previewDist } = require('../preview/server.cjs');
const { exactDate } = require('../../application/apps/heritage-app/src/components/tree2d/timeline/years.ts');
const { review } = require('../../application/apps/heritage-app/src/components/tree2d/review.ts');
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
  const unions = [{ id: 'u', partnerIds: ['p0', 'p1'], childIds: [] }];
  const data = { people: facts, unions: new Map([['u', { events: [{ id: 'm', type: 'MARRIAGE', citations: [] }] }]]) };
  const before = structuredClone(data);
  const { findings: results, cited, total } = review(people, unions, data, exactDate, 'Unnamed');
  assert.deepEqual([cited, total], [12, 13]);
  assert.deepEqual(review(new Map(), [], data, exactDate, ''), { findings: [], total: 0, cited: 0 });
  const shared = structuredClone(data);
  shared.unions.get('u').events[0].citations.push({ id: 's' }, { id: 's2' });
  const complete = review(people, unions.concat(unions), shared, exactDate, '');
  assert.deepEqual([complete.cited, complete.total], [13, 13]);
  assert.deepEqual(results.filter(r => ['chronology', 'namesakes', 'uncited'].includes(r.kind))
    .map(r => [r.kind, r.links.map(l => l.event.id)]),
    [['chronology', ['p0', 'dp0']], ['namesakes', ['p0', 'p1']], ['uncited', ['m']]]);
  assert.deepEqual(data, before);
  assert.equal(results.filter(r => r.kind === 'isolated').length, 4);
  assert.equal(results.filter(r => r.kind === 'unplaced').length, 13);
  assert.equal(results.filter(r => r.kind === 'undated').length, 1);
  facts.get('p1').events.push(event('b2', 'BIRTH', '1902'));
  assert(!review(people, unions, data, exactDate, '').findings.some(r => r.kind === 'namesakes'));
}
function validation() {
  function family({ born = '1912', died = '2002', child = '1935', wedding = '1934', sex = 'FEMALE',
    additional = [], repeat = false, adoptive = false } = {}) {
    const people = new Map([['p', { firstName: 'Noa', lastName: 'Chêne', sex }], ['c', { firstName: 'Jules' }]]);
    const event = (id, type, dateValue) => ({ id, type, dateValue, place: 'Orléans', citations: [{ id: 's' }] });
    const data = { people: new Map([
      ['p', { events: [event('b', 'BIRTH', born), event('d', 'DEATH', died),
        ...additional.map((type, i) => event('extra' + i, type, '1900'))] }],
      ['c', { events: [event('cb', 'BIRTH', child)] }],
    ]), unions: new Map([['u', { events: [event('m', 'MARRIAGE', wedding)] }]]) };
    const group = { id: 'u', partnerIds: ['p'], childIds: ['c'] };
    const groups = [group];
    if (repeat) groups.push({ ...group, id: 'u2' });
    if (adoptive) {
      people.set('a', { firstName: 'A' }); people.set('b', { firstName: 'B' });
      groups.push({ id: 'f2', partnerIds: ['a', 'b'], childIds: ['c'] });
    }
    return review(people, groups, data, exactDate, '').findings.map(r => r.kind).sort();
  }
  assert.deepEqual(family(), []);
  assert.deepEqual(family({ repeat: true }), ['duplicateLink']);
  assert.deepEqual(family({ adoptive: true }), []);
  assert.deepEqual(family({ born: '1912', child: '1911' }), ['parentBornLater']);
  assert.deepEqual(family({ child: '1923' }), ['parentAge']);
  assert.deepEqual(family({ child: '1924' }), []);
  assert.deepEqual(family({ died: '1934', child: '1935' }), ['posthumous']);
  assert.deepEqual(family({ died: '1934', child: '1935', sex: 'MALE' }), []);
  assert.deepEqual(family({ wedding: '1911' }), ['marriageBefore']);
  assert.deepEqual(family({ wedding: '2003' }), ['marriageAfter']);
  assert.deepEqual(family({ wedding: '1922' }), ['marriageAge']);
  assert.deepEqual(family({ died: '2034' }), ['lifespan']);
  assert.deepEqual(family({ died: '2033' }), []);
  assert.deepEqual(family({ died: '3 JUN 2033', born: '3 JUN 1912' }), ['lifespan']);
  assert.deepEqual(family({ died: '2 JUN 2033', born: '3 JUN 1912' }), []);
  assert.deepEqual(family({ child: '1935', died: '1935' }), []);
  assert.deepEqual(family({ child: '5 MAR 1935', died: '5 FEB 1935' }), ['posthumous']);
  assert.deepEqual(family({ child: 'FEB 1935', died: '5 FEB 1935' }), []);
  assert.deepEqual(family({ child: 'BEF 1900', died: 'ABT 1900', wedding: 'AFT 2200' }), []);
  assert.deepEqual(family({ born: 'BET 1980 AND 1990', child: '1935' }), []);
  assert.deepEqual(family({ additional: ['BIRTH', 'DEATH'] }), ['repeatedBirth', 'repeatedDeath']);
  const count = 13419;
  const people = new Map(Array.from({ length: count }, (_, i) => ['p' + i, { firstName: 'Pat' }]));
  const groups = Array.from({ length: count - 1 }, (_, i) => ({
    id: 'u' + i, partnerIds: ['p' + i], childIds: ['p' + ((i + 1) % (count - 1))],
  }));
  const check = () => review(people, groups, { people: new Map(), unions: new Map() }, exactDate, '');
  assert.deepEqual(check().findings.map(f => f.kind), ['isolated']);
  groups.splice(16, 1);
  groups.splice(6, 1);
  assert(check().findings.some(f => f.kind === 'branch' && f.links.length === 10));
}
async function check(engine, width, fr, guest = false) {
  const server = createPreview({ dist, guest });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const origin = 'http://127.0.0.1:' + server.address().port;
  const browser = await engine.launch();
  try {
    const page = await browser.newPage({ viewport: { width, height: width >= 1000 ? 1000 : 840 }, locale: fr ? 'fr-CA' : 'en-CA',
      reducedMotion: 'reduce', serviceWorkers: 'block', hasTouch: width < 600 });
    page.setDefaultTimeout(5000);
    if (fr) await page.addInitScript(() => localStorage.setItem('heritage-theme', 'dark'));
    const errors = [], calls = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.route('**/*', async route => {
      const req = route.request(), url = new URL(req.url());
      if (url.origin !== origin) { errors.push(url.origin); return route.abort(); }
      if (url.pathname === '/graphql') {
        const { query, operationName } = req.postDataJSON();
        if (!/^\s*query\b/.test(query)) errors.push('Unexpected mutation');
        calls.push(operationName);
        if (!guest && ['TreeCanvas', 'TreeResearch'].includes(operationName)) {
          // Two different 1930 families share a name in this local response.
          const response = await route.fetch();
          const json = await response.json();
          const people = json.data.tree.persons;
          if (operationName === 'TreeCanvas') {
            Object.assign(people.find(p => p.id === 'k'), { firstName: 'August', lastName: 'Reed' });
            if (width === 320) Object.assign(people.find(p => p.id === 'u'),
              { firstName: 'August', lastName: 'Reed', birthDate: '1930' });
          } else {
            const death = people.find(p => p.id === 'i').events.find(e => e.type === 'DEATH');
            death.dateValue = '1957';
            if (width === 320) people.find(p => p.id === 'u').events.find(e => e.type === 'BIRTH').dateValue = '1930';
          }
          return route.fulfill({ response, json });
        }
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
    const category = dialog.locator('.desk-filter select');
    await category.selectOption('posthumous');
    assert.equal(await findings.count(), 2);
    assert.match(await findings.first().innerText(), /1957/);
    await category.selectOption('namesakes');
    const field = dialog.getByRole('searchbox');
    await field.fill('Reed');
    const compare = dialog.locator('[data-check="namesakes"] button');
    const content = dialog.locator('.desk-content');
    if (width === 320) await page.setViewportSize({ width, height: 420 });
    // Tab through the filters with the short viewport before taking the shot.
    if (width === 320) {
      await category.focus();
      await page.keyboard.press('Shift+Tab');
      assert(await field.evaluate(input => document.activeElement === input &&
        input.parentElement.getBoundingClientRect().top >= input.closest('.desk-content').getBoundingClientRect().top + 4));
      await page.keyboard.press('Tab');
      await page.keyboard.press('Tab');
      await page.keyboard.press('Tab');
      assert(await compare.evaluate(el => document.activeElement === el));
    } else await compare.scrollIntoViewIfNeeded();
    const top = await content.evaluate(n => n.scrollTop);
    if (width === 320) assert(top > 0);
    if (process.env.REVIEW_SHOTS) await page.screenshot({ path: process.env.REVIEW_SHOTS + '/' + width + '-findings.png' });
    if (width === 320) await compare.press('Enter');
    else if (width < 600) await compare.tap();
    else await compare.click();
    const columns = dialog.locator('.review-compare');
    await columns.waitFor();
    if (width === 320) await page.setViewportSize({ width, height: 660 });
    const back = button(dialog, fr ? 'Retour aux résultats' : 'Back to findings');
    assert(await back.evaluate(n => n === document.activeElement));
    assert.equal(await findings.count(), 0);
    assert.equal(await content.evaluate(n => n.scrollTop), 0);
    assert(await dialog.evaluate(el => el.scrollTop === 0 && el.querySelector('.desk-heading').getBoundingClientRect().top >= 0));
    assert.match(await columns.innerText(), /Ellis Reed/);
    assert.match(await columns.innerText(), /Everett Willow/);
    assert.match(await columns.innerText(), /Montréal/);
    assert.match(await columns.innerText(), /Halifax/);
    assert(await columns.evaluate(el => [el, ...el.querySelectorAll('dd, button')].every(n => n.scrollWidth <= n.clientWidth + 1)));
    const head = columns.locator('.compare-head');
    assert.equal(await head.locator('.family-avatar').count(), 2);
    if (process.env.REVIEW_SHOTS) {
      await head.locator('img').evaluateAll(images => Promise.all(images.map(image => image.decode())));
      await page.screenshot({ path: process.env.REVIEW_SHOTS + '/' + width + '-compare.png' });
    }
    const profiles = head.getByRole('button');
    assert.equal(await profiles.count(), 2);
    assert.match(await profiles.first().innerText(), /2006/);
    assert.match(await profiles.last().innerText(), /2004/);
    if (width < 600) {
      const start = await head.boundingBox();
      const scrolled = await content.evaluate(el => { el.scrollTop = el.scrollHeight; return el.scrollTop; });
      assert(scrolled > 0);
      assert.equal((await head.boundingBox()).y, start.y);
    }
    if (width === 320) {
      const right = head.getByRole('combobox').last();
      assert.equal(await right.locator('option:disabled').getAttribute('value'), 'h');
      await right.selectOption('u');
      assert.match(await columns.innerText(), /London/);
      assert.doesNotMatch(await columns.innerText(), /Everett Willow/);
      if (process.env.REVIEW_SHOTS) await page.screenshot({ path: process.env.REVIEW_SHOTS + '/' + width + '-third.png' });
    }
    const open = profiles.first();
    await open.click();
    await button(page, fr ? 'Retour aux vérifications' : 'Back to review').click();
    await columns.waitFor();
    assert(await open.evaluate(n => n === document.activeElement));
    if (width === 320) {
      assert.equal(await head.getByRole('combobox').last().inputValue(), 'u');
      await page.setViewportSize({ width, height: 420 });
    }
    await page.goBack();
    await compare.waitFor();
    assert(await compare.evaluate(n => n === document.activeElement));
    assert.equal(await category.inputValue(), 'namesakes');
    assert.equal(await field.inputValue(), 'Reed');
    assert.equal(await content.evaluate(n => n.scrollTop), top);
    await page.goForward();
    await columns.waitFor();
    if (width === 320) assert.equal(await head.getByRole('combobox').last().inputValue(), 'u');
    await back.click();
    await compare.waitFor();
    assert(await compare.evaluate(n => n === document.activeElement));
    if (width === 320) await page.setViewportSize({ width, height: 840 });
    await field.clear();
    await category.selectOption('isolated');
    assert.match(await findings.first().innerText(), /Emery Alone/);
    await category.selectOption('uncited');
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
  validation();
  await check(chromium, 1400, false);
  await check(webkit, 390, true);
  await check(chromium, 320, false);
  await check(chromium, 1280, false, true);
})().catch(error => { console.error(error); process.exitCode = 1; });
