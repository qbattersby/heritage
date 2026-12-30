// Use only the loopback preview with fictional records.
const { chromium, webkit } = require('playwright');
const { once } = require('node:events');
const assert = require('node:assert/strict');
const { createPreview, previewDist } = require('../preview/server.cjs');
const dist = previewDist(process.argv[2]);

async function exercise(engine, width, fr) {
  const server = createPreview({ dist });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const base = 'http://127.0.0.1:' + server.address().port;
  const browser = await engine.launch();
  try {
    const page = await browser.newPage({ viewport: { width, height: 850 }, hasTouch: width < 600,
      reducedMotion: 'reduce', locale: fr ? 'fr-CA' : 'en-CA', serviceWorkers: 'block' });
    if (fr) await page.addInitScript(() => localStorage.setItem('heirloom-theme', 'dark'));
    page.setDefaultTimeout(5000);
    const errors = [], loads = [], posts = [];
    page.on('pageerror', e => errors.push(e.message));
    await page.route('**/*', route => {
      const req = route.request(), url = new URL(req.url());
      if (url.origin !== base) { errors.push('Offsite request'); return route.abort(); }
      if (/ResearchTasks-|\/tasks$/.test(url.pathname)) loads.push(url.pathname);
      if (req.method() === 'POST' && url.pathname.endsWith('/tasks')) posts.push(req.postDataJSON());
      return route.continue();
    });
    const desk = page.locator('.research-desk');
    const button = (name, root = desk) => root.getByRole('button', { name, exact: true });
    const label = name => desk.getByRole("combobox", { name, exact: true }).or(desk.getByRole("textbox", { name, exact: true }));
    const show = async () => {
      await page.goto(base + '/trees/sample');
      await page.locator('.family-close').waitFor();
      await button(fr ? 'Profil' : 'Profile', page.locator('.family-current')).click();
      await button(fr ? 'Recherche' : 'Research', page.locator('.profile-page')).click();
      await desk.locator('article').first().waitFor();
    };
    const tasks = button(fr ? 'Tâches' : 'Tasks');
    const save = button(fr ? 'Enregistrer la tâche' : 'Save task');
    const edit = button(fr ? 'Modifier la tâche' : 'Edit task');
    const capture = async name => {
      assert(await desk.evaluate(el => [el, ...el.querySelectorAll('.desk-content, article, fieldset, .task-grid')].every(node =>
        node.scrollWidth <= node.clientWidth + 1)), 'Research content is clipped');
      if (process.env.DESK_SHOTS) await page.screenshot({ path: process.env.DESK_SHOTS + '/' + width + '-' + name + '.png' });
    };
    await show();
    await desk.locator('article select').first().selectOption('found');
    await desk.locator('textarea').first().fill('PRIVATE TEXT 382');
    assert.deepEqual(loads, []);
    await capture('suggestions');
    const sharedAction = fr ? 'Tâche partagée' : 'Shared task';
    await button(sharedAction).first().click();
    await desk.locator('form input').first().waitFor();
    assert.equal(await desk.locator('form textarea').inputValue(), '');
    assert(await label(fr ? 'Collection ou dépôt' : 'Collection or repository').inputValue());
    assert.equal(posts.length, 0);
    await button(fr ? 'Annuler' : 'Cancel').click();
    await button(fr ? 'Répertoire' : 'Directory').click();
    await button(sharedAction).first().waitFor();
    await tasks.press('Enter');
    await desk.locator('.desk-empty').waitFor();
    assert(await desk.locator('.desk-heading button:last-child svg').isVisible(), 'Close icon missing');
    await capture('empty');
    await button(fr ? 'Nouvelle tâche' : 'New task').click();
    await desk.locator('form input').first().waitFor();
    assert(await desk.locator('form input').first().evaluate(el => el === document.activeElement));
    assert(await save.isDisabled());
    const question = fr ? 'Quelle est la date de naissance exacte ?' : 'When was Arlo born?';
    await label(fr ? 'Question de recherche' : 'Research question').fill(question);
    await label(fr ? 'Événement' : 'Event').selectOption({ index: 1 });
    await label(fr ? 'Priorité' : 'Priority').selectOption('HIGH');
    await label(fr ? 'Responsable' : 'Assigned to').selectOption('mine');
    await label(fr ? 'Collection ou dépôt' : 'Collection or repository').fill('Kingston register');
    await label(fr ? 'Cote, page ou lien' : 'Reference, page or link').fill('1978–83, folio 26');
    await label(fr ? 'Résultat' : 'Research outcome').selectOption('NEGATIVE');
    const notes = label(fr ? 'Notes partagées' : 'Shared notes');
    await notes.fill('Reed, Read and Reid');
    await desk.locator('.desk-content').evaluate(el => { el.scrollTop = 0; });
    await capture('edit');
    await page.goBack();
    await desk.waitFor({ state: 'hidden' });
    await button(fr ? 'Recherche' : 'Research', page.locator('.profile-page')).click();
    await tasks.click();
    await desk.getByText(/Draft recovered|Brouillon récupéré/).waitFor();
    assert.equal(await notes.inputValue(), 'Reed, Read and Reid');
    assert.equal(posts.length, 0);
    assert(!await page.evaluate(() => JSON.stringify([sessionStorage, localStorage]).includes('Reed, Read')));
    await save.click();
    await edit.waitFor();
    assert.equal(posts.length, 1);
    assert(posts[0].eventId);
    assert(!JSON.stringify(posts[0]).includes('PRIVATE TEXT'));
    await capture('saved');
    await button(fr ? 'Journal privé (1)' : 'Private log (1)').click();
    assert.equal(await desk.locator('textarea').inputValue(), 'PRIVATE TEXT 382');
    await show();
    await tasks.click();
    await edit.waitFor();
    await desk.getByText(question).waitFor();
    await desk.getByText(fr ? 'Aucun acte trouvé' : 'No record found').waitFor();
    await label(fr ? 'Portée' : 'Scope').selectOption('mine');
    await label(fr ? 'État' : 'Status').selectOption('DONE');
    await button(fr ? 'Effacer les filtres' : 'Clear filters').click();
    await edit.click();
    assert.equal(await notes.inputValue(), 'Reed, Read and Reid');
    await label(fr ? 'État' : 'Status').selectOption('ACTIVE');
    await save.click();
    await edit.waitFor();
    await desk.getByRole('article').getByText(fr ? 'En cours' : 'In progress').waitFor();
    assert.equal(posts[1].version, 1);
    await edit.click();
    await notes.fill('Unsubmitted change');
    const race = await page.request.post(base + '/api/trees/sample/tasks',
      { data: { ...posts[1], version: 2, notes: 'Later save' }, headers: { origin: base } });
    assert.equal(race.status(), 201);
    await save.click();
    await desk.getByRole('alert').waitFor();
    assert.equal(await notes.inputValue(), 'Unsubmitted change');
    page.once('dialog', prompt => prompt.dismiss());
    await page.keyboard.press('Escape');
    assert(await notes.isVisible());
    page.once('dialog', prompt => prompt.accept());
    await button(fr ? 'Annuler' : 'Cancel').click();
    await desk.getByText('Later save').waitFor();
    await page.keyboard.press('Escape');
    await desk.waitFor({ state: 'hidden' });
    assert.deepEqual(errors, []);
    console.log(engine.name(), width, fr ? 'French dark' : 'English light', 'research tasks passed');
  } finally {
    await browser.close();
    server.close();
  }
}

(async () => {
  await exercise(chromium, 1440, false);
  await exercise(webkit, 390, true);
  await exercise(chromium, 320, false);
})().catch(error => { console.error(error); process.exitCode = 1; });
