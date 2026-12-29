// Exercise the rendered animations and their no-motion path without changing app styles.
const assert = require('node:assert/strict');
const { once } = require('node:events');
const { chromium, webkit } = require('playwright');
const { createPreview, previewDist } = require('../preview/server.cjs');
const dist = previewDist(process.argv[2]);
const button = (host, name) => host.getByRole('button', { name, exact: true });

async function test(browser, url, reducedMotion) {
  const page = await browser.newPage({ viewport: { width: 1380, height: 900 }, reducedMotion, locale: 'en-CA' });
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  page.setDefaultTimeout(5500);
  await page.route('**/*', route => {
    if (new URL(route.request().url()).origin === url) return route.continue();
    errors.push('Unexpected external request');
    return route.abort();
  });
  const rest = () => page.evaluate(async () => {
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    await Promise.allSettled(document.getAnimations().map(animation => animation.finished));
  });
  await page.goto(url + '/trees/sample');
  await button(page, 'Tree').click();
  const me = page.locator('[data-person-id][aria-current]');
  const noa = page.locator('[data-person-id="b"]');
  const stage = page.locator('[data-tree-viewport]');
  await me.waitFor();
  await rest();
  // Observe the actual browser animation list, never the app's camera state.
  await page.evaluate(() => {
    window.observed = new Set();
    function sample() {
      for (const animation of document.getAnimations()) {
        const name = animation.id || animation.animationName;
        if (name?.startsWith('heirloom-')) window.observed.add(name);
      }
      requestAnimationFrame(sample);
    }
    requestAnimationFrame(sample);
  });
  const start = await me.boundingBox();
  const toolbar = page.locator('.tree-toolbar');
  async function camera() {
    const viewport = await stage.boundingBox(), tools = await toolbar.boundingBox();
    const vertical = tools.height > tools.width;
    const left = vertical ? tools.x + tools.width : viewport.x;
    const right = viewport.x + viewport.width;
    const focus = await me.boundingBox();
    // Measure the chosen view relative to the usable area as the inspector resizes it.
    const offset = focus.x + focus.width / 2 - (left + right) / 2;
    return { vertical, left, right, offset, cardWidth: focus.width };
  }
  const unobscured = () => toolbar.evaluate(el => {
    const bar = el.getBoundingClientRect();
    return [...document.querySelectorAll('[data-person-id]')].every(card => {
      const r = card.getBoundingClientRect();
      return bar.right <= r.left || r.right <= bar.left || bar.bottom <= r.top || r.bottom <= bar.top;
    });
  });
  assert(await unobscured(), 'desktop toolbar covers a person');
  await noa.hover();
  const trace = page.locator('.tree-family-trace');
  await trace.waitFor();
  const ink = await trace.locator('path').first().getAttribute('d');
  assert(ink && !ink.includes('NaN'));
  assert(await trace.evaluate(el => getComputedStyle(el).pointerEvents === 'none'));
  await page.mouse.move(125, 308);
  await trace.waitFor({ state: 'detached' });
  await me.focus();
  await page.keyboard.press('Tab');
  await trace.waitFor();
  assert.equal(await trace.locator('path').first().getAttribute('d'), ink, 'keyboard and pointer trace different links');
  await page.keyboard.press('Enter');
  await rest();
  assert(await unobscured(), 'inspector pushed a sibling under the toolbar');
  // With a 300px inspector, the rail switches sides of the 850px threshold.
  for (const width of [1149, 1150, 1280, 1380]) {
    await page.setViewportSize({ width, height: 900 });
    await rest();
    const { vertical, left, right, offset } = await camera();
    assert.equal(vertical, width >= 1150);
    assert(Math.abs(offset) < 2, 'camera drift switching toolbar orientation');
    // Both ends of Noa's row must clear the rail and inspector on automatic framing.
    const julia = await stage.locator('[data-person-id="j"]').boundingBox();
    const paul = await stage.locator('[data-person-id="z2"]').boundingBox();
    assert(julia.x >= left + 5, 'Julia under toolbar at ' + width);
    assert(paul.x + paul.width <= right - 5, 'Paul clipped by inspector at ' + width);
  }
  await button(page.locator('.family-current'), 'Profile').click();
  const profile = page.locator('.profile-page');
  await profile.locator('.record-portrait').waitFor();
  await rest();
  assert.match(await profile.locator('.profile-name').innerText(), /Noa/);
  await button(profile, 'Back to tree').click();
  await profile.waitFor({ state: 'detached' });
  await button(page, 'Clear selection').click();
  await rest();

  // Directly moving the canvas during a glide must take control immediately.
  const area = await stage.boundingBox();
  async function drag(dx) {
    const x = area.x + 125, y = area.y + 184;
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x + dx, y, { steps: 3 });
    await page.mouse.up();
  }
  await drag(190);
  await rest();
  const center = button(page, 'Center on person');
  await center.click();
  await rest();
  assert(Math.abs((await me.boundingBox()).x - start.x) < 2, 'camera missed the initial focus');
  await drag(170);
  await center.click();
  await drag(55);
  await rest();
  assert(Math.abs((await me.boundingBox()).x - start.x - 55) < 2, 'new drag lost to an old animation');
  // The user has panned away from the default view. Selecting a visible card
  // should preserve that choice, including after an explicit zoom.
  for (const action of ['pan', 'zoom']) {
    if (action === 'zoom') {
      await button(page, 'Zoom in').click();
      await rest();
    }
    const before = await camera();
    assert(Math.abs(before.offset) > 20, 'expected a manual pan');
    if (action === 'zoom') assert(before.cardWidth > start.width + 1, 'expected a manual zoom');
    for (const control of [noa, button(page, 'Clear selection')]) {
      await control.click();
      await rest();
      const after = await camera();
      if (control === noa) assert(after.right < before.right - 1, 'inspector did not open');
      else assert(Math.abs(after.right - before.right) < 1, 'inspector did not close');
      assert(Math.abs(after.offset - before.offset) < 2, 'inspector reset manual ' + action + ' offset');
      assert(Math.abs(after.cardWidth - before.cardWidth) < 1, 'inspector reset manual ' + action + ' scale');
    }
  }
  await page.setViewportSize({ width: 390, height: 844 });
  await center.click();
  await rest();
  assert(await unobscured(), 'phone toolbar covers a person');
  const played = await page.evaluate(() => [...window.observed]);
  if (reducedMotion === 'reduce') assert.deepEqual(played, [], 'unexpected motion with Reduce Motion enabled');
  else for (const name of ['heirloom-ink', 'heirloom-portrait', 'heirloom-return', 'heirloom-recenter'])
    assert(played.includes(name), name + ' missing from ' + JSON.stringify(played));
  assert.deepEqual(errors, []);
  console.log(browser.browserType().name(), reducedMotion, 'family trace, portrait, return, inspector framing and manual camera controls passed');
  await page.close();
}

(async () => {
  const server = createPreview({ dist });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  try {
    for (const engine of [chromium, webkit]) {
      const browser = await engine.launch(engine === chromium && process.env.HERITAGE_CHROMIUM === 'chrome' ? { channel: 'chrome' } : {});
      try {
        for (const pref of ['no-preference', 'reduce'])
          await test(browser, 'http://127.0.0.1:' + server.address().port, pref);
      } finally { await browser.close(); }
    }
  } finally { server.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
