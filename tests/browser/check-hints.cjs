// Run with node tests/browser/check-hints.cjs [compiled-client-directory].
// Use only fictional previews. Hints must never write records or contact a provider.
const assert = require('node:assert/strict');
const { once } = require('node:events');
const { chromium, webkit } = require('playwright');
const { createPreview, previewDist } = require('../preview/server.cjs');
const dist = previewDist(process.argv[2]);
const button = (host, name) => host.getByRole('button', { name, exact: typeof name === 'string' });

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
  const problems = [], research = [];
  context.on('weberror', e => problems.push(e.error().message));
  await context.route('**/*', route => {
    const request = route.request(), url = new URL(request.url());
    if (url.origin !== base) {
      problems.push('Unexpected request to ' + url.origin);
      return route.abort();
    }
    if (url.pathname === '/graphql' && request.method() === 'POST') {
      const { operationName, query, variables } = request.postDataJSON();
      if (!/^\s*query\b/.test(query)) {
        problems.push('Unexpected write ' + operationName);
        return route.abort();
      }
      if (operationName === 'TreeResearch') research.push(variables.id);
    }
    return route.continue();
  });
  try {
    const page = await context.newPage();
    const here = base + '/trees/sample';
    const title = fr ? 'Indices' : 'Hints';
    const launch = button(page, title);
    const profile = page.locator('.profile-page');
    const personal = button(profile, fr ? 'Indices pour cette personne' : 'Hints for this person');
    const dialog = page.getByRole('dialog', { name: title, exact: true });
    const august = button(dialog, /August Reed/);
    const emilie = button(dialog, /Émilie Porter/);
    const arlo = button(dialog, /Arlo Reed/);
    const tab = name => button(dialog, name).or(dialog.getByRole('tab', { name }));
    const close = async () => {
      await page.keyboard.press('Escape');
      await dialog.waitFor({ state: 'hidden' });
    };
    const storage = () => page.evaluate(() => JSON.stringify([localStorage, sessionStorage]));
    async function privateView() {
      assert.equal(page.url(), here);
      assert.equal(await storage(), baseline, 'review must not persist choices or family data');
      assert.doesNotMatch(await page.evaluate(() => JSON.stringify(history.state)),
        /August|Reed|Porter|Kingston|death-h|school-i|college-a/i);
    }
    async function wholeTree() {
      await august.waitFor();
      assert.match(await august.innerText(), /1930/);
      assert.match(await emilie.innerText(), /1954/);
      assert.match(await arlo.innerText(), /2001/);
      assert(await dialog.evaluate(el => el.matches(':modal') && el.contains(document.activeElement) &&
        el.scrollWidth <= el.clientWidth + 1 && el.getBoundingClientRect().right <= innerWidth));
    }
    await page.goto(here);
    await page.locator('.family-close').waitFor();
    const baseline = await storage();
    assert.deepEqual(research, [], 'opening a tree must not fetch hint evidence');
    if (guest) {
      assert.equal(await launch.count(), 0);
    } else {
      await launch.press('Enter');
      await wholeTree();
      await require('./section-tabs.cjs')(dialog.locator('.hint-filters'));
      assert.deepEqual(research, ['sample']);
      await august.press('Enter');
      const back = button(dialog, fr ? 'Retour aux indices' : 'Back to hints');
      await back.waitFor();
      assert.match(await dialog.innerText(), fr ? /même nom/i : /same name/i);
      assert.match(await dialog.innerText(), /Kingston/);
      await back.click();
      await august.click();
      await button(dialog, fr ? 'Garder pour plus tard' : 'Save for later').click();
      await privateView();
      await close();
      await launch.click();
      await tab(fr ? /^Gardés/ : /^Saved/).click();
      await august.click();
      await button(dialog, fr ? 'Écarter' : 'Dismiss').click();
      await tab(fr ? /^Écartés/ : /^Dismissed/).click();
      await august.click();
      await button(dialog, fr ? 'Rétablir' : 'Restore').click();
      await tab(fr ? /^Nouveaux/ : /^New/).click();
      await wholeTree();
      await august.click();
      await button(dialog, fr ? 'Voir l’événement' : 'View event').click();
      const event = profile.locator('.record-event[aria-current="true"]');
      await event.waitFor();
      assert.match(await event.innerText(), /2006/);
      assert.match(await event.innerText(), /Kingston/);
      assert.match(await profile.locator('.profile-name').innerText(), /August Reed/);
      assert.match(await profile.locator('.profile-vitals').innerText(), /1930/);
      await privateView();
      // The event ID already belongs to this navigation entry. A second
      // request must still reveal the event from the top of the profile.
      await personal.click();
      await august.click();
      await button(dialog, fr ? 'Voir l’événement' : 'View event').click();
      await dialog.waitFor({ state: 'hidden' });
      await page.waitForFunction(() => {
        const current = document.querySelector('.record-event[aria-current="true"]');
        const row = document.querySelector('.profile-page > .family-row');
        if (!row || !current || current !== document.activeElement) return false;
        const rect = current.getBoundingClientRect();
        return rect.top >= row.getBoundingClientRect().bottom - 1 && rect.top < innerHeight;
      });
      await page.goBack();
      await profile.waitFor({ state: 'hidden' });
      if (await dialog.isVisible()) await close();
    }

    // The son has no lead. His father's death must not follow him by name.
    await button(page, fr ? 'Rechercher' : 'Find person').click();
    const search = page.getByRole('searchbox');
    await search.fill('August 1960');
    await search.press('Enter');
    await page.locator('.person-heading strong').filter({ hasText: 'August' }).waitFor();
    await button(page.locator('.family-current'), fr ? 'Profil' : 'Profile').click();
    await profile.locator('.profile-name').waitFor();
    assert.match(await profile.locator('.profile-vitals').innerText(), /1960/);
    if (guest) {
      assert.equal(await personal.count(), 0);
      assert.deepEqual(research, []);
    } else {
      await personal.click();
      const all = button(dialog, fr ? 'Tout l’arbre' : 'Whole tree');
      await all.waitFor();
      assert.equal(await august.or(emilie).or(arlo).count(), 0);
      await all.click();
      await wholeTree();
      await close();
      assert(await personal.evaluate(el => el === document.activeElement), 'restore profile focus');
    }
    await privateView();
    assert.deepEqual(problems, []);
  } finally {
    await context.close();
    await new Promise(resolve => server.close(resolve));
  }
}

(async () => {
  for (const engine of [chromium, webkit]) {
    const browser = await engine.launch(engine === chromium && process.env.HERITAGE_CHROMIUM === 'chrome'
      ? { channel: 'chrome' } : {});
    try {
      for (const guest of [false, true]) await check(browser, engine === webkit, guest);
      console.log(engine.name(), 'hint review, event jump, same-name isolation and guest restrictions passed');
    } finally {
      await browser.close();
    }
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
