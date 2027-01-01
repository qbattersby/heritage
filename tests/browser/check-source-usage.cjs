// Exercise the visible-page batch and both kinds of destination in the fictional preview.
const assert = require('node:assert/strict');
const { once } = require('node:events');
const { chromium, webkit } = require('playwright');
const { createPreview, previewDist } = require('../preview/server.cjs');
const dist = previewDist(process.argv[2]);
const button = (host, name) => host.getByRole('button', { name, exact: true });
async function run(engine, width, fr, guest) {
  const server = createPreview({ dist, guest });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const origin = 'http://127.0.0.1:' + server.address().port;
  const browser = await engine.launch();
  const context = await browser.newContext({ locale: fr ? 'fr-CA' : 'en-CA', hasTouch: width < 600,
    serviceWorkers: 'block', viewport: { width, height: 860 }, reducedMotion: 'reduce' });
  context.setDefaultTimeout(5000);
  const errors = [], calls = [];
  let retry = width === 320;
  context.on('weberror', event => errors.push(event.error().message));
  await context.route('**/*', route => {
    const url = new URL(route.request().url());
    if (url.origin !== origin) { errors.push(url.origin); return route.abort(); }
    if (url.pathname.includes('/sources/')) {
      calls.push(url.pathname);
      if (retry && url.pathname.endsWith('/citations')) {
        retry = false;
        return route.fulfill({ status: 503, json: {} });
      }
    }
    return route.continue();
  });
  const page = await context.newPage();
  const capture = async name => {
    if (process.env.PROFILE_SHOTS) await page.screenshot({ path: process.env.PROFILE_SHOTS + '/' + width + '-sources-' + name + '.png' });
  };
  try {
    if (fr) await page.addInitScript(() => localStorage.setItem('heritage-theme', 'dark'));
    await page.goto(origin + '/trees/sample');
    await page.locator('.family-close').waitFor();
    assert.deepEqual(calls, []);
    await button(page, fr ? 'Menu de l’arbre' : 'Tree menu').click();
    await button(page.getByRole('dialog'), 'Sources').click();
    const drawer = page.locator('aside.family-drawer');
    const usage = button(drawer, '3 citations · Meadow register');
    await usage.waitFor();
    assert.deepEqual(calls, ['/api/trees/sample/sources/usage']);
    assert.equal(await button(drawer, fr ? 'Ajouter une source' : 'Add a source').count(), Number(!guest));
    assert(await drawer.locator('.source-unused').count() > 0);
    if (!guest) {
      await button(drawer, 'Add a source').click();
      const form = drawer.locator('.source-form');
      const url = 'HTTPS://example.invalid/records/1893';
      await form.getByLabel('Title', { exact: true }).fill('County records');
      await form.getByLabel('Web address').fill(url);
      await form.locator('[name=date]').fill('2026-12-30');
      await form.locator('textarea').fill('First volume.\nSecond volume.');
      await button(form, 'Save').click();
      await button(drawer, 'Edit County records').click();
      assert.equal(await form.getByLabel('Web address').inputValue(), url);
      assert.equal(await form.locator('[name=date]').inputValue(), '2026-12-30');
      assert.equal(await form.locator('textarea').inputValue(), 'First volume.\nSecond volume.');
      await capture('web');
      await button(form, 'Cancel').click();
    }
    await usage.click();
    if (width === 320) await button(drawer, 'Citations unavailable. Try again').click();
    const links = drawer.locator('.source-record');
    await links.first().waitFor();
    assert.equal(await links.count(), 3);
    assert(await drawer.evaluate(node => [node, ...node.querySelectorAll('.source-entry, .source-record')]
      .every(item => item.scrollWidth <= item.clientWidth + 1)));
    await capture('links');
    await links.filter({ hasText: 'Page 12, line 9' }).click();
    const event = drawer.locator('.record-event[aria-current=true]');
    await event.getByText('Page 12, line 9', { exact: true }).waitFor();
    assert.match(await drawer.locator('.profile-name').innerText(), /August/);
    await page.goBack();
    await usage.click();
    await links.filter({ hasText: 'Page 207, line 14' }).click();
    await event.getByText('Page 207, line 14', { exact: true }).waitFor();
    assert.match(await event.innerText(), /1956/);
    if (!guest) {
      await button(drawer, 'Edit').click();
      await button(page, 'Cite a source').first().click();
      const picker = page.locator('dialog.citation-picker');
      await button(picker, 'Add a source').click();
      await picker.getByLabel('Title', { exact: true }).fill('Wedding announcement');
      await picker.getByLabel('Page or locator').fill('12');
      await button(picker, 'Save and cite').click();
      await picker.waitFor({ state: 'detached' });
      await drawer.getByText('Wedding announcement · 12', { exact: true }).waitFor();
    } else assert.equal(await button(drawer, fr ? 'Modifier' : 'Edit').count(), 0);
    assert.deepEqual(errors, []);
    console.log(width + ': counts, person and union citation links passed');
  } catch (error) {
    await capture('error');
    console.error((await page.locator('body').innerText()).slice(-500), calls, errors);
    throw error;
  } finally {
    await browser.close();
    await new Promise(resolve => server.close(resolve));
  }
}
// Create an online source without leaving the event, including when there
// are no other sources. Exercise both sides of the directory page boundary.
async function cite(engine, width, count, fr = false) {
  const server = createPreview({ dist, guest: false });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const origin = 'http://127.0.0.1:' + server.address().port;
  const browser = await engine.launch();
  const page = await browser.newPage({ locale: fr ? 'fr-CA' : 'en-CA', hasTouch: width < 600,
    serviceWorkers: 'block', viewport: { width, height: 850 }, reducedMotion: 'reduce' });
  page.setDefaultTimeout(6500);
  const errors = [], writes = [];
  const title = 'Meadow County staff directory';
  const address = 'https://example.invalid/directory?year=1932&branch=north';
  const shot = async name => {
    if (process.env.PROFILE_SHOTS) await page.screenshot({ path: process.env.PROFILE_SHOTS + '/' + width + '-cite-' + name + '.png' });
  };
  try {
    page.on('pageerror', e => errors.push(e.message));
    await page.route('**/*', async route => {
      const url = new URL(route.request().url());
      if (url.origin !== origin) { errors.push(url.origin); return route.abort(); }
      if (url.pathname !== '/graphql') return route.continue();
      const { operationName: op, variables: { input } } = route.request().postDataJSON();
      if (op === 'TreeSources') {
        const response = await route.fetch();
        const json = await response.json();
        const original = json.data.tree.sources;
        json.data.tree.sources = original.filter(s => s.title === title).concat(
          Array.from({ length: count }, (_, i) => i < original.length ? original[i] :
            { ...original[0], id: 'item-' + i, title: 'Record ' + i }));
        return route.fulfill({ response, json });
      }
      if (op === 'CreateSource' || op === 'CreateCitation') {
        writes.push({ op, input });
        if (count === 0 && writes.length === 2) return route.fulfill({ status: 503, json: {} });
        if (count === 31) {
          // Commit on the server and lose the acknowledgement.
          await route.fetch();
          return route.abort();
        }
      }
      return route.continue();
    });
    if (fr) await page.addInitScript(() => localStorage.setItem('heritage-theme', 'dark'));
    await page.goto(origin + '/trees/sample');
    await page.locator('.family-close').waitFor();
    await button(page, fr ? 'Profil' : 'Profile').click();
    await button(page, fr ? 'Modifier' : 'Edit').click();
    const trigger = button(page, fr ? 'Citer une source' : 'Cite a source').first();
    const picker = page.locator('dialog.citation-picker');
    const add = button(picker, fr ? 'Ajouter une source' : 'Add a source');
    const draft = page.locator('aside.family-drawer form textarea[rows="2"]').first();
    if (count === 31) {
      await button(page, 'Add an event').click();
      await draft.fill('Unsaved event notes');
    }
    await trigger.click();
    await add.waitFor();
    const results = picker.locator('.family-results button');
    assert.equal(await results.count(), Math.min(count, 30));
    await shot('library');
    if (count > 30) {
      await button(picker, 'Next').click();
      assert.equal(await results.count(), 1);
      await picker.getByRole('searchbox').fill('no such record');
      assert.equal(await results.count(), 0);
    }
    await add.click();
    const submit = button(picker, fr ? 'Enregistrer et citer' : 'Save and cite');
    await picker.getByLabel(fr ? 'Titre' : 'Title', { exact: true }).fill(title);
    const url = picker.getByLabel(fr ? 'Adresse web' : 'Web address');
    await url.fill('https://private:password@example.invalid/');
    await submit.click();
    await picker.getByRole('alert').waitFor();
    assert.equal(writes.length, 0);
    await url.fill(address);
    await picker.locator('[name=date]').fill('2026-12-30');
    await picker.locator('[name=author]').fill('Meadow County');
    await picker.locator('[name=publication]').fill('County archives');
    await picker.getByLabel(fr ? 'Page ou référence' : 'Page or locator').fill('Staff, 1932');
    assert.equal(await picker.getByRole('alert').count(), 0);
    await shot('form');
    assert(await picker.evaluate(el => [el, ...el.querySelectorAll('form, fieldset')].every(n => n.scrollWidth <= n.clientWidth + 1)));
    await submit.click();
    if (!count) {
      await picker.getByText('Source saved to this tree.').waitFor();
      await picker.getByText('Citation not added. Try again.').waitFor();
      await shot('retry');
      await button(picker, 'Add citation').click();
    }
    await picker.waitFor({ state: 'detached' });
    await page.getByText(title + ' · Staff, 1932', { exact: true }).waitFor();
    if (count === 31) assert.equal(await draft.inputValue(), 'Unsaved event notes');
    assert.deepEqual(writes.map(w => w.op), count ? ['CreateSource', 'CreateCitation'] :
      ['CreateSource', 'CreateCitation', 'CreateCitation']);
    assert.equal(writes[0].input.notes, 'URL ' + address + '\n' + (fr ? 'Consulté le ' : 'Accessed ') + '2026-12-30');
    assert.equal(writes[1].input.page, 'Staff, 1932');
    assert.equal(writes[0].input.treeId, 'sample');
    await trigger.click();
    await picker.getByRole('searchbox').fill(title);
    await results.first().click();
    await picker.getByLabel(fr ? 'Page ou référence' : 'Page or locator').fill('Staff, 1932');
    assert(await button(picker, fr ? 'Ajouter la citation' : 'Add citation').isDisabled());
    await picker.getByLabel(fr ? 'Page ou référence' : 'Page or locator').press('Escape');
    await picker.waitFor({ state: 'detached' });
    assert(await trigger.evaluate(el => document.activeElement === el));
    assert.deepEqual(errors, []);
    console.log(width + ': in-place source creation, web reference, retry and duplicate protection passed');
  } catch (error) {
    await shot('failure');
    throw error;
  } finally {
    await browser.close();
    await new Promise(resolve => server.close(resolve));
  }
}
(async () => {
  await cite(chromium, 1368, 31);
  await cite(webkit, 390, 30, true);
  await cite(webkit, 320, 0);
  await run(chromium, 1368, false, false);
  await run(webkit, 390, true, true);
  await run(webkit, 320, false, true);
})().catch(error => { console.error(error); process.exitCode = 1; });
