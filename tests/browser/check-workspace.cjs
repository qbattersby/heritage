// Run with node tests/browser/check-workspace.cjs [compiled-client-directory].
// Exercise the real client against disposable fictional trees, denying off-site requests.
const assert = require('node:assert/strict');
const { once } = require('node:events');
const { chromium, webkit } = require('playwright');
const { createPreview, previewDist } = require('../preview/server.cjs');

const dist = previewDist(process.argv[2]);
const button = (host, name) => host.getByRole('button', { name, exact: true });
const paint = page => page.evaluate(async () => {
  await document.fonts.ready;
  await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
});

async function cover(container) {
  const image = container.locator('.heirloom-landscape');
  await image.waitFor();
  return image.evaluate(async el => {
    await el.decode();
    // Width descriptors change an element's CSS naturalWidth. Decode the
    // selected file by itself to verify the actual source pixel resolution.
    const original = new Image();
    original.src = el.currentSrc;
    await original.decode();
    return [1100, 1800].includes(original.naturalWidth) && el.alt === '' && new URL(el.currentSrc).pathname;
  });
}

async function library(page, base) {
  await page.goto(base + '/trees');
  for (const name of ['Meadow Family', 'Full Ancestry Tree']) {
    const tile = page.locator('.tree-tile').filter({ has: page.getByRole('link', { name, exact: true }) });
    assert.match(await cover(tile), /^\/assets\/.+\.webp$/);
    assert.equal(await tile.locator('.tree-identity').innerText(), 'Editable');
  }
  assert.equal(await page.locator('.tree-tile[data-reference]').count(), 0);
  const footer = page.getByRole('navigation', { name: 'Heritage resources' });
  const site = 'https://tools.battersby.ca/heritage/';
  const links = footer.getByRole('link');
  assert.deepEqual(await links.allTextContents(), ['Heritage', 'Documentation', 'Source code']);
  assert.deepEqual(await page.locator('.family-footer a').evaluateAll(items => items.map(a => a.getAttribute('href'))),
    [site, site + 'docs/', '/heritage-source.tar.gz']);
  for (const link of [links.nth(0), links.nth(1)]) {
    assert.equal(await link.getAttribute('target'), '_blank');
    assert.equal(await link.getAttribute('referrerpolicy'), 'no-referrer');
    assert.equal(await link.getAttribute('rel'), 'noopener noreferrer');
  }
  assert.notEqual(await links.nth(2).getAttribute('download'), null);
  assert(await links.evaluateAll(items => items.every(a => a.getBoundingClientRect().height >= 44)));
  assert.equal(await page.locator('.family-header [aria-label="Passer en français"], .family-header [aria-label="Switch to English"]').count(), 0);

  const practice = button(page, 'Try the practice tree');
  await practice.click();
  await page.locator('.guide-practice input').waitFor();
  assert.match(await page.locator('.guide-practice').innerText(), /Step 1 of 4/);
  await page.keyboard.press('Escape');
  await page.locator('.guide-practice').waitFor({ state: 'hidden' });
  assert(await practice.evaluate(el => el === document.activeElement), 'practice launcher lost focus');
  await page.getByRole('link', { name: 'Meadow Family', exact: true }).click();
  await page.locator('.family-close').waitFor();
}

async function tree(page) {
  await button(page, 'Tree').click();
  const current = page.locator('.person-card[data-person-id][aria-current]');
  const noa = page.locator('.person-card[data-person-id="b"]');
  const stage = page.locator('.family-stage');
  const preview = page.locator('.family-current[data-preview]');
  await current.focus();
  const portrait = await noa.locator('.family-avatar img').evaluate(async el => {
    await el.decode();
    return new URL(el.currentSrc).pathname;
  });
  assert.equal(portrait, '/api/media/portrait-b/file', 'a stored portrait should appear on its own card');
  await page.keyboard.press('Tab');
  assert(await noa.evaluate(el => el === document.activeElement), 'Tab should reach the adjacent partner');
  await page.keyboard.press('Enter');
  await button(preview, 'Profile').waitFor();
  assert(await button(preview, 'Profile').evaluate(el => el === document.activeElement), 'Profile needs keyboard focus');
  await page.keyboard.press('Escape');
  await preview.waitFor({ state: 'hidden' });
  assert(await noa.evaluate(el => el === document.activeElement), 'dismissal should return to the same card');
  await paint(page);

  // Move the card to the edge before the inspector narrows the available canvas.
  const area = await stage.boundingBox(), start = await noa.boundingBox();
  const x = area.x + area.width * 0.3, y = area.y + area.height / 3;
  const end = area.x + area.width - 12;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + end - start.x - start.width, y, { steps: 6 });
  await page.mouse.up();
  await paint(page);
  const edge = await noa.boundingBox();
  assert(Math.abs(edge.x + edge.width - end) < 2, 'pan did not reach the right edge');
  await noa.click();
  await preview.waitFor();
  await paint(page);
  const smaller = await stage.boundingBox(), selected = await noa.boundingBox();
  assert(smaller.width < area.width, 'inspector should share the canvas space');
  assert(selected.x >= smaller.x && selected.x + selected.width <= smaller.x + smaller.width + 1 &&
    selected.y >= smaller.y && selected.y + selected.height <= smaller.y + smaller.height + 1,
    'the inspector obscured the selected card');
  await noa.click();
  assert.equal(await page.locator('.profile-page .profile-name').innerText(), 'Noa Brooks');
  await button(page.locator('.profile-page'), 'Back to tree').click();
  await preview.waitFor();
}

async function phone(page, base) {
  await page.goto(base + '/trees/sample');
  await page.locator('.family-cards button:not([aria-current])').first().tap();
  const preview = page.locator('.family-current[data-preview]');
  const connect = button(preview, 'Show connection');
  const name = await preview.locator('.person-heading strong').innerText();
  for (const width of [375, 496]) {
    await page.setViewportSize({ width, height: 800 });
    await paint(page);
    const action = await connect.boundingBox(), center = await button(preview, 'Center').boundingBox();
    assert(action && center && action.width >= 44 && action.height >= 44 &&
      action.x >= center.x + center.width - 1 && action.x + action.width <= width &&
      action.y + action.height <= 800 &&
      await connect.evaluate(el => el.scrollWidth <= el.clientWidth + 1),
      width + 'px preview controls overlap, clip or disappear');
    await connect.tap();
    assert((await page.locator('.connection-to strong').innerText()).includes(name));
    await page.keyboard.press('Escape');
    await page.locator('.connection').waitFor({ state: 'hidden' });
  }

  await page.setViewportSize({ width: 375, height: 800 });
  await button(page, 'Find person').tap();
  const search = page.getByRole('searchbox');
  await search.fill('Sol Quarry');
  assert.match(await page.locator('.person-result').innerText(), /c\. 1899/);
  await search.press('Enter');
  await page.locator('.person-heading strong').filter({ hasText: 'Sol Quarry' }).waitFor();
  assert.match(await page.locator('.person-heading small').innerText(), /c\. 1899/);
  await button(page.locator('.family-current'), 'Profile').tap();
  const profile = page.locator('.profile-page');
  assert.equal(await profile.locator('.heirloom-landscape').count(), 0);
  assert.equal(await profile.locator('.record-portrait .portrait-monogram').innerText(), 'SQ',
    'a profile with no photo should use initials');
  await button(page, 'Full screen').tap();
  await page.locator('.family-browser[data-fullscreen]').waitFor();
  await button(page, 'Exit full screen').tap();
  await page.locator('.family-browser[data-fullscreen]').waitFor({state:'hidden'});
  await profile.locator('h2').filter({hasText:'Sol Quarry'}).waitFor();
  await button(profile, 'Back to tree').focus();
  await page.keyboard.press('Shift+Tab');
  assert(await page.locator('.family-header').evaluate(el=>el.contains(document.activeElement)),
    'The visible global navigation must remain reachable while reading');
  const family = button(profile.locator('.profile-parts'), 'Family');
  await family.tap();
  assert.equal(await family.getAttribute('aria-current'), 'location');
  const elle = profile.locator('.profile-relative').filter({ hasText: 'Elle Quarry' });
  await paint(page);
  const previous = await profile.evaluate(el => el.scrollTop);
  assert(previous > 100, 'Family should move down the profile');
  await elle.tap();
  await profile.locator('h2').filter({ hasText: 'Elle Quarry' }).waitFor();
  await button(page, 'Tree menu').tap();
  await button(page, 'Show connection · Elle Quarry').waitFor();
  await page.keyboard.press('Escape');
  await page.locator('dialog[open]').waitFor({ state: 'hidden' });
  await page.goBack();
  await profile.locator('h2').filter({ hasText: 'Sol Quarry' }).waitFor();
  await paint(page);
  const restored = await profile.evaluate(el => el.scrollTop);
  assert(Math.abs(restored - previous) <= 2, 'Back changed scroll position from ' + previous + ' to ' + restored);
  assert(await elle.evaluate(el => el === document.activeElement), 'Back lost the relative link focus');
  assert.equal(await family.getAttribute('aria-current'), 'location', 'Back should restore the Family section');
  await elle.tap();
  await button(profile, 'Previous profile').tap();
  await profile.locator('h2').filter({ hasText: 'Sol Quarry' }).waitFor();
  await paint(page);
  assert(await elle.evaluate(el => el === document.activeElement), 'Previous profile lost keyboard focus');
  assert.equal(page.url(), base + '/trees/sample', 'person history must stay out of the URL');
}

async function reader(page, base) {
  await page.goto(base + '/trees');
  await page.getByRole('heading', { name: 'Vos arbres généalogiques', exact: true }).waitFor();
  const cardStatuses = page.locator('.tree-tile .tree-identity');
  await cardStatuses.first().waitFor();
  assert.deepEqual(await cardStatuses.allInnerTexts(), ['Lecture seule', 'Lecture seule']);
  await page.goto(base + '/trees/ancestry');
  await page.locator('.family-close').waitFor();
  const status = page.locator('.family-header .tree-identity');
  for (const width of [320, 375, 414, 496]) {
    await page.setViewportSize({ width, height: 800 });
    await paint(page);
    assert.match(await status.innerText(), /Lecture seule/);
    const logo = await page.locator('.family-header .family-brand').boundingBox();
    assert(logo.x >= 0 && logo.width >= 44 && logo.height >= 44, width + 'px has a cropped tree return');
    assert(await status.evaluate(el => [el, ...el.children].every(part => part.scrollWidth <= part.clientWidth + 1)
      && el.getBoundingClientRect().right <= innerWidth), width + 'px French guest label is clipped');
  }
  await button(page.locator('.family-current'), 'Profil').tap();
  await page.locator('.profile-page .profile-name').waitFor();
  assert.equal(await page.locator('.profile-page .heirloom-landscape').count(), 0);
}

async function mixedRoles(page, base) {
  await page.route(base + '/api/auth/me', route => route.fulfill({ json: {
    id: 'editor', role: 'MEMBER', email: 'editor@example.invalid', displayName: 'Editor',
    treeRoles: { sample: 'CONTRIBUTOR', ancestry: 'VIEWER' },
  } }));
  await page.goto(base + '/trees');
  for (const [name, status] of [['Meadow Family', 'Editor'], ['Full Ancestry Tree', 'Read-only']]) {
    const tile = page.locator('.tree-tile').filter({ has: page.getByRole('link', { name, exact: true }) });
    await tile.locator('.tree-identity').getByText(status, { exact: true }).waitFor();
  }
  assert.equal(await button(page, 'New tree').count(), 0);
  assert.equal(await button(page, 'Edit tree').count(), 0);

  for (const [treeId, editable] of [['sample', true], ['ancestry', false]]) {
    await page.goto(base + '/trees/' + treeId);
    await page.locator('.family-header .tree-identity').getByText(editable ? 'Editor' : 'Read-only', { exact: true }).waitFor();
    await button(page, 'Tree menu').click();
    const menu = page.locator('.tree-menu[open]');
    await menu.waitFor();
    assert.equal(await button(menu, 'Add a person').count(), Number(editable));
    assert.equal(await menu.locator('button').filter({ hasText: /^Hints$/ }).count(), Number(editable));
    assert.equal(await button(menu, 'Members').count(), 0);
    assert.equal(await button(menu, 'Import a GEDCOM file').count(), 0);
    assert.equal(await menu.getByRole('link', { name: 'Export GEDCOM (.ged)', exact: true }).count(), 0);
    await button(menu, 'Tree guide').click();
    const guide = page.getByRole('dialog', { name: 'Tree guide', exact: true });
    await guide.waitFor();
    assert.equal(await guide.getByText('Add a relative', { exact: true }).count(), Number(editable));
    assert.equal(await guide.getByText('Manage trees and access', { exact: true }).count(), 0);
    await page.keyboard.press('Escape');
    await guide.waitFor({ state: 'detached' });
    assert.equal(await button(page, 'Places').count(), Number(editable));

    await button(page, 'Tree menu').click();
    await button(menu, 'Sources').click();
    const inspector = page.locator('aside');
    await inspector.getByText('Meadow register', { exact: true }).waitFor();
    assert.equal(await button(inspector, 'Add a source').count(), Number(editable));
    await button(inspector, 'Close').click();

    await button(page.locator('.family-current'), 'Profile').click();
    const profile = page.locator('.profile-page');
    await profile.locator('.profile-name').waitFor();
    assert.equal(await button(profile, 'Edit').count(), Number(editable));
    if (editable) {
      await button(profile, 'Edit').click();
      await inspector.getByText('Quick relatives', { exact: true }).waitFor();
      await button(inspector, 'Child').waitFor();
      assert.equal(await inspector.getByRole('button', { name: /^(Delete|Remove|Detach)/ }).count(), 0);
    }
  }
  await page.close();
}

async function profileSpread(page, base) {
  await page.goto(base + '/trees/sample');
  await button(page, 'Rechercher').click();
  const search = page.getByRole('searchbox');
  await search.fill('August 1930');
  await search.press('Enter');
  await page.locator('.person-heading strong').filter({hasText: 'August'}).waitFor();
  await button(page.locator('.family-current'), 'Profil').click();
  const profile = page.locator('.profile-page');
  await profile.locator('.record-portrait').waitFor();
  await profile.getByText('Naissance', {exact:true}).first().waitFor();
  assert.equal(await button(profile.locator('.profile-index'), 'Événements').getAttribute('aria-current'), 'location');
  for (const width of [320, 390, 495, 496, 560, 561, 700, 701, 768, 815, 840, 841, 890, 891, 975, 976, 1149, 1150, 1199, 1200, 1210, 1240, 1280, 1366, 1410, 1440, 1905, 1920, 2560]) {
    await page.setViewportSize({width, height: 844});
    await paint(page);
    assert.equal(await button(page, 'Plein écran').count(), 1, width + 'px has one usable full screen control');
    const problem = await profile.evaluate(el => {
      const box = selector => el.querySelector(selector).getBoundingClientRect();
      const header = document.querySelector('.family-header');
      if (document.scrollingElement.scrollHeight !== innerHeight || el.scrollHeight <= el.clientHeight)
        return 'expected one scrollable profile and no outer page scrollbar';
      if (getComputedStyle(header).backgroundColor === getComputedStyle(el.querySelector('.profile-hero')).backgroundColor)
        return 'header and portrait form a double band';
      if (Math.abs(header.querySelector('.family-brand img').getBoundingClientRect().left - box('.record-portrait').left) > 1)
        return 'inconsistent header and profile edges';
      if (el.getBoundingClientRect().left !== 0 || el.getBoundingClientRect().right !== innerWidth)
        return 'profile does not span the viewport';
      const actions = [...el.querySelectorAll('.record-actions button')].map(n => n.getBoundingClientRect());
      if (el.querySelector('.profile-hero .heirloom-landscape')) return 'tree cover shown on a person';
      const regions = ['.record-portrait', '.record-summary', '.profile-vitals', '.record-actions'].map(box);
      for (const [index, rect] of regions.entries()) {
        if (rect.left < 0 || rect.right > innerWidth + 1) return 'identity area clipped';
        if (regions.slice(index + 1).some(other =>
          rect.top < other.bottom - 1 && rect.bottom > other.top + 1 &&
          rect.left < other.right - 1 && rect.right > other.left + 1)) return 'overlapping identity details';
      }
      if (new Set(actions.map(r => Math.round(r.top))).size !== 1) return 'actions wrapped';
      if (actions.some(r => r.width < 44 || r.height < 44 || r.left < 0 || r.right > innerWidth)) return 'action clipped';
      for (const year of el.querySelectorAll('.record-year')) {
        const r = year.getBoundingClientRect();
        if (r.width && (r.height > parseFloat(getComputedStyle(year).lineHeight) + 1 ||
            r.left < 0 || r.right > year.closest('li').getBoundingClientRect().left)) return 'year wrapped or clipped';
      }
      if (el.scrollWidth > el.clientWidth + 1) return 'horizontal overflow';
      return null;
    });
    assert.equal(problem, null, width + 'px French profile layout: ' + problem);
  }
  assert.match(await profile.locator('.profile-vitals').innerText(), /14 mars 1930/);
  await button(profile.locator('.profile-parts'), 'Sources').click();
  assert(await profile.locator('.profile-sources h3').evaluate(el => el === document.activeElement));
  await profile.locator('.profile-sources button').filter({hasText: '1959'}).click();
  const evidence = profile.locator('.record-reference:focus-within');
  await evidence.waitFor();
  assert.match(await evidence.innerText(), /City directory/);
  assert(await evidence.evaluate(el => {
    const target = document.activeElement;
    return el.contains(target) && getComputedStyle(target).outlineStyle !== 'none' &&
      (target === el || getComputedStyle(el).outlineStyle === 'none');
  }), 'source navigation should mark the focused disclosure or record exactly once');
  assert(await evidence.evaluate(el => {
    const record = el.closest('.record-event').getBoundingClientRect();
    return record.top >= document.querySelector('.profile-page > .family-row').getBoundingClientRect().bottom &&
      el.getBoundingClientRect().bottom <= innerHeight;
  }), 'the citation and event must be visible together');
}

async function lesson(page, base, guest) {
  await page.goto(base + '/guide');
  for (const fr of [guest, !guest]) {
    const lang = fr ? 'fr' : 'en';
    const article = page.locator('article[lang="' + lang + '"]');
    const title = fr ? 'Quel August Reed ?' : 'Which August Reed?';
    await article.getByRole('heading', { name: title, exact: true }).waitFor();
    assert.equal(await page.locator('html').getAttribute('lang'), lang);
    assert.equal(await page.locator('main article:visible').count(), 1);
    assert.equal(await article.locator('ol li').count(), 4);
    assert.match(await article.innerText(), /1930[\s\S]+Montréal/);
    const illustration = article.getByRole('img');
    assert.match(await illustration.getAttribute('src'), fr ? /practice-fr\.jpg$/ : /practice\.jpg$/);
    assert(await illustration.evaluate(async image => { await image.decode(); return image.naturalWidth > 0; }));
    assert(await page.locator('#mark').evaluate(async image => { await image.decode(); return image.naturalWidth > 0; }));
    assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    const current = page.getByRole('link', { name: fr ? 'Français' : 'English', exact: true });
    assert.equal(await current.getAttribute('aria-current'), 'true');
    if (fr === guest) await page.getByRole('link', { name: fr ? 'English' : 'Français', exact: true }).press('Enter');
    else {
      const trees = article.getByRole('link', { name: fr ? 'Voir les arbres' : 'Open tree list', exact: true });
      assert.equal(await trees.getAttribute('href'), '/trees');
      await trees.press('Enter');
      await page.waitForURL(base + '/trees');
    }
  }
  await page.close();
}

async function lineage(page, base, guest) {
  await page.goto(base + '/trees/ancestry');
  await page.locator('.family-close').waitFor();
  const find = page.locator('.family-header .family-find');
  for (const width of [840, 841, 975, 976, 1040, 1150, 1151]) {
    await page.setViewportSize({ width, height: 900 });
    await paint(page);
    const label = find.locator('span');
    assert.equal(await label.isVisible(), width > 840, width + 'px search label');
    assert.equal(await find.getAttribute('aria-label'), guest ? 'Rechercher' : 'Find person');
    assert(await find.evaluate(el => {
      const box = el.getBoundingClientRect();
      return box.left >= 0 && box.right <= innerWidth && el.scrollWidth <= el.clientWidth + 1 &&
        (el.querySelector('span').offsetWidth || box.width <= 45);
    }), width + 'px search control is clipped or has an empty field');
  }
  await page.setViewportSize({ width: 390, height: 800 });
  const view = page.locator('.family-switch button');
  const active = page.locator('.family-current[data-lineage]');
  const layout = async () => {
    await paint(page);
    return active.evaluate(row => {
      const rect = s => document.querySelector(s).getBoundingClientRect();
      const shown = el => el.getClientRects().length && getComputedStyle(el).visibility === 'visible';
      const clipped = [...document.querySelectorAll('.family-header button, .family-switch button, .family-current button, .ancestor-toolbar button')]
        .filter(shown).filter(el => {
          const { x, right, width, height } = el.getBoundingClientRect();
          return x < -1 || right > innerWidth + 1 || width < 43.5 || height < 43.5 || el.scrollWidth > el.clientWidth + 1;
        }).map(el => el.getAttribute('aria-label') || el.innerText);
      const name = rect('.person-heading');
      const camera = rect('.fan-viewport');
      return { clipped, bar: [row.offsetTop, row.offsetHeight], name: [name.x, name.width],
        profile: rect('.family-current .family-primary').x, camera: [camera.y, camera.height],
        page: document.documentElement.scrollWidth - document.documentElement.clientWidth,
        colour: getComputedStyle(row).backgroundColor };
    });
  };
  for (const [index, chart] of [[2, 'pedigree'], [3, 'fan']]) {
    await view.nth(index).click();
    await page.locator('.ancestor-' + chart).waitFor();
    await page.locator('.fan-controls select').selectOption('2');
    const parent = page.locator('[data-slot="2"]');
    await parent.waitFor();
    for (const width of [390, 320, 976, 1368]) {
      await page.setViewportSize({ width, height: width < 600 ? 844 : 900 });
      await paint(page);
      const first = await layout();
      const at = chart + ' at ' + width + 'px';
      assert.deepEqual(first.clipped, [], at);
      assert.equal(first.page, 0, at);
      assert(first.name[1] > 72, at + ' name squeezed out');
      if (width === 390 && chart === 'pedigree' || width === 1368)
        assert(await parent.locator('image').count(), at + ' missing parent photo');
      await parent.press('Space');
      await active.locator('.person-center').waitFor();
      assert.deepEqual(await layout(), first, at + ' selection shifted the controls or changed the background');
      assert.equal(await active.locator('.family-self:visible').count(), guest ? 0 : 1);
      if (chart === 'fan') {
        // Move keyboard focus away from the selection. Later wedges must not
        // erase the outer and right edges of the focused person's outline.
        await page.keyboard.press('ArrowUp');
        await paint(page);
        assert(await page.locator('.ancestor-fan').evaluate(svg => {
          const focused = svg.querySelector('[data-slot="4"]:focus-visible > .ancestor-shape');
          const cursor = svg.querySelector('.fan-cursor path:last-child');
          const route = svg.querySelector('.fan-outline path:last-child');
          const selected = svg.querySelector('[data-slot="2"][aria-pressed=true] > .ancestor-shape');
          return focused && cursor && route && selected &&
            cursor.getAttribute('d') === focused.getAttribute('d') &&
            route.getAttribute('d') === selected.getAttribute('d') &&
            getComputedStyle(cursor).strokeDasharray !== 'none' &&
            cursor.getClientRects().length && route.getClientRects().length &&
            [...svg.querySelectorAll(':scope > .ancestor-node')].every(wedge =>
              wedge.compareDocumentPosition(cursor) & Node.DOCUMENT_POSITION_FOLLOWING);
        }), at + ' keyboard outline or selected route was lost');
      }
      await active.locator('.family-history button').first().click();
      await active.locator('.person-center').waitFor({ state: 'detached' });
      assert.deepEqual(await layout(), first, at + ' did not restore the original layout');
    }
    await page.setViewportSize({ width: 320, height: 568 });
    await page.locator('.fan-controls select').selectOption('4');
    await page.locator('button.ancestor-list').click();
    await page.getByRole('searchbox').fill('Everett Willow');
    await page.locator('.ancestor-matches button').filter({ hasText: 'Everett Willow' }).press('Enter');
    // A guest starts one generation farther from Everett than the owner.
    const chosen = page.locator('.ancestor-node[aria-label^="Everett Willow"]');
    await chosen.and(page.locator('[aria-pressed=true]:focus')).waitFor();
    await page.keyboard.press(chart === 'pedigree' ? 'ArrowLeft' : 'ArrowDown');
    await page.locator('.ancestor-node[aria-label^="Frank Willow"]:focus').waitFor();
    assert.equal(await chosen.getAttribute('aria-pressed'), 'true',
      'moving focus from the list result changed the selected person');
    await page.keyboard.press('Escape');
    await active.locator('.person-center').waitFor({ state: 'detached' });
  }
  await page.close();
}

async function inspector(page, base, fr) {
  // Exercise imported spellings on the fictional roster. No person or
  // event is written back to the preview.
  const dates = { f: '7 FEB 1960', h: 'August 29, 1932', i: '16 June 1932', g: 'September 30', a: '2 JUN 1982', j: null };
  await page.route(base + '/graphql', async route => {
    if (route.request().postDataJSON().operationName !== 'TreeCanvas') return route.fallback();
    const response = await route.fetch({ maxRedirects: 0 });
    const json = await response.json();
    for (const p of json.data.tree.persons) {
      if (Object.hasOwn(dates, p.id)) p.birthDate = dates[p.id];
      if (p.id === 'i') p.lastName = 'Porter-Saint-Laurent-Willow';
    }
    await route.fulfill({ response, json });
  });
  await page.goto(base + '/trees/sample');
  await page.locator('.family-parents .person-card').filter({ hasText: 'August' }).click();
  const sidebar = page.locator('[data-inspecting] .family-current');
  const relatives = sidebar.locator('.inspect-relatives');
  await relatives.waitFor();
  assert.match(await sidebar.locator('.person-heading small').innerText(), fr ? /7 février 1960/ : /February 7, 1960/);
  for (const [person, english, french] of [
    ['August Reed', 'August 29, 1932', '29 août 1932'],
    ['Émilie Porter-Saint-Laurent-Willow', 'June 16, 1932', '16 juin 1932'],
    ['Diana Willow', 'September 30', '30 septembre'],
    ['Arlo Reed', 'June 2, 1982', '2 juin 1982'],
  ]) {
    const label = person + (fr ? ' Naissance ' + french : ' Born ' + english);
    assert.equal(await button(relatives, label).count(), 1, label);
  }
  const undated = button(relatives, 'Julia Willow-Hawthorne');
  assert.equal(await undated.count(), 1);
  assert.equal(await undated.locator('small').count(), 0);
  for (const width of [976, 1540]) {
    await page.setViewportSize({ width, height: 880 });
    await paint(page);
    assert(await sidebar.evaluate(panel => {
      const rows = [...panel.querySelectorAll('.inspect-relatives button')];
      const right = rows[0].querySelector('.family-icon').getBoundingClientRect().right;
      return panel.scrollWidth <= panel.clientWidth + 1 && rows.length === 5 && rows.every(row => {
        const rect = selector => row.querySelector(selector)?.getBoundingClientRect();
        const box = row.getBoundingClientRect(), photo = rect('.family-avatar'), arrow = rect('.family-icon');
        const name = rect('.inspect-identity > span'), date = rect('small');
        const aligned = r => Math.abs((r.top + r.bottom - box.top - box.bottom) / 2) <= 1;
        return aligned(photo) && aligned(arrow) && Math.abs(arrow.right - right) <= 1 &&
          photo.left - box.left >= 7 && box.right - arrow.right >= 7 && box.height >= 44 &&
          name.left > photo.right && name.right < arrow.left && row.scrollWidth <= row.clientWidth + 1 &&
          (!date || (date.top >= name.bottom && date.left === name.left && date.bottom <= box.bottom));
      });
    }), width + 'px relative portrait, name, date or chevron misaligned');
  }
  const first = relatives.locator('button').first();
  const connect = button(sidebar, fr ? 'Lien de parenté' : 'Show connection');
  await connect.focus();
  await page.keyboard.press('Tab');
  // macOS WebKit can limit Tab to text fields. Option-Tab visits buttons too.
  if (process.platform === 'darwin' && page.context().browser().browserType().name() === 'webkit' &&
      await page.evaluate(() => document.activeElement === document.body)) {
    await connect.focus();
    await page.keyboard.press('Alt+Tab');
  }
  assert(await first.evaluate(el => el.matches(':focus-visible') && getComputedStyle(el).outlineStyle !== 'none'));
  await first.hover();
  assert(await first.evaluate(el => getComputedStyle(el).textDecorationLine === 'none' &&
    getComputedStyle(el).backgroundColor !== 'rgba(0, 0, 0, 0)'), 'missing padded row hover');
  await page.keyboard.press('Enter');
  await page.locator('.profile-page').waitFor();
  await page.keyboard.press('Escape');
  await first.and(page.locator(':focus-visible')).waitFor();
  // A partial record must never become a precise birthday.
  Object.assign(dates, { h: '1932-08-29', i: '1932-06', g: 'September 30', a: 'ABT 1982', j: 'BET 30 SEP 1989 AND 2 JUN 1991' });
  await page.reload();
  await page.locator('.family-parents .person-card').filter({ hasText: 'August' }).click();
  await relatives.waitFor();
  for (const [person, expected] of [
    ['August Reed', fr ? '29 août 1932' : 'August 29, 1932'],
    ['Émilie Porter-Saint-Laurent-Willow', fr ? 'juin 1932' : 'June 1932'],
    ['Arlo Reed', 'ABT 1982'],
    ['Julia Willow-Hawthorne', 'BET 30 SEP 1989 AND 2 JUN 1991'],
  ]) {
    const row = button(relatives, person + (fr ? ' Naissance ' : ' Born ') + expected);
    assert.equal(await row.locator('small').evaluate(el => el.lastChild.textContent.trim()), expected);
    assert(await row.evaluate(el => el.scrollWidth <= el.clientWidth + 1));
  }
  await page.close();
}

async function selectionBar(page, base) {
  const row = page.locator('.family-current');
  const clear = button(row, 'Clear selection');
  const profile = button(row, 'Profile');
  const view = name => button(page.locator('.family-switch'), name);
  async function geometry() {
    await paint(page);
    return row.evaluate(el => {
      const box = selector => el.querySelector(selector).getBoundingClientRect();
      const history = box('.family-history'), me = box('.family-self');
      const name = box('.person-heading'), center = box('.center-slot');
      const profile = box('.family-primary'), connect = box('.person-connect');
      const controls = [history, name, center, profile, connect];
      const bounds = el.getBoundingClientRect();
      const aligned = controls.every((r, i) =>
        r.width >= 44 && r.top >= bounds.top && r.bottom <= bounds.bottom &&
        r.left >= (i ? controls[i - 1].right - 1 : 0) && r.right <= innerWidth + 1);
      return { aligned, me: me.width, name: name.width, bar: [bounds.y, bounds.height],
        slots: controls.map(r => r.x), colour: getComputedStyle(el).backgroundColor };
    });
  }
  for (const width of [390, 975, 976, 1540]) {
    await page.setViewportSize({ width, height: 844 });
    await page.goto(base + '/trees/sample');
    const father = page.locator('.family-parents .person-card').filter({ hasText: 'August' });
    await father.waitFor();
    await view('Fan').click();
    const wedge = page.locator('.ancestor-fan [data-slot="2"]');
    await wedge.press('Space');
    await clear.waitFor();
    const fan = await geometry();
    assert(fan.aligned && fan.me >= 44 && fan.name >= 100 && fan.bar[1] <= 60, width + 'px Fan layout');
    await view('Places').click();
    await page.locator('.atlas').waitFor();
    assert.deepEqual(await geometry(), fan, width + 'px Fan to Places moved the person controls');
    assert.equal(await row.locator('button[title]').count(), 0, 'a native tooltip obscures a neighbouring action');
    await clear.press('Enter');
    await row.locator('.person-heading strong').filter({ hasText: 'Arlo' }).waitFor();
    assert(await profile.evaluate(el => el.matches(':focus-visible')), 'keyboard clear dropped focus');
    assert.deepEqual(await geometry(), fan, width + 'px Clear selection moved the person controls');

    await view('Family').click();
    await father.click();
    await clear.waitFor();
    assert.equal(await page.locator('.inspect-relatives:visible').count(), width >= 976 ? 1 : 0);
    if (width < 976) assert.deepEqual(await geometry(), fan, width + 'px Family preview changed the bar');
    await profile.click();
    await button(page.locator('.profile-page'), 'View places').click();
    await page.locator('.atlas').waitFor();
    assert.match(await row.locator('.person-heading strong').innerText(), /August Reed/);
    assert.deepEqual(await geometry(), fan, width + 'px profile to Places changed the bar');
    await button(page, 'Full screen').click();
    await page.locator('.family-browser[data-fullscreen]').waitFor();
    const full = await geometry();
    assert(full.aligned && full.me >= 44 && full.name >= 100, width + 'px full screen controls');
    await clear.click();
    await clear.waitFor({ state: 'hidden' });
    assert.deepEqual(await geometry(), full, width + 'px full screen clear changed the bar');
    await button(page, 'Exit full screen').click();
    await page.locator('.family-browser[data-fullscreen]').waitFor({ state: 'hidden' });
  }
  await page.close();
}

async function relationship(page, base, fr) {
  const width = page.viewportSize().width;
  await page.setViewportSize({ width, height: width > 1000 ? 1000 : 844 });
  if (fr) await page.addInitScript(() => localStorage.setItem('heirloom-theme', 'dark'));
  const operations = [], workers = [];
  page.on('worker', worker => workers.push(worker.url()));
  page.on('request', request => {
    if (request.url() === base + '/graphql') operations.push(request.postDataJSON().operationName);
  });
  // Exercise the worker path with synthetic unrelated people on a narrow layout.
  if (width === 320) await page.route('**/graphql', async route => {
    const response = await route.fetch();
    const json = await response.json();
    const persons = json.data.tree.persons;
    for (let i = 0; i < 500; i++) persons.push({ ...persons[0], id: 'synthetic' + i, firstName: 'Test' });
    return route.fulfill({ response, json });
  });
  await page.goto(base + '/trees/sample');
  await page.locator('.family-close').waitFor();
  await page.locator('.person-connect').click();
  const panel = page.locator('.connection');
  const summary = panel.locator('.connection-summary');
  const search = panel.getByRole('searchbox');
  async function choose(side, name) {
    const endpoint = panel.locator('.connection-' + side);
    const fixed = panel.locator(side === 'to' ? '.connection-from' : '.connection-to');
    const original = await fixed.innerText();
    if (await endpoint.count()) {
      await endpoint.press('Enter');
      await search.waitFor();
      assert.equal(await endpoint.getAttribute('aria-expanded'), 'true');
    } else {
      assert.equal(side, 'from');
      await search.waitFor();
    }
    assert(await search.evaluate(el => el === document.activeElement), 'Search needs focus');
    await search.fill(name);
    await search.press('Enter');
    await search.waitFor({ state: 'detached' });
    await paint(page);
    assert(await endpoint.evaluate(el => el === document.activeElement), 'Picker focus lost');
    assert.equal(await fixed.innerText(), original, 'Other person changed');
  }
  await choose('from', 'Arlo Reed');
  await choose('to', 'emilie porter');
  await summary.locator('h3').getByText(fr ? 'grand-mère' : 'grandmother', { exact: true }).waitFor();
  assert.equal(await summary.locator('h3').innerText(), fr ? 'Émilie est la grand-mère d’Arlo' : 'Émilie is Arlo’s grandmother');
  assert.equal(await summary.locator('p').innerText(), fr ? 'Arlo est le petit-fils d’Émilie' : 'Arlo is Émilie’s grandson');
  assert.equal(await panel.locator('.connection-person').count(), 3);
  assert(await panel.locator('.connection-pair').evaluate(el => getComputedStyle(el, '::before').display !== 'none'),
    'The portraits of two people should be connected');
  assert(await panel.evaluate(el => [el, ...el.querySelectorAll('button')].every(n =>
    n.scrollWidth <= n.clientWidth + 1 && n.getBoundingClientRect().height >= 44)));
  if (process.env.RELATIONSHIP_SHOTS) {
    await panel.evaluate(el => Promise.all([...el.querySelectorAll('img')].map(img => img.decode())));
    await page.screenshot({ path: process.env.RELATIONSHIP_SHOTS + '/' + width + '.png' });
  }
  assert.equal(await button(panel, fr ? 'Inverser les personnes' : 'Swap people').count(), 0);
  const to = panel.locator('.connection-to');
  await to.click();
  await search.waitFor();
  assert.equal(await panel.locator('.person-result strong').filter({ hasText: /Arlo Reed|Émilie Porter/ }).count(), 0);
  const inputY = (await search.boundingBox()).y;
  await search.fill('August');
  assert.equal((await search.boundingBox()).y, inputY, 'Filtering moved the search field');
  await panel.getByRole('searchbox', { name: /Émilie Porter/ }).waitFor();
  if (process.env.RELATIONSHIP_SHOTS) {
    await paint(page);
    await page.screenshot({ path: process.env.RELATIONSHIP_SHOTS + '/picker-' + width + '.png' });
  }
  if (width === 390) {
    await page.setViewportSize({ width, height: 412 });
    await paint(page);
    const firstMatch = await panel.locator('.person-result').first().boundingBox();
    assert(firstMatch.y + 44 <= 412, 'First match should be reachable in a short viewport');
    await page.setViewportSize({ width, height: 844 });
  }
  await search.press('ArrowDown');
  await page.keyboard.press('Escape');
  await search.waitFor({ state: 'detached' });
  assert(await to.evaluate(el => el === document.activeElement));
  assert.match(await to.innerText(), /Émilie Porter/);
  await to.click();
  await search.fill('August');
  await panel.locator('.connection-from').click();
  await panel.getByRole('searchbox', { name: /Arlo Reed/ }).waitFor();
  assert.equal(await search.inputValue(), '');
  await panel.locator('.connection-from').click();
  await search.waitFor({ state: 'detached' });
  await choose('to', 'Noa Brooks');
  await summary.locator('h3').getByText(fr ? 'partenaires' : 'partners', { exact: true }).waitFor();
  assert.equal(await summary.locator('p').count(), 0, 'Symmetric relationships should only be stated once');
  await choose('to', 'Arlo Reed');
  assert.match(await summary.innerText(), fr ? /même personne/ : /same person/);
  await choose('to', 'emery alone');
  assert.match(await summary.innerText(), fr ? /Aucun lien/ : /No recorded path/);
  await choose('from', 'ira reed');
  await choose('to', 'bea hawthorne');
  await summary.locator('h3').getByText(fr ? 'cousine germaine' : 'first cousin', { exact: true }).waitFor();
  await choose('from', 'August 1960');
  await summary.locator('h3').getByText(fr ? 'petite-fille' : 'granddaughter', { exact: true }).waitFor();
  await choose('from', 'mina reed');
  await summary.locator('h3').getByText(fr ? 'petite-nièce' : 'great-niece', { exact: true }).waitFor();
  await summary.locator('p').getByText(fr ? 'grand-tante' : 'great-aunt', { exact: true }).waitFor();
  await panel.locator('.connection-to').click();
  await search.waitFor();
  await page.goBack();
  await search.waitFor({ state: 'detached' });
  assert.match(await to.innerText(), /Bea Hawthorne/);
  assert.deepEqual(operations, ['TreeCanvas']);
  if (width === 320) assert(workers.some(url => url.includes('kinship')));
  assert(!await page.evaluate(() => /Reed|Hawthorne|Porter/.test(JSON.stringify([history.state, location.href, localStorage]))));
  await page.close();
}

async function check(browser, guest) {
  const server = createPreview({ dist, guest });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const base = 'http://127.0.0.1:' + server.address().port;
  const errors = [];
  async function open(width, locale = guest ? 'fr-CA' : 'en-CA') {
    const page = await browser.newPage({ viewport: { width, height: 800 }, reducedMotion: 'reduce',
      locale, hasTouch: width < 800, serviceWorkers: 'block' });
    page.setDefaultTimeout(6000);
    page.on('pageerror', err => errors.push(err.message));
    await page.route('**/*', route => {
      const url = new URL(route.request().url());
      if (url.origin === base) return route.continue();
      errors.push('Unexpected request to ' + url.origin);
      return route.abort();
    });
    return page;
  }
  try {
    if (browser.browserType() === chromium) await relationship(await open(guest ? 320 : 1400, 'en-CA'), base, false);
    else if (guest) await relationship(await open(390), base, true);
    await lesson(await open(guest ? 320 : 1280), base, guest);
    await lineage(await open(390), base, guest);
    if (guest) await reader(await open(375), base);
    else {
      await mixedRoles(await open(1150), base);
      await inspector(await open(1540), base, false);
      await inspector(await open(1540, 'fr-CA'), base, true);
      await selectionBar(await open(1540), base);
      const desktop = await open(1150);
      await library(desktop, base);
      await tree(desktop);
      await profileSpread(await open(1150, 'fr-CA'), base);
      await desktop.close();
      await phone(await open(375), base);
    }
    assert.deepEqual(errors, []);
  } finally {
    await Promise.all(browser.contexts().map(context => context.close()));
    await new Promise(resolve => server.close(resolve));
  }
}

(async () => {
  for (const engine of [chromium, webkit]) {
    const chrome = engine === chromium && process.env.HERITAGE_CHROMIUM === 'chrome';
    const browser = await engine.launch(chrome ? { channel: 'chrome' } : {});
    try {
      await check(browser, false);
      await check(browser, true);
      console.log(engine.name(), 'fictional workspace, profile history, tree selection and guest labels passed');
    } finally {
      await browser.close();
    }
  }
})().catch(err => { console.error(err); process.exitCode = 1; });
