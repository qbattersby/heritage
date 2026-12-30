// Fictional records only. Replace clipboard access so the host's clipboard is untouched.
const assert = require('node:assert/strict');
const { once } = require('node:events');
const { chromium, webkit } = require('playwright');
const { createPreview, previewDist } = require('../preview/server.cjs');
const dist = previewDist(process.argv[2]);
const button = (host, name) => host.getByRole('button', { name, exact: true });
async function run(engine, width, fr) {
  const server = createPreview({ dist });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const base = 'http://127.0.0.1:' + server.address().port;
  const browser = await engine.launch();
  const context = await browser.newContext({ locale: fr ? 'fr-CA' : 'en-CA', hasTouch: width < 600,
    serviceWorkers: 'block', viewport: { width, height: 900 }, reducedMotion: 'reduce' });
  context.setDefaultTimeout(5000);
  const errors = [], calls = [], reports = [];
  context.on('weberror', event => errors.push(event.error().message));
  await context.route('**/*', route => {
    const request = route.request(), url = new URL(request.url());
    if (url.origin !== base) { errors.push(url.origin); return route.abort(); }
    if (/RecordReport|\/sheet$/.test(url.pathname)) reports.push(url.pathname);
    if (url.pathname === '/graphql') calls.push(request.postDataJSON().operationName);
    return route.continue();
  });
  const page = await context.newPage();
  const capture = async title => {
    if (process.env.PROFILE_SHOTS) await page.screenshot({ path: process.env.PROFILE_SHOTS + '/' + width + '-' + title + '.png' });
  };
  try {
    await page.addInitScript(dark => {
      if (dark) localStorage.setItem('heirloom-theme', 'dark');
      Object.defineProperty(navigator, 'clipboard', { value: { async writeText(text) {
        if (window.deny) throw new Error('Clipboard blocked');
        window.copied = text;
      } } });
    }, fr);
    await page.goto(base + '/trees/sample');
    await page.locator('.family-close').waitFor();
    await button(page, fr ? 'Rechercher' : 'Find person').click();
    const search = page.getByRole('searchbox');
    await search.fill('August 1930');
    await search.press('Enter');
    await page.locator('.person-heading strong').filter({ hasText: 'August' }).waitFor();
    await button(page.locator('.family-current'), fr ? 'Profil' : 'Profile').click();
    const profile = page.locator('.profile-page');
    await profile.locator('.record-citation').first().filter({ hasText: /Notes/ }).waitFor();
    const launch = button(profile, fr ? 'Options · Copier et imprimer' : 'More · Copy and print');
    const menu = page.locator('dialog.output-menu');
    const details = button(menu, fr ? 'Copier les détails de la personne' : 'Copy person details');
    const cite = button(profile, (fr ? 'Copier la citation' : 'Copy citation') + ' · Meadow register');
    const fits = () => profile.evaluate(node => [node, ...node.querySelectorAll('.record-actions, .reference-row, dialog[open]')]
      .every(el => el.scrollWidth <= el.clientWidth + 1));
    assert(await fits());
    await capture('profile');
    const before = [...calls];
    await launch.press('Enter');
    await menu.waitFor();
    await capture('menu');
    await details.press('Enter');
    const summary = await page.evaluate(() => window.copied);
    assert.match(summary, /^August Reed/);
    assert.match(summary, /14 MAR 1930.*\[1\]/);
    assert.match(summary, /Letterpress operator.*1959/);
    assert.match(summary, /\[1\] A\. March, registrar · Meadow register/);
    assert.doesNotMatch(summary, /rue des Épreuves|The entry names|the print shop|Compare the two|arranged by date/i);
    await profile.locator('.record-citation').first().click();
    await profile.getByText('Meadow municipal archive', { exact: true }).waitFor();
    await capture('citation');
    await cite.click();
    const source = await page.evaluate(() => window.copied);
    assert.equal(source, 'A. March, registrar · Meadow register · Births and marriages, 1925–1958 · Meadow municipal archive · Page 12, line 9 · ' +
      (fr ? 'Fiabilité' : 'Reliability') + ' 3/3');
    await page.evaluate(() => { window.deny = true; });
    await launch.click();
    await details.click();
    const manual = page.locator('dialog.record-copy-dialog');
    await manual.waitFor();
    assert.equal(await manual.locator('textarea').inputValue(), summary);
    assert(await manual.locator('textarea').evaluate(el => el.selectionStart === 0 && el.selectionEnd === el.value.length));
    assert(await fits());
    await capture('manual');
    await page.keyboard.press('Escape');
    await manual.waitFor({ state: 'hidden' });
    assert(await launch.evaluate(el => el === document.activeElement));
    assert.deepEqual(calls, before);
    assert.deepEqual(reports, []);
    const preview = page.locator('dialog.report-view');
    const paper = preview.locator('.genealogy-paper');
    const save = async name => {
      assert(await paper.evaluate(el => [el, ...el.querySelectorAll('.paper-event, header, section')]
        .every(n => n.scrollWidth <= n.clientWidth + 1)));
      assert.doesNotMatch(await paper.innerText(), /rue des Épreuves|The entry names|Compare the two|arranged by date/i);
      await capture(name);
      if (engine === chromium) {
        await page.emulateMedia({ media: 'print' });
        assert(!await profile.isVisible());
        assert(await page.locator('.paper-output').isVisible());
        const path = process.env.PROFILE_SHOTS && process.env.PROFILE_SHOTS + '/' + name + '.pdf';
        const pdf = await page.pdf({ path, format: 'Letter' });
        assert(pdf.length > 5000);
        await page.emulateMedia({ media: 'screen' });
      }
    };
    await launch.click();
    await button(menu, fr ? 'Imprimer la fiche individuelle' : 'Print individual profile').click();
    await paper.waitFor();
    assert.match(await paper.innerText(), /Page 12, line 9/);
    assert.match(await paper.innerText(), /Letterpress operator/);
    assert.equal(reports.filter(path => path.endsWith('/sheet')).length, 0);
    await save('individual');
    await page.keyboard.press('Escape');
    await preview.waitFor({ state: 'hidden' });
    await launch.click();
    await button(menu, fr ? 'Imprimer la fiche familiale' : 'Print family group sheet').click();
    await paper.waitFor();
    assert.match(await paper.innerText(), /August Reed & Émilie Porter/);
    assert.match(await paper.innerText(), /Page 207, line 14/);
    assert.match(await paper.innerText(), /Page 36, line 2/);
    assert.equal(reports.filter(path => path.endsWith('/sheet')).length, 1);
    await save('family');
    await preview.locator('select').selectOption('reed');
    await paper.locator('h2').filter({ hasText: 'Ellis Reed' }).waitFor();
    assert.doesNotMatch(await paper.innerText(), /Page 207, line 14/);
    await button(preview, fr ? 'Fermer' : 'Close').click();
    await preview.waitFor({ state: 'hidden' });
    assert(await launch.evaluate(el => el === document.activeElement));
    assert.deepEqual(calls, before);
    assert.deepEqual(errors, []);
    console.log(width + ': cited profile, formatted citation, privacy, clipboard fallback and print sheets passed');
  } catch (error) {
    await capture('error');
    throw error;
  } finally {
    await browser.close();
    await new Promise(resolve => server.close(resolve));
  }
}
(async () => {
  await run(chromium, 1368, false);
  await run(webkit, 390, true);
  await run(webkit, 320, false);
})().catch(error => { console.error(error); process.exitCode = 1; });
