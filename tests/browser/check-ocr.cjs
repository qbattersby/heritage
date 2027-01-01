// Test the real bundled worker with a printed fictional page. The PNG lives in
// this browser context only. Existing media and the server fixture stay intact.
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const { once } = require('node:events');
const { chromium, webkit } = require('playwright');

async function checkReader(page, url, imagePath, fr = false, detailed = false) {
  const original = new URL(imagePath, url).href;
  const png = await page.evaluate(fr => {
    const canvas = document.createElement('canvas');
    canvas.width = 1400; canvas.height = 860;
    const g = canvas.getContext('2d');
    g.fillStyle = '#fbf7ed';
    g.fillRect(0, 0, 1400, 860);
    g.fillStyle = '#39332a';
    g.font = 'bold 64px Georgia';
    g.fillText(fr ? 'Registre des naissances' : 'Register of births', 120, 175);
    g.fillRect(120, 225, 1120, 3);
    g.font = '52px Georgia';
    g.fillText('River Archive', 120, 345);
    g.fillText(fr ? '14 mars 1930' : '14 March 1930', 120, 445);
    g.fillText(fr ? 'Montréal, Québec' : 'Kingston, Ontario', 120, 545);
    return canvas.toDataURL().split(',')[1];
  }, fr);
  let images = 0;
  await page.route(original, route => {
    images += 1;
    return route.fulfill({ contentType: 'image/png', body: Buffer.from(png, 'base64') });
  });
  const assets = [], errors = [], shares = [];
  page.on('response', response => {
    const path = new URL(response.url()).pathname;
    if (path === '/assets/ocr-worker.js') {
      const policy = response.headers()['content-security-policy'] || '';
      if (!policy.includes("'wasm-unsafe-eval'") || policy.includes("'unsafe-eval'"))
        errors.push('Unexpected worker policy');
    }
  });
  page.on('request', req => {
    const path = new URL(req.url()).pathname;
    if (/\/assets\/(ocr-|PrintedText-)/.test(path)) assets.push(path);
    if (new URL(req.url()).origin === new URL(url).origin && detailed && !fr &&
        path.endsWith('/transcriptions/harbour') && req.method() === 'POST') {
      shares.push(req);
      return;
    }
    // The signed-in app sends its initial TreeCanvas query to a dedicated route.
    // Only allow the fixed read for this tree, with no extra variables or upload.
    const tree = new URL(url);
    if (/^\/trees\/[a-zA-Z0-9_-]+$/.test(tree.pathname) && req.method() === 'POST'
        && req.url() === tree.origin + '/api' + tree.pathname + '/canvas') {
      const body = req.postDataJSON();
      const expected = require('../../application/apps/heritage-api/src/auth/viewer-queries.json').TreeCanvas;
      const version = body.extensions?.clientLibrary?.version;
      const compact = query => query.replace(/\s+/g, '');
      if (/^\d+\.\d+\.\d+$/.test(version) && require('node:util').isDeepStrictEqual(
        { ...body, query: compact(body.query) },
        { operationName: 'TreeCanvas', query: compact(expected), variables: { id: tree.pathname.split('/').pop() },
          extensions: { clientLibrary: { name: '@apollo/client', version } } },
      )) return;
    }
    if (new URL(req.url()).origin !== new URL(url).origin ||
      (req.method() !== 'GET' && !(path === '/graphql' && /^\s*query\b/.test(req.postDataJSON().query)))) errors.push(path);
  });
  page.on('pageerror', e => errors.push(e.message));
  const root = await page.goto(url);
  assert(!root.headers()['content-security-policy'].includes('unsafe-eval'));
  const button = (within, name) => within.getByRole('button', { name, exact: true });
  if (fr) {
    await button(page, 'Rechercher').click();
    const search = page.getByRole('searchbox');
    await search.fill('August 1930');
    await search.press('Enter');
    await page.locator('.person-heading strong').filter({ hasText: 'August' }).waitFor();
  }
  await button(page.locator('.family-current'), fr ? 'Profil' : 'Profile').click();
  await page.locator('.profile-page .record-media button.record-photo-item').first().click();
  const dialog = page.locator('dialog.photo-viewer[open]');
  const img = dialog.locator('.photo-stage[data-ready] img');
  assert.equal(await img.evaluate(el => el.src), original);
  const before = images;
  assert.deepEqual(assets, [], 'OCR assets were loaded before opening the reader');
  const toggle = button(dialog, fr ? 'Lire le texte (OCR)' : 'Read text (OCR)');
  await toggle.press('Enter');
  const panel = dialog.locator('.printed-text');
  const select = panel.getByRole('combobox');
  assert.equal(await select.inputValue(), fr ? 'fra' : 'eng');
  await panel.locator('select:focus').waitFor();
  assert(!assets.some(a => a.includes('/ocr-')), 'Engine loaded before recognition was requested');
  const read = button(panel, fr ? 'Lire l’image' : 'Read image');
  const output = panel.getByRole('textbox');
  const fits = async name => {
    assert(await dialog.evaluate(el => [el, el.querySelector('.printed-text')].every(node =>
      node.clientWidth + 1 >= node.scrollWidth) && el.querySelector('.photo-stage').clientHeight > 80));
    if (process.env.OCR_SHOTS) await page.screenshot({path: process.env.OCR_SHOTS + '/' + page.viewportSize().width + '-' + name + '.png'});
  };
  await fits('start');
  if (detailed && !fr) {
    // Hold the engine fetch open to exercise cancellation before initialization.
    let unblock;
    const hold = new Promise(r => { unblock = r; });
    const glob = '**/assets/ocr-core.bin';
    await page.route(glob, async route => { await hold; await route.abort().catch(() => {}); }, {times:1});
    const loading = page.waitForRequest(glob);
    await read.click(); await loading;
    await button(panel, 'Cancel').click();
    unblock();
    await panel.getByText('Reading cancelled.').waitFor();
    assert.equal(await output.inputValue(), '');
    await page.route('**/assets/ocr-eng.bin', route => route.fulfill({ status: 404 }), { times: 1 });
    await read.click();
    await panel.getByText(/Couldn’t read this image/).waitFor();
    assert.equal(await output.inputValue(), '');
  }
  await read.click();
  await panel.getByRole('status').filter({ hasText: fr ? 'Vérifiez les noms' : 'Check names' }).waitFor({ timeout: 25000 });
  const result = await output.inputValue();
  assert.match(result, /River Archive/);
  assert.match(result, fr ? /14 mars 1930/ : /14 March 1930/);
  if (fr) assert.match(result, /Québec/);
  await fits('read');
  assert.equal(images, before, 'Recognition fetched the image a second time');
  assert(assets.includes('/assets/ocr-worker.js'));
  assert(!assets.includes('/assets/ocr-' + (fr ? 'eng' : 'fra') + '.bin'));
  assert.deepEqual(errors, []);
  if (!detailed) return;
  if (page.viewportSize().height >= 800)
    assert(await button(panel, fr ? 'Copier' : 'Copy').evaluate(el => el.getBoundingClientRect().bottom <= innerHeight));
  // Exercise the clipboard permission fallback without touching the system clipboard.
  await page.evaluate(() => Object.defineProperty(navigator, 'clipboard', { value: undefined }));
  await button(panel, fr ? 'Copier' : 'Copy').click();
  await panel.getByText(fr ? 'Copiez le texte sélectionné.' : 'Copy the selected text.').waitFor();
  assert(await output.evaluate(el => el.selectionStart === 0 && el.selectionEnd === el.value.length));
  const zoom = await img.evaluate(el => el.parentNode.dataset.zoom);
  await output.press('End');
  await output.press('ArrowLeft');
  await output.pressSequentially('0+-');
  assert((await output.inputValue()).includes('0+-'));
  assert.equal(await img.evaluate(el => el.parentNode.dataset.zoom), zoom);
  page.once('dialog', dialog => dialog.dismiss());
  await page.keyboard.press('Escape');
  assert(await output.isVisible());
  const next = page.waitForEvent('download');
  await button(panel, fr ? 'Télécharger .txt' : 'Download .txt').click();
  const file = await next;
  assert.equal(file.suggestedFilename(), 'transcription-The-harbour-at-dusk-1967.txt');
  assert.equal(await fs.readFile(await file.path(), 'utf8'), await output.inputValue());
  await file.delete();
  assert.equal(shares.length, 0);
  if (!fr) {
    await output.fill(result + '\nFolio 22');
    await button(panel, 'Save and share').click();
    await panel.getByText('Shared transcription saved.').waitFor();
    assert.equal(shares.length, 1);
    await fits('shared');
  } else assert.equal(await button(panel, 'Enregistrer et partager').count(), 0);
  await button(panel, fr ? 'Terminer' : 'Done').click();
  assert(await toggle.evaluate(el => el === document.activeElement));
  await toggle.click();
  if (!fr) {
    await panel.getByText(/^Shared text/).waitFor();
    assert.equal(await output.inputValue(), result + '\nFolio 22');
    const other = await page.request.post(shares[0].url(), {
      headers: { origin: new URL(url).origin }, data: { ...shares[0].postDataJSON(), version: 1, text: 'Other editor' },
    });
    assert.equal(other.status(), 201);
    await output.fill('Local changes');
    await button(panel, 'Save and share').click();
    await panel.getByText(/Someone else saved/).waitFor();
    assert.equal(await output.inputValue(), 'Local changes');
    page.once('dialog', dialog => dialog.accept());
  } else assert.equal(await output.inputValue(), '');
  await page.keyboard.press('Escape');
  await panel.waitFor({state:'detached'});
  await page.keyboard.press('Escape');
  await dialog.waitFor({state:'detached'});
  assert.deepEqual(errors, []);
}

async function preview(engine, width, height, fr) {
  const { createPreview, previewDist } = require('../preview/server.cjs');
  const server = createPreview({ dist: previewDist(process.argv[2]), guest: fr });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const base = 'http://127.0.0.1:' + server.address().port;
  const browser = await engine.launch();
  try {
    const page = await browser.newPage({ locale: fr ? 'fr-CA' : 'en-CA', viewport: {width,height},
      reducedMotion: 'reduce', hasTouch: width < 600, serviceWorkers: 'block' });
    if (fr) await page.addInitScript(() => localStorage.setItem('heritage-theme', 'dark'));
    page.setDefaultTimeout(7000);
    await page.context().route('**/*', route => new URL(route.request().url()).origin === base ? route.continue() : route.abort());
    await checkReader(page, base + '/trees/sample', '/api/media/harbour/file', fr, true);
    console.log(engine.name(), width, fr ? 'French' : 'English', 'local printed text verified.');
  } finally { await browser.close(); server.close(); }
}
module.exports = { checkReader };
if (require.main === module) (async () => {
  await preview(chromium, 1440, 900, false);
  await preview(webkit, 390, 844, true);
  await preview(webkit, 320, 568, true);
  await preview(webkit, 844, 390, true);
})().catch(e => { console.error(e); process.exitCode = 1; });
