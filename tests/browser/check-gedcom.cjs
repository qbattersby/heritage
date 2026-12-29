// Run with node tests/browser/check-gedcom.cjs [compiled-client-directory].
// Import responses are mocked in a disposable preview. No research data is used.
const assert = require('node:assert/strict');
const { once } = require('node:events');
const { chromium, webkit } = require('playwright');
const { createPreview, previewDist } = require('../preview/server.cjs');

const dist = previewDist(process.argv[2]);
const filename = 'fictional-family.ged';
const gedcom = [
  '0 HEAD', '1 GEDC', '2 VERS 5.5.1', '1 CHAR UTF-8',
  '0 @I1@ INDI', '1 NAME Fictional /Morgan/', '1 SEX F', '1 BIRT', '2 SOUR @S1@',
  '0 @S1@ SOUR', '1 TITL Example Register', '0 TRLR', '',
].join('\n');
const button = (host, name) => host.getByRole('button', { name, exact: true });

async function check(browser, base, scenario) {
  const fr = scenario === 'retry' || scenario === 'sex-fr';
  const sexProblem = scenario.startsWith('sex-');
  const firstFile = sexProblem ? gedcom.replace('1 SEX F', '1 SEX Z') : gedcom;
  const context = await browser.newContext({
    locale: fr ? 'fr-CA' : 'en-CA', viewport: { width: fr ? 390 : 1368, height: 844 },
    serviceWorkers: 'block', reducedMotion: 'reduce',
  });
  context.setDefaultTimeout(7000);
  const uploads = [], errors = [];
  let populated = scenario === 'filled';
  context.on('weberror', error => errors.push(error.error().message));
  await context.route('**/*', async route => {
    const request = route.request();
    const { origin, pathname } = new URL(request.url());
    if (origin !== base) {
      errors.push(`Unexpected request to ${origin}`);
      return route.abort();
    }
    if (request.method() !== 'POST') return route.continue();
    if (pathname === '/api/trees/sample/gedcom/import' && scenario !== 'filled') {
      uploads.push({ type: request.headers()['content-type'], text: request.postData() });
      if (scenario === 'conflict') return route.fulfill({ status: 409, json: { code: 'GEDCOM_TREE_NOT_EMPTY' } });
      if (uploads.length === 1) {
        const reason = sexProblem ? 'SEX_UNSUPPORTED' : 'REFERENCE';
        return route.fulfill({ status: 400, json: { code: 'GEDCOM_INVALID', reason, line: sexProblem ? 7 : 9 } });
      }
      populated = true;
      return route.fulfill({ status: 201, json: { persons: 1, unions: 0, sources: 1, citations: 1 } });
    }
    if (pathname === '/graphql') {
      const { operationName, query } = request.postDataJSON();
      if (/^\s*query\b/.test(query)) {
        if (operationName !== 'TreeCanvas' || scenario === 'filled') return route.continue();
        const response = await route.fetch({ maxRedirects: 0 });
        const json = await response.json();
        const { tree } = json.data;
        tree.mySelfPersonId = null;
        tree.unions = [];
        tree.persons = populated ? [{ ...tree.persons[0], firstName: 'Fictional', lastName: 'Morgan', photoMediaId: null }] : [];
        return route.fulfill({ response, json });
      }
    }
    errors.push(`Unexpected write to ${pathname}`);
    return route.abort();
  });

  try {
    const page = await context.newPage();
    const menu = button(page, fr ? 'Menu de l’arbre' : 'Tree menu');
    const importButton = button(page, fr ? 'Importer un fichier GEDCOM' : 'Import a GEDCOM file');
    const confirmation = page.getByRole('dialog').filter({
      hasText: fr ? 'Confirmer l’importation GEDCOM' : 'Confirm GEDCOM import',
    });
    const cancel = button(confirmation, fr ? 'Annuler' : 'Cancel');
    const confirm = button(confirmation, fr ? 'Importer' : 'Import');
    const hint = 'GEDCOM import requires an empty tree. Create a new empty tree to import your file.';
    const notice = text => page.locator('.ant-message').getByText(text, { exact: true });

    async function chooseFile(text = firstFile) {
      await menu.click();
      const [chooser] = await Promise.all([page.waitForEvent('filechooser'), importButton.click()]);
      await chooser.setFiles({ name: filename, mimeType: 'text/plain', buffer: Buffer.from(text) });
      await confirmation.getByText(filename, { exact: false }).waitFor();
      await cancel.waitFor();
      await confirmation.locator('button:focus').filter({ hasText: fr ? 'Annuler' : 'Cancel' }).waitFor();
      // WebKit focuses Cancel at the start of the modal's entrance.
      // Wait until the visible buttons settle before using the pointer.
      await confirmation.evaluate(async dialog => {
        await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
        await Promise.allSettled(dialog.getAnimations({ subtree: true })
          .filter(animation => Number.isFinite(animation.effect?.getComputedTiming().endTime))
          .map(animation => animation.finished));
      });
    }

    await page.goto(base + '/trees/sample');
    if (scenario === 'filled') {
      await menu.click();
      await importButton.waitFor();
      assert(await importButton.isDisabled(), 'a populated tree offered to import');
      await page.getByText(hint, { exact: true }).waitFor();
      assert.equal(await page.getByRole('link', { name: 'Export GEDCOM (.ged)' }).getAttribute('href'), '/api/trees/sample/gedcom');
      assert.deepEqual(uploads, []);
      await button(page, 'Add a person').click();
      const form = page.getByRole('dialog', { name: 'Add a person', exact: true });
      const create = button(form, 'Create');
      await create.waitFor();
      assert.equal(await button(form, 'Unknown').getAttribute('aria-pressed'), 'true');
      assert.equal(await button(form, 'Male').getAttribute('aria-pressed'), 'false');
      assert.equal(await create.isEnabled(), true);
    } else {
      await chooseFile();
      assert.deepEqual(uploads, [], 'selecting a file submitted it without confirmation');
      await cancel.click();
      await confirmation.waitFor({ state: 'detached' });
      assert.deepEqual(uploads, [], 'cancelling submitted the file');
      await chooseFile();
      await confirm.click();
      if (scenario === 'conflict') {
        await notice(hint).waitFor();
        await menu.click();
        assert(await importButton.isDisabled(), 'the browser offered a retry after the server reported existing records');
      } else {
        if (sexProblem) {
          await notice(fr
            ? 'Fichier GEDCOM invalide à la ligne 7. Le champ SEX doit utiliser M, F, X ou U.'
            : 'Invalid GEDCOM at line 7. The SEX field must use M, F, X or U.').waitFor();
        } else {
          await notice('Fichier GEDCOM invalide à la ligne 9. Un identifiant ou une référence de fiche est manquant ou invalide.').waitFor();
        }
        await confirmation.waitFor({ state: 'detached' });
        await chooseFile(gedcom);
        assert.equal(uploads.length, 1);
        await confirm.click();
        await notice(fr
          ? 'Importation terminée. 1 personne, 0 famille, 1 source et 1 citation.'
          : 'Import complete. 1 person, 0 families, 1 source and 1 citation.').waitFor();
        await page.locator('.person-heading strong').filter({ hasText: 'Fictional Morgan' }).waitFor();
        await menu.click();
        assert(await importButton.isDisabled(), 'the imported tree offered a second import');
      }
      assert.deepEqual(uploads, (scenario === 'conflict' ? [firstFile] : [firstFile, gedcom])
        .map(text => ({ type: 'text/plain; charset=utf-8', text })));
    }
    assert.deepEqual(errors, []);
  } finally {
    await context.close();
  }
}

(async () => {
  const server = createPreview({ dist });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    for (const engine of [chromium, webkit]) {
      const browser = await engine.launch(engine === chromium && process.env.HERITAGE_CHROMIUM === 'chrome'
        ? { channel: 'chrome' } : {});
      try {
        for (const scenario of ['filled', 'conflict', 'retry', 'sex-fr', 'sex-en']) await check(browser, base, scenario);
        console.log(engine.name(), 'GEDCOM confirmation, empty-tree restriction, validation, and refresh passed');
      } finally {
        await browser.close();
      }
    }
  } finally {
    await new Promise(resolve => server.close(resolve));
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
