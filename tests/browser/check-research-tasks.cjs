// Use only the loopback preview with fictional records.
const { chromium, webkit } = require('playwright');
const { once } = require('node:events');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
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
    const errors = [], loads = [], posts = [], searches = [];
    page.on('pageerror', e => errors.push(e.message));
    await page.route('**/*', route => {
      const req = route.request(), url = new URL(req.url());
      if (url.origin !== base) { errors.push('Offsite request'); return route.abort(); }
      if (url.pathname.endsWith('/tasks/search')) {
        searches.push(req.postDataJSON().term);
        assert(!req.url().toLowerCase().includes('register'));
      }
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
    const due = desk.getByLabel(fr ? 'Échéance (facultative)' : 'Due date (optional)');
    await due.fill('2024-02-29');
    const notes = label(fr ? 'Notes partagées' : 'Shared notes');
    await notes.fill('Reed, Read and Reid');
    await notes.blur();
    await capture('date');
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
    assert.equal(posts[0].dueDate, '2024-02-29');
    assert.match(await desk.locator('time[data-overdue]').innerText(), /29/);
    assert(!JSON.stringify(posts[0]).includes('PRIVATE TEXT'));
    await capture('saved');
    await button(fr ? 'Journal privé (1)' : 'Private log (1)').click();
    assert.equal(await desk.locator('textarea').inputValue(), 'PRIVATE TEXT 382');
    await show();
    await tasks.click();
    await edit.waitFor();
    await desk.getByText(question).waitFor();
    await desk.getByRole('article').getByText(fr ? 'Aucun acte trouvé' : 'No record found').waitFor();
    await label(fr ? 'Portée' : 'Scope').selectOption('mine');
    await label(fr ? 'État' : 'Status').selectOption('DONE');
    await button(fr ? 'Effacer les filtres' : 'Clear filters').click();
    const outcome = label(fr ? 'Résultat' : 'Research outcome');
    const sort = label(fr ? 'Trier les tâches' : 'Sort tasks');
    await outcome.selectOption('NEGATIVE');
    await sort.selectOption('due');
    await label(fr ? 'État' : 'Status').selectOption('OVERDUE');
    await desk.locator('time[data-overdue]').waitFor();
    await capture('overdue');
    await label(fr ? 'État' : 'Status').selectOption('');
    await sort.selectOption('oldest');
    await edit.click();
    assert.equal(await due.inputValue(), '2024-02-29');
    assert.equal(await notes.inputValue(), 'Reed, Read and Reid');
    await label(fr ? 'État' : 'Status').selectOption('ACTIVE');
    await save.click();
    await edit.waitFor();
    await desk.getByRole('article').getByText(fr ? 'En cours' : 'In progress').waitFor();
    assert.equal(posts[1].version, 1);
    assert.equal(await outcome.inputValue(), 'NEGATIVE');
    assert.equal(await sort.inputValue(), 'oldest');
    const back = button(fr ? 'Retour aux tâches' : 'Back to tasks', page);
    const event = desk.locator('[data-action=event]').first();
    const person = desk.locator('[data-action=profile]').first();
    await person.click();
    await back.click();
    await person.waitFor();
    assert(await person.evaluate(el => el === document.activeElement));
    await event.click();
    await page.locator('.record-event[aria-current=true]').waitFor();
    await page.goBack();
    await event.waitFor();
    assert(await event.evaluate(el => el === document.activeElement));
    assert.equal(await sort.inputValue(), 'oldest');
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
    const add = async (id, patch) => {
      const result = await page.request.post(base + '/api/trees/sample/tasks',
        { data: { ...posts[0], id, ...patch }, headers: { origin: base } });
      assert.equal(result.status(), 201);
    };
    await add('family', { question: fr ? 'Confirmer la date du mariage' : 'Confirm the marriage date',
      dueDate: '2032-12-15', personId: 'h', eventId: 'marriage-ancestors', outcome: 'CONFLICT', status: 'BLOCKED',
      notes: fr ? 'Comparer le registre et l’album de famille.' : 'Compare the register with the family album.' });
    await outcome.selectOption('CONFLICT');
    await desk.getByRole('article').filter({ hasText: '1956' }).waitFor();
    await capture('family-event');
    await event.click();
    await page.locator('.record-event[aria-current=true]').filter({ hasText: 'Page 207' }).waitFor();
    await back.click();
    await event.waitFor();
    assert.equal(await outcome.inputValue(), 'CONFLICT');
    assert(await event.evaluate(el => el === document.activeElement));
    assert(!JSON.stringify(await page.evaluate(() => history.state)).includes('marriage-ancestors'));

    for (let i = 0; i < 26; i++) await add('line' + i, {
      question: 'Register ' + i, status: i === 0 ? 'DONE' : 'OPEN', outcome: 'CONFLICT', notes: ' =5+5',
      reference: 'A, "B"\nC', collection: '@Sheet' });
    await sort.selectOption('');
    await button(fr ? 'Suivant' : 'Next').waitFor();
    await sort.selectOption('oldest');
    await desk.getByRole('article').first().getByText(/1956/).waitFor();
    await button(fr ? 'Suivant' : 'Next').click();
    await desk.getByRole('article').last().getByText('Register 0', {exact:true}).waitFor();
    const file = page.waitForEvent('download');
    await button(fr ? 'Exporter en CSV' : 'Export CSV').click();
    const csv = await file;
    const contents = await fs.readFile(await csv.path(), 'utf8');
    await csv.delete();
    assert.equal(contents.split('\r\n').length, 29, 'Export did not include all 27 matching tasks');
    assert(!contents.includes('Later save') && !contents.includes('PRIVATE TEXT'));
    assert(contents.includes('"\u0027 =5+5"') && contents.includes('"\u0027@Sheet"'));
    assert(contents.includes('"A, ""B""\nC"'));
    assert(contents.includes('1956') && contents.includes('Register 25'));
    assert(contents.includes('2032-12-15'));
    assert.equal(await desk.getByRole('article').last().locator('time[data-overdue]').count(), 0);
    await sort.selectOption('due');
    await desk.getByRole('article').first().getByText('Register 1', {exact:true}).waitFor();
    const term = desk.getByRole('searchbox');
    await term.fill('Register 25');
    await desk.getByRole('article').first().getByText('Register 25', {exact:true}).waitFor();
    assert.equal(await desk.getByRole('article').count(), 1);
    assert.deepEqual(searches, ['Register 25']);
    await term.fill('August ' + (fr ? 'album' : 'ALBUM'));
    await desk.getByRole('article').first().getByText(/1956/).waitFor();
    await term.blur();
    await capture('shared-search');
    await event.click();
    await page.locator('.record-event[aria-current=true]').filter({ hasText: 'Page 207' }).waitFor();
    await back.click();
    await event.waitFor();
    assert.equal(await term.inputValue(), searches.at(-1));
    assert(!JSON.stringify(await page.evaluate(() => [localStorage, sessionStorage, history.state])).includes('August'));
    const found = page.waitForEvent('download');
    await button(fr ? 'Exporter en CSV' : 'Export CSV').click();
    const hit = await found;
    const single = await fs.readFile(await hit.path(), 'utf8');
    assert(single.includes('1956') && !single.includes('Register 25'));
    await hit.delete();
    await term.fill('%');
    await button(fr ? 'Effacer les filtres' : 'Clear filters').click();
    assert.equal(await term.inputValue(), '');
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
