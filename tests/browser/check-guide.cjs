// Synthetic, offline rehearsal of the guide, including the fictional practice branch.
const assert = require('node:assert/strict');
const path = require('node:path');
const { chromium, webkit } = require('playwright');
const { mock } = require('./check.cjs');
const chromeOptions = process.env.HERITAGE_CHROMIUM === 'chrome' ? { channel: 'chrome' } : {};
const button = (host, name) => host.getByRole('button', { name, exact: true });

async function exercise(browser, { width, height, fr = false, guest = false, dark = false }) {
  const label = [width, fr ? 'fr' : 'en', guest ? 'reader' : 'owner'].join('-');
  const page = await browser.newPage({ viewport: { width, height }, locale: fr ? 'fr-CA' : 'en-CA',
    hasTouch: width < 900, colorScheme: dark ? 'dark' : 'light', reducedMotion: 'reduce' });
  const errors = [], reads = [];
  page.setDefaultTimeout(6000);
  page.on('pageerror', error => errors.push(error.message));
  await page.route('**/*', route => {
    const request = route.request();
    if (request.method() !== 'GET') reads.push(request.postDataJSON()?.operationName);
    return mock(route, errors, guest);
  });
  await page.addInitScript(() => localStorage.setItem('heirloom-theme', 'system'));
  const name = fr ? 'Guide de l’arbre' : 'Tree guide';
  const guide = page.getByRole('dialog', { name, exact: true });
  const open = button(page, name);
  const close = button(guide, fr ? 'Fermer' : 'Close');
  const start = button(guide, fr ? 'Essayer l’arbre fictif' : 'Try the practice tree');
  const topics = button(guide, fr ? 'Tous les sujets' : 'All topics');
  const search = guide.getByRole('searchbox', { name: fr ? 'Rechercher dans le guide' : 'Search the guide' });
  const practice = guide.locator('.guide-practice');
  const hit = loc => width < 900 ? loc.tap() : loc.click();
  const verify = async stage => {
    assert(await guide.evaluate(el => {
      const rect = el.getBoundingClientRect();
      const area = el.querySelector('section');
      const close = el.querySelector('header button').getBoundingClientRect();
      return rect.top >= 0 && rect.bottom <= innerHeight + 1 && rect.left >= 0 && rect.right <= innerWidth + 1
        && area.scrollWidth <= area.clientWidth + 1 && el.scrollWidth <= el.clientWidth + 1
        && close.top >= 0 && close.bottom <= innerHeight && close.height >= 44
        && Array.from(el.querySelectorAll('button, summary, input')).every(control =>
          control.getBoundingClientRect().height >= 44);
    }), label + ' ' + stage + ' dialog bounds, touch targets or horizontal overflow');
    if (process.env.GUIDE_SHOTS)
      await page.screenshot({ path: path.join(process.env.GUIDE_SHOTS, label + '-' + stage + '.png'), animations: 'disabled' });
  };
  await page.goto('https://heritage.invalid/trees');
  await open.press('Enter');
  await guide.waitFor();
  const initialRequests = [...reads];
  const documentation = guide.locator('a.guide-link');
  const docsRoot = 'https://tools.battersby.ca/heritage/docs/' + (fr ? 'fr/' : '');
  assert.equal(await documentation.getAttribute('href'), docsRoot);
  assert.equal(await documentation.getAttribute('rel'), 'noopener noreferrer');
  await verify('home');
  assert.equal(await page.locator('html.dark').count(), Number(dark));
  assert.equal(await guide.locator('details[open]').count(), 0);
  if (guest) assert.doesNotMatch(await guide.textContent(), /Quick relatives|Manage trees and access|Proches rapides|Places|Lieux/);

  // Search matches words in a lesson, even without accents. Hidden owner topics must not leak.
  await search.fill(fr ? 'adoption' : 'foster');
  assert.equal(await guide.locator('summary').count(), guest ? 0 : 1);
  if (!guest) {
    await search.press('Enter');
    await guide.locator('details[open]').waitFor();
    assert.match(await guide.locator('details[open]').innerText(), /Enregistrer le lien|Save relationship/);
    await verify('owner');
  }
  await search.fill(fr ? 'selection' : 'birth year');
  assert((await guide.locator('summary').count()) > 0);
  await search.fill(fr ? 'Comment choisir une vue et zoomer ?' : 'How do I switch views and zoom?');
  assert.equal(await guide.locator('summary').count(), 1);
  await search.press('Enter');
  await guide.locator('details[open] .guide-layouts').waitFor();
  await verify('layouts');
  await search.fill('zzzzzz');
  await hit(button(guide, fr ? 'Afficher tous les sujets' : 'Show all topics'));
  assert.equal(await search.inputValue(), '');
  await hit(start);
  await practice.waitFor();
  assert(await page.evaluate(() => document.activeElement?.id === 'practice-title'));
  const find = practice.getByRole('searchbox');
  await find.fill('Not in the example');
  await practice.getByRole('status').filter({ hasText: /No matches|Aucun résultat/ }).waitFor();
  await hit(button(guide, fr ? 'Afficher les deux personnes' : 'Show both people'));
  await find.fill('August Reed');
  await verify('practice');
  await find.press('ArrowDown');
  assert.match(await page.evaluate(() => document.activeElement.textContent), /1960/);
  await page.keyboard.press('Enter');
  await practice.getByRole('status').filter({ hasText: /Diana/ }).waitFor();
  await hit(practice.getByRole('button', { name: /1930.*Émilie/ }));
  await verify('branch');
  await hit(button(guide, fr ? 'Profil' : 'Profile'));
  await practice.getByText(fr ? 'Page 12, ligne 9' : 'Page 12, line 9', { exact: true }).waitFor();
  await verify('source');
  await hit(practice.getByRole('button', { name: /Meadow register/ }));
  await verify('register');
  assert.match(await practice.locator('figure').innerText(), /Montréal/);
  await hit(button(guide, fr ? 'Étape précédente' : 'Previous step'));
  await hit(practice.getByRole('button', { name: /Meadow register/ }));
  await hit(button(guide, fr ? 'Retour à l’arbre' : 'Back to tree'));
  await practice.getByText(fr ? 'Exercice terminé' : 'Complete', { exact: true }).waitFor();
  await verify('done');
  await hit(button(guide, fr ? 'Recommencer' : 'Start over'));
  assert.equal(await find.inputValue(), '');
  await find.fill('1930');
  await find.press('Enter');
  await practice.getByText(fr ? 'Étape 2 sur 4' : 'Step 2 of 4', { exact: true }).waitFor();
  await hit(topics);
  await start.waitFor();

  // All instructions are reachable on a short screen. An open topic keeps its heading in view.
  for (const row of await guide.locator('summary').all()) {
    await hit(row);
    await page.waitForFunction(() => {
      const heading = document.querySelector('.guide-topics details[open] summary');
      if (!heading) return false;
      const area = heading.closest('section');
      const a = area.getBoundingClientRect(), b = heading.getBoundingClientRect();
      return b.top >= a.top - 1 && b.bottom <= a.bottom + 1 && area.scrollWidth <= area.clientWidth + 1;
    });
    assert.equal(await guide.locator('details[open]').count(), 1);
  }
  await hit(close);
  await guide.waitFor({ state: 'detached' });
  await open.press('Enter');
  await start.press('Enter');
  await page.goBack();
  await guide.waitFor({ state: 'detached' });
  assert.equal(new URL(page.url()).pathname, '/trees');
  await page.waitForFunction(() => document.activeElement?.matches('.guide-open'));
  assert.deepEqual(reads, initialRequests, 'Practice and help must never request or modify family records');
  // The optional completion action opens the actual finder on a signed-in tree.
  // Neither test name nor year may be forwarded into it.
  await page.goto('https://heritage.invalid/trees/sample');
  await page.locator('.family-close').waitFor();
  const treeMenu = button(page.locator('.family-crumb'), fr ? 'Menu de l’arbre' : 'Tree menu');
  await treeMenu.press('Enter');
  await button(page.locator('dialog[open]'), name).press('Enter');
  await guide.waitFor();
  await guide.locator('.guide-context').waitFor();
  assert.equal(await documentation.getAttribute('href'), docsRoot + 'explore/');
  await page.keyboard.press('Escape');
  await guide.waitFor({ state: 'detached' });
  await page.waitForFunction(() => document.activeElement?.matches('.family-more'));
  await treeMenu.press('Enter');
  await button(page.locator('dialog[open]'), name).press('Enter');
  await hit(start);
  await hit(practice.getByRole('button', { name: /1930.*Émilie/ }));
  await hit(button(guide, fr ? 'Profil' : 'Profile'));
  await hit(practice.getByRole('button', { name: /Meadow register/ }));
  await hit(button(guide, fr ? 'Retour à l’arbre' : 'Back to tree'));
  await hit(button(guide, fr ? 'Rechercher' : 'Find person'));
  await guide.waitFor({ state: 'detached' });
  const real = page.locator('.people-search[open] input[type=search]');
  await real.waitFor();
  assert.equal(await real.inputValue(), '');
  assert(!/August|Reed|1930/.test(page.url()));
  assert.deepEqual(errors, []);
  await page.close();
  console.log(label + ' guide passed');
}

(async () => {
  for (const [engine, cases] of [
    [chromium, [{ width: 1280, height: 840 }, { width: 320, height: 568, guest: true, fr: true, dark: true }]],
    [webkit, [{ width: 390, height: 844, guest: true }, { width: 680, height: 320, fr: true, dark: true }]],
  ]) {
    const browser = await engine.launch(engine === chromium ? chromeOptions : {});
    try { for (const settings of cases) await exercise(browser, settings); }
    finally { await browser.close(); }
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
