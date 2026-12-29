// Run with node tests/browser/check-hint-link.cjs [compiled-client-directory].
// Each case has its own fictional in-memory tree. Only one precise write is allowed.
const assert = require('node:assert/strict');
const { once } = require('node:events');
const { isDeepStrictEqual } = require('node:util');
const { chromium, webkit } = require('playwright');
const { createPreview, previewDist } = require('../preview/server.cjs');
const dist = previewDist(process.argv[2]);
const button = (host, name) => host.getByRole('button', { name, exact: typeof name === 'string' });
const expected = { operationName: 'CreateCitation', variables: {
  input: { eventId: 'death-h', sourceId: 'index', page: 'Page 8' },
} };

// The editor on another device changes one fact after the owner reviews a
// hint. None of these changes may result in a write from this browser.
const changes = {
  place: ['PersonDetail', ({ person }) => {
    person.events.find(e => e.id === 'death-h').place = 'Halifax, Nova Scotia, Canada';
  }],
  birthAdded: ['PersonDetail', ({ person }) => {
    assert.equal(person.events.find(e => e.type === 'BIRTH').dateValue, '14 MAR 1930');
  }],
  competingBirth: ['PersonDetail', ({ person }) => {
    const birth = person.events.find(e => e.type === 'BIRTH');
    person.events.push({ ...birth, id: 'birth-h-other', dateValue: '1929', citations: [] });
  }],
  source: ['TreeSources', ({ tree }) => {
    tree.sources.find(s => s.id === 'index').author = 'Another archive';
  }],
  namesake: ['TreeResearch', ({ tree }) => {
    tree.persons.find(p => p.id === 'f').events.push({
      id: 'death-f', type: 'DEATH', dateValue: '2006', place: 'Kingston, Ontario, Canada', citations: [],
    });
  }],
};

async function checkDrafts(dialog) {
  const review = button(dialog, 'Review citation');
  const field = dialog.getByRole('textbox', { name: /Page or reference/i });
  for (const [decision, list] of [['Save for later', /^Saved/], ['Dismiss', /^Dismissed/]]) {
    await review.click();
    await field.fill('Cancelled draft');
    await button(dialog, 'Cancel').click();
    await review.click();
    assert.equal(await field.inputValue(), '', 'Cancel retained a discarded reference');
    await field.fill('August only');
    await button(dialog, 'Cancel').click();
    await button(dialog, decision).click();
    await button(dialog, /Émilie Porter/).click();
    await review.click();
    assert.equal(await field.inputValue(), '', decision + ' transferred a page to another person');
    await button(dialog, 'Cancel').click();
    await button(dialog, 'Back to hints').click();
    await button(dialog, list).click();
    await button(dialog, /August Reed/).click();
    await button(dialog, 'Restore').click();
    await button(dialog, /^New/).click();
    await button(dialog, /August Reed/).click();
  }
}

async function check(browser, scenario) {
  const change = changes[scenario];
  const server = createPreview({ dist });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const base = 'http://127.0.0.1:' + server.address().port;
  const context = await browser.newContext({ locale: 'en-CA', viewport: { width: 1368, height: 880 },
    serviceWorkers: 'block', reducedMotion: 'reduce' });
  context.setDefaultTimeout(7000);
  const writes = [], errors = [];
  const reads = new Set();
  let confirming = false, changed = false, lostResponse = false;
  context.on('weberror', e => errors.push(e.error().message));
  await context.route('**/*', async route => {
    const request = route.request(), url = new URL(request.url());
    if (url.origin !== base) {
      errors.push('Unexpected request to ' + url.origin);
      return route.abort();
    }
    if (request.method() !== 'POST' || url.pathname !== '/graphql') return route.continue();
    const { operationName, variables, query } = request.postDataJSON();
    if (!/^\s*query\b/.test(query)) {
      writes.push({ operationName, variables });
      if (change || !confirming || !reads.has('PersonDetail') || writes.length !== 1 || !isDeepStrictEqual(writes[0], expected))
        return route.abort();
      if (scenario === 'lost') {
        // The server commits before the browser loses the response.
        const response = await route.fetch({ maxRedirects: 0 });
        lostResponse = !!(await response.json()).data?.createCitation?.id;
        return route.abort('failed');
      }
    } else if (scenario === 'birthAdded' && operationName === 'TreeCanvas' && variables.id === 'sample') {
      // Keep even the refreshed card blank so only PersonDetail reveals the new date.
      const response = await route.fetch({ maxRedirects: 0 });
      const json = await response.json();
      json.data.tree.persons.find(p => p.id === 'h').birthDate = null;
      return route.fulfill({ response, json });
    } else if (confirming && !writes.length &&
        variables.id === (operationName === 'PersonDetail' ? 'h' : 'sample')) {
      reads.add(operationName);
      if (change && operationName === change[0]) {
        const response = await route.fetch({ maxRedirects: 0 });
        const json = await response.json();
        change[1](json.data);
        changed = true;
        return route.fulfill({ response, json });
      }
    }
    return route.continue();
  });
  try {
    const page = await context.newPage();
    const here = base + '/trees/sample';
    await page.goto(here);
    await button(page, 'Hints').click();
    const dialog = page.getByRole('dialog', { name: 'Hints', exact: true });
    await button(dialog, /August Reed/).click();
    if (scenario === 'save') await checkDrafts(dialog);
    const review = button(dialog, 'Review citation');
    const field = dialog.getByRole('textbox', { name: /Page or reference/i });
    await review.click();
    await field.waitFor();
    const comparison = await dialog.innerText();
    for (const term of ['August Reed', '2006', 'Kingston', 'Meadow archive index'])
      assert(comparison.includes(term), 'missing comparison detail: ' + term);
    assert.deepEqual(writes, [], 'browsing and cancelling must leave the tree alone');
    assert.equal(await field.inputValue(), '');
    await field.fill('Page 8');
    assert.deepEqual(writes, []);
    confirming = true;
    await button(dialog, 'Add citation').click();
    if (change) {
      await dialog.getByRole('heading', { name: 'This record has changed' }).waitFor();
      assert(changed, 'missed the concurrent ' + scenario + ' change');
    } else {
      await dialog.getByRole('heading', { name: scenario === 'lost' ? 'Check the citation' : 'Citation added' }).waitFor();
      assert.equal(lostResponse, scenario === 'lost');
      assert.equal(await button(dialog, 'Add citation').count(), 0, 'confirmation offered a duplicate write');
      for (const read of ['TreeCanvas', 'TreeResearch', 'PersonDetail', 'TreeSources'])
        assert(reads.has(read), 'missing fresh ' + read + ' before the write');
      await button(dialog, 'View event').click();
      const profile = page.locator('.profile-page');
      const death = profile.locator('.record-event[aria-current="true"]');
      const reference = death.locator('.record-reference');
      await reference.waitFor();
      assert.match(await profile.locator('.profile-vitals').innerText(), /1930/);
      assert.equal(await death.locator('h4').first().innerText(), 'Death');
      assert.match(await death.innerText(), /2006/);
      assert.match(await reference.innerText(), /Meadow archive index/);
      assert.equal(await reference.locator('.record-page').innerText(), 'Page 8');
    }
    assert.deepEqual(writes, change ? [] : [expected]);
    assert.equal(page.url(), here);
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
      for (const scenario of ['save', ...Object.keys(changes), 'lost']) await check(browser, scenario);
      console.log(engine.name(), 'cancelled drafts, citation read-back, stale records, namesakes and lost response passed');
    } finally {
      await browser.close();
    }
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
