// Browser regression for a blended family. Only fictional, in-memory requests
// are served, including a write that succeeds just before the connection drops.
const assert = require('node:assert/strict');
const path = require('node:path');
const { chromium, webkit } = require('playwright');
const { makeTree } = require('../preview/meadow.cjs');
const { previewData } = require('../preview/records.cjs');
const { previewDist } = require('../preview/server.cjs');
const dist = previewDist(process.argv[2]);
const chromeOptions = process.env.HERITAGE_CHROMIUM === 'chrome' ? { channel: 'chrome' } : {};
const origin = 'https://heritage.invalid';
const button = (host, name) => host.getByRole('button', { name, exact: true });
const select = (host, name) => host.getByRole('combobox', { name, exact: true });

async function exercise(browser, fr) {
  const page = await browser.newPage({ locale: fr ? 'fr-CA' : 'en-CA', reducedMotion: 'reduce',
    viewport: fr ? { width: 320, height: 568 } : { width: 1360, height: 860 }, hasTouch: fr,
    colorScheme: fr ? 'dark' : 'light' });
  const tree = makeTree(false);
  const records = previewData(false, [tree]);
  const primary = tree.unions.find(u => u.id === 'children');
  const second = { __typename: 'Union', id: 'second', partners: ['a', 'n'], type: 'PARTNERSHIP', notes: null,
    children: [{ __typename: 'ChildInUnion', personId: 'z', pedigree: 'BIRTH' }], events: [] };
  tree.unions.push(second);
  const original = structuredClone(primary);
  const total = tree.persons.length;
  const writes = [], errors = [];
  page.setDefaultTimeout(6000);
  page.on('pageerror', error => errors.push(error.message));
  await page.route('**/*', async route => {
    const request = route.request();
    const url = new URL(request.url());
    if (url.origin !== origin) return route.abort();
    if (url.pathname === '/api/auth/status') return route.fulfill({ json: { setupRequired: false, passkeysEnabled: false } });
    if (url.pathname === '/api/auth/me') return route.fulfill({ json: {
      id: 'owner', role: 'ADMIN', email: 'owner@example.invalid', displayName: 'Example',
    } });
    if (url.pathname === '/graphql') {
      const query = request.postDataJSON();
      const result = records.request(query);
      if (query.query.startsWith('mutation ')) {
        writes.push(query);
        if (writes.length === 1 && result.data) return route.abort('connectionfailed');
      }
      if (!result.data) errors.push([query.operationName, result.message]);
      return route.fulfill({ status: result.status ?? 200, json: { data: result.data } });
    }
    if (url.pathname === '/trees/sample') return route.fulfill({ path: path.join(dist, 'index.html') });
    if (/^\/assets\/[\w.-]+$/.test(url.pathname)) return route.fulfill({ path: path.join(dist, url.pathname) });
    return route.fulfill({ status: 404 });
  });
  await page.goto(origin + '/trees/sample');
  const panel = page.locator('aside:not([inert])');
  const editor = panel.locator('.relative-editor');
  const dialog = panel.locator('dialog.family-review[open]');
  const edit = panel.locator('.record-edit');
  const fits = async element => assert(await element.evaluate(box =>
    box.clientWidth > 0 && box.scrollWidth <= box.clientWidth + 1 &&
    [...box.querySelectorAll('select, input, button')].every(control => {
      const rect = control.getBoundingClientRect();
      return rect.height >= 44 && rect.left >= -1 && rect.right <= innerWidth + 1;
    })), 'Form or touch controls exceed the available width');
  const shot = async label => {
    if (process.env.RELATIVE_SHOTS)
      await page.screenshot({ path: path.join(process.env.RELATIVE_SHOTS, (fr ? 'mobile-' : 'desktop-') + label + '.png') });
  };
  await button(page, fr ? 'Profil' : 'Profile').click();
  await edit.click();
  await button(panel, fr ? 'Enfant' : 'Child').click();
  const group = select(editor, fr ? 'Famille' : 'Family group');
  const relation = select(editor, fr ? 'Filiation' : 'Relationship');
  const save = button(editor, fr ? 'Enregistrer le lien' : 'Save relationship');
  assert.equal(await group.inputValue(), '');
  assert.equal(await relation.inputValue(), '');
  await button(editor, fr ? 'Non-binaire' : 'Non-binary').click();
  await editor.getByLabel(fr ? 'Prénoms du proche' : 'Relative’s first names').fill('Rowan');
  assert(await save.isDisabled());
  await relation.selectOption('ADOPTED');
  assert(await save.isDisabled(), 'A second union must never select the first couple automatically');
  await group.selectOption(second.id);
  await editor.getByText(/Emery Alone.*Bea Hawthorne/).last().waitFor();
  await fits(editor);
  await shot('group');
  assert.equal(writes.length, 0);
  await save.click();
  const retry = button(editor, fr ? 'Réessayer le lien' : 'Retry relationship');
  await retry.waitFor();
  assert.equal(tree.persons.length, total + 1);
  assert(await group.isDisabled());
  await retry.click();
  await panel.locator('.record-profile').waitFor();
  assert.equal(await panel.locator('h2').innerText(), 'Rowan');
  assert.equal(writes.length, 2);
  assert.deepEqual(writes[0], writes[1]);
  assert.equal(tree.persons.length, total + 1);
  const rowan = tree.persons.find(p => p.firstName === 'Rowan');
  assert.equal(rowan.sex, 'NON_BINARY');
  assert.equal(second.children.find(c => c.personId === rowan.id).pedigree, 'ADOPTED');
  assert.deepEqual(primary, original);
  await edit.click();
  const remove = panel.getByRole('button', { name: fr ? /^Retirer Arlo Reed/ : /^Remove Arlo Reed/ });
  await remove.click();
  await dialog.waitFor();
  await fits(dialog);
  await shot('review');
  const cancel = button(dialog, fr ? 'Annuler' : 'Cancel');
  assert(await cancel.evaluate(el => document.activeElement === el));
  for (const name of ['Rowan', 'Arlo Reed', 'Emery Alone', 'Bea Hawthorne']) assert((await dialog.innerText()).includes(name));
  await page.keyboard.press('Escape');
  await dialog.waitFor({ state: 'detached' });
  assert.equal(writes.length, 2);
  assert.equal(second.children.length, 2);
  await remove.click();
  await button(dialog, fr ? 'Retirer ce parent' : 'Remove parent').click();
  await remove.waitFor({ state: 'detached' });
  assert.equal(writes.length, 3);
  assert.equal(writes[2].operationName, 'ReviseFamily');
  assert.deepEqual(second.partners, ['a', 'n']);
  assert.deepEqual(second.children.map(c => c.personId), ['z']);
  const split = tree.unions.find(u => u.children.some(c => c.personId === rowan.id));
  assert.deepEqual(split.partners, ['n']);
  assert.equal(split.children[0].pedigree, 'ADOPTED');
  assert.deepEqual(primary, original);
  assert.deepEqual(errors, []);
  console.log(fr ? 'French mobile WebKit' : 'English desktop Chromium',
    'second family, required relationship, retry, review and child-only correction passed');
  await page.close();
}

(async () => {
  for (const engine of [chromium, webkit]) {
    const browser = await engine.launch(engine === chromium ? chromeOptions : {});
    try { await exercise(browser, engine === webkit); } finally { await browser.close(); }
  }
})().catch(error => { console.error(error.stack); process.exitCode = 1; });
