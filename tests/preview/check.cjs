// node tests/preview/check.cjs [compiled-client-directory]
const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const fs = require('node:fs');
const http = require('node:http');
const vm = require('node:vm');
const path = require('node:path');
const { stripTypeScriptTypes } = require('node:module');
const { once } = require('node:events');
const queries = require('../../application/apps/heritage-api/src/auth/viewer-queries.json');
const { createPreview, previewDist } = require('./server.cjs');

function fakeStorage(entries = {}, options = {}) {
  const values = new Map(Object.entries(entries));
  const writes = [], removals = [];
  return {
    getItem(key) {
      if (options.getThrows) throw Error('Storage blocked');
      return values.has(key) ? values.get(key) : null;
    },
    setItem(key, value) {
      if (options.setThrows) throw Error('Storage blocked');
      writes.push([key, String(value)]);
      values.set(key, String(value));
    },
    removeItem(key) { removals.push(key); values.delete(key); },
    clear() { removals.push('*'); values.clear(); },
    writes, removals,
    snapshot: () => Object.fromEntries(values),
  };
}

function loadHelpers(file, from, to, names, globals) {
  const source = fs.readFileSync(path.join(__dirname, '../..', file), 'utf8');
  const start = source.indexOf(from);
  assert.notEqual(start, -1, 'Missing source start: ' + from);
  const end = source.indexOf(to, start + from.length);
  assert.notEqual(end, -1, 'Missing source end: ' + to);
  const code = stripTypeScriptTypes(source.slice(start, end));
  const results = Array.from(vm.runInNewContext(code + '\n;[' + names.join(',') + ']', { ...globals }));
  return Object.fromEntries(names.map((name, i) => [name, results[i]]));
}

function checkPreferenceStorage() {
  const bootSource = fs.readFileSync(path.join(__dirname,
    '../../application/apps/heritage-app/public/assets/heritage-theme-v1.js'), 'utf8');
  function boot(entries, systemDark = false, blocked = false) {
    const values = new Map(Object.entries(entries));
    const writes = [];
    const root = { dataset: {}, classes: new Set() };
    root.classList = { toggle(name, on) {
      if (on) root.classes.add(name); else root.classes.delete(name);
    } };
    const meta = { content: '' };
    vm.runInNewContext(bootSource, {
      localStorage: {
        getItem(key) { if (blocked) throw Error('Storage blocked'); return values.has(key) ? values.get(key) : null; },
        setItem(key, value) { writes.push([key, value]); },
        removeItem(key) { writes.push([key, null]); },
      },
      matchMedia: () => ({ matches: systemDark }),
      document: {
        documentElement: root,
        querySelector: selector => selector === 'meta[name=theme-color]' ? meta : null,
      },
    }, { filename: 'heritage-theme-v1.js' });
    return { preference: root.dataset.preference, dark: root.classes.has('dark'), meta: meta.content,
      snapshot: Object.fromEntries(values), writes };
  }
  assert.deepEqual(boot({ 'heirloom-theme': 'dark' }), {
    preference: 'dark', dark: true, meta: '#111a26', snapshot: { 'heirloom-theme': 'dark' }, writes: [],
  }, 'Boot theme script must apply the legacy key before first paint and leave it intact');
  assert.deepEqual(boot({ 'heritage-theme': 'system' }, true), {
    preference: 'system', dark: true, meta: '#111a26', snapshot: { 'heritage-theme': 'system' }, writes: [],
  });
  assert.deepEqual(boot({ 'heritage-theme': 'light', 'heirloom-theme': 'dark' }), {
    preference: 'light', dark: false, meta: '#f8f5ef',
    snapshot: { 'heritage-theme': 'light', 'heirloom-theme': 'dark' }, writes: [],
  }, 'Boot theme script must prefer the new key');
  assert.equal(boot({ 'heritage-theme': 'dark', 'heirloom-theme': 'light' }).dark, true);
  assert.deepEqual(boot({ 'heritage-theme': 'sepia', 'heirloom-theme': 'dark' }), {
    preference: 'light', dark: false, meta: '#f8f5ef',
    snapshot: { 'heritage-theme': 'sepia', 'heirloom-theme': 'dark' }, writes: [],
  }, 'Boot theme script must only fall back when the new key is absent');
  assert.equal(boot({}).preference, 'light');
  assert.equal(boot({ 'heirloom-theme': 'dark' }, false, true).preference, 'light');

  const themeFile = 'application/apps/heritage-app/src/lib/theme.tsx';
  const theme = storage => loadHelpers(themeFile,
    "const key = 'heritage-theme';", 'const media = window.matchMedia',
    ['key', 'legacyKey', 'readPreference', 'savePreference', 'affectsPreference', 'eventPreference'],
    { localStorage: storage });
  assert.equal(theme(fakeStorage({ 'heirloom-theme': 'dark' })).readPreference(), 'dark');
  assert.equal(theme(fakeStorage({ 'heritage-theme': 'light', 'heirloom-theme': 'dark' })).readPreference(), 'light');
  assert.equal(theme(fakeStorage({ 'heritage-theme': 'dark', 'heirloom-theme': 'light' })).readPreference(), 'dark');
  assert.equal(theme(fakeStorage({ 'heirloom-theme': 'system' })).readPreference(), 'system');
  assert.equal(theme(fakeStorage({ 'heritage-theme': 'sepia', 'heirloom-theme': 'dark' })).readPreference(), 'light');
  assert.equal(theme(fakeStorage({})).readPreference(), 'light');
  assert.equal(theme(fakeStorage({ 'heirloom-theme': 'dark' }, { getThrows: true })).readPreference(), 'light');
  {
    const storage = fakeStorage({ 'heirloom-theme': 'light' });
    const helpers = theme(storage);
    helpers.savePreference('dark');
    assert.deepEqual(storage.writes, [['heritage-theme', 'dark']]);
    assert.deepEqual(storage.removals, []);
    assert.deepEqual(storage.snapshot(), { 'heirloom-theme': 'light', 'heritage-theme': 'dark' });
    assert.equal(helpers.affectsPreference('heritage-theme'), true);
    assert.equal(helpers.affectsPreference('heirloom-theme'), true);
    assert.equal(helpers.affectsPreference(null), true);
    assert.equal(helpers.affectsPreference('heritage-lang'), false);
  }
  assert.equal(theme(fakeStorage({ 'heirloom-theme': 'light' }))
    .eventPreference({ key: 'heritage-theme', newValue: 'dark' }), 'dark');
  assert.equal(theme(fakeStorage({ 'heirloom-theme': 'dark' }))
    .eventPreference({ key: 'heritage-theme', newValue: null }), 'dark',
  'Removing the new theme key must fall back to the preserved legacy key');
  assert.equal(theme(fakeStorage({ 'heritage-theme': 'light', 'heirloom-theme': 'light' }))
    .eventPreference({ key: 'heirloom-theme', newValue: 'dark' }), 'light',
  'A legacy theme event must not override a present new key');
  assert.equal(theme(fakeStorage({}))
    .eventPreference({ key: 'heirloom-theme', newValue: 'dark' }), 'dark');
  assert.equal(theme(fakeStorage({ 'heirloom-theme': 'dark' }))
    .eventPreference({ key: null, newValue: null }), 'light');
  assert.doesNotThrow(() => theme(fakeStorage({}, { setThrows: true })).savePreference('dark'));

  const i18nFile = 'application/apps/heritage-app/src/lib/i18n.tsx';
  const language = (storage, navigatorLanguage = 'en-CA') => loadHelpers(i18nFile,
    "const langKey = 'heritage-lang';", 'const translations = {',
    ['readLang', 'saveLang', 'detectLang'], {
      localStorage: storage, navigator: { language: navigatorLanguage },
    });
  assert.equal(language(fakeStorage({ 'heirloom-lang': 'fr' })).detectLang(), 'fr');
  assert.equal(language(fakeStorage({ 'heirloom-lang': 'fr' }), 'en-CA').readLang(), 'fr');
  assert.equal(language(fakeStorage({ 'heritage-lang': 'en', 'heirloom-lang': 'fr' })).detectLang(), 'en');
  assert.equal(language(fakeStorage({ 'heritage-lang': 'fr' })).detectLang(), 'fr');
  assert.equal(language(fakeStorage({}), 'fr-CA').detectLang(), 'fr');
  assert.equal(language(fakeStorage({}), 'en-CA').detectLang(), 'en');
  {
    const storage = fakeStorage({ 'heritage-lang': 'de', 'heirloom-lang': 'fr' });
    const helpers = language(storage);
    assert.equal(helpers.readLang(), null);
    assert.equal(helpers.detectLang(), 'en', 'Only an absent new language key falls back to the old one');
  }
  assert.equal(language(fakeStorage({ 'heirloom-lang': 'fr' }, { getThrows: true }), 'en-CA').detectLang(), 'en');
  {
    const storage = fakeStorage({ 'heirloom-lang': 'en' });
    language(storage).saveLang('fr');
    assert.deepEqual(storage.writes, [['heritage-lang', 'fr']]);
    assert.deepEqual(storage.removals, []);
    assert.deepEqual(storage.snapshot(), { 'heirloom-lang': 'en', 'heritage-lang': 'fr' });
  }
  assert.doesNotThrow(() => language(fakeStorage({}, { setThrows: true })).saveLang('fr'));

  const canvasFile = 'application/apps/heritage-app/src/components/tree2d/TreeCanvas.tsx';
  const collapsed = storage => loadHelpers(canvasFile,
    "const collapsedPrefix = 'heritage-collapsed-';", 'type Interaction =',
    ['collapsedKey', 'legacyCollapsedKey', 'readCollapsed', 'saveCollapsed'],
    { localStorage: storage });
  assert.equal(collapsed(fakeStorage({})).collapsedKey('sample'), 'heritage-collapsed-sample');
  assert.equal(collapsed(fakeStorage({})).legacyCollapsedKey('sample'), 'heirloom-collapsed-sample');
  assert.deepEqual([...collapsed(fakeStorage({ 'heirloom-collapsed-sample': '["children"]' }))
    .readCollapsed('sample')], ['children']);
  assert.deepEqual([...collapsed(fakeStorage({
    'heritage-collapsed-sample': '["a","b"]', 'heirloom-collapsed-sample': '["children"]',
  })).readCollapsed('sample')], ['a', 'b']);
  assert.deepEqual([...collapsed(fakeStorage({
    'heritage-collapsed-sample': '', 'heirloom-collapsed-sample': '["children"]',
  })).readCollapsed('sample')], [], 'An empty new key is still preferred over the old key');
  assert.deepEqual([...collapsed(fakeStorage({
    'heritage-collapsed-sample': '{broken', 'heirloom-collapsed-sample': '["children"]',
  })).readCollapsed('sample')], [], 'A corrupt new key must not read the old key');
  assert.deepEqual([...collapsed(fakeStorage({
    'heirloom-collapsed-sample': '{broken',
  })).readCollapsed('sample')], []);
  assert.deepEqual([...collapsed(fakeStorage({
    'heirloom-collapsed-sample': '["children"]',
  }, { getThrows: true })).readCollapsed('sample')], []);
  {
    const storage = fakeStorage({ 'heirloom-collapsed-sample': '["children"]' });
    const helpers = collapsed(storage);
    helpers.saveCollapsed('sample', new Set(['a', 'b']));
    assert.deepEqual(storage.writes, [['heritage-collapsed-sample', '["a","b"]']]);
    assert.deepEqual(storage.removals, []);
    assert.deepEqual(storage.snapshot(), {
      'heirloom-collapsed-sample': '["children"]', 'heritage-collapsed-sample': '["a","b"]',
    });
  }
  assert.doesNotThrow(() => collapsed(fakeStorage({}, { setThrows: true }))
    .saveCollapsed('sample', new Set(['a'])));
  console.log('Legacy preference keys verified for boot theme, language and collapsed branches.');
}

async function checkEventOwnership(graphql, guest) {
  const rejected = guest ? 403 : 400;
  const allowed = guest ? 403 : 200;
  const read = async () => ({
    person: (await graphql('PersonDetail', { id: 'h' })).person.events,
    union: (await graphql('UnionDetail', { id: 'ancestors' })).union.events,
    reference: (await graphql('PersonDetail', { id: 'ref-h' })).person.events,
  });
  const before = await read();
  const personId = 'h', unionId = 'ancestors';
  for (const input of [
    { type: 'BIRTH' }, { personId, unionId, type: 'BIRTH' }, { personId: 'missing', type: 'BIRTH' },
    { personId, type: 'MARRIAGE' }, { personId, type: 'MARRIAGE_BANNS' }, { unionId, type: 'BIRTH' },
    { personId, type: 'UNKNOWN' }, { unionId, type: 'OTHER' }, { personId, type: 'OTHER', description: '' },
    { personId, type: 'BURIAL', dateValue: 2007 }, { unionId, type: 'ENGAGEMENT', dateSort: 'invalid' },
  ]) await graphql('CreateEvent', { input }, rejected);
  for (const [id, input] of [
    ['birth-h', { type: 'DIVORCE' }], ['marriage-ancestors', { type: 'OCCUPATION' }],
    ['birth-h', { type: 'OTHER', description: null }], ['birth-h', { type: 'UNREGISTERED' }],
    ['birth-h', { type: null }], ['birth-h', { place: ['Toronto'] }], ['birth-h', { type: 'DEATH', notes: 42 }],
    ['birth-h', { personId: 'ref-h' }], ['birth-h', { unionId }], ['marriage-ancestors', { personId }],
    ['birth-h', { description: 'x'.repeat(501) }],
  ]) await graphql('UpdateEvent', { id, input: { dateValue: '1810', ...input } }, rejected);
  assert.deepEqual(await read(), before, 'Rejected event requests must leave the original records untouched');

  const person = await graphql('CreateEvent', { input: { personId, type: 'OTHER', description: 'First print' } }, allowed);
  const union = await graphql('CreateEvent', { input: { unionId, type: 'ENGAGEMENT', dateValue: '1955' } }, allowed);
  await graphql('UpdateEvent', { id: 'birth-h', input: { notes: 'Checked page 12' } }, allowed);
  if (guest) {
    assert.deepEqual(await read(), before, 'A guest must never change a record');
    return;
  }
  const personalId = person.createEvent.id;
  const sharedId = union.createEvent.id;
  await graphql('UpdateEvent', { id: personalId, input: { notes: 'Signed in blue ink' } });
  await graphql('UpdateEvent', { id: sharedId, input: { type: 'OTHER', description: 'Family reunion' } });
  await graphql('UpdateEvent', { id: personalId, input: { description: null } }, rejected);
  await graphql('UpdateEvent', { id: sharedId, input: { description: '' } }, rejected);
  const saved = await read();
  assert.deepEqual(saved.reference, before.reference);
  assert.equal(saved.person.find(e => e.id === 'birth-h').notes, 'Checked page 12');
  assert.equal(saved.person.find(e => e.id === personalId).description, 'First print');
  assert.equal(saved.person.find(e => e.id === personalId).notes, 'Signed in blue ink');
  assert.equal(saved.union.find(e => e.id === sharedId).description, 'Family reunion');
  const { createUnion } = await graphql('CreateUnion', { input: { treeId: 'sample', type: 'MARRIAGE' } });
  await graphql('CreateEvent', { input: { unionId: createUnion.id, type: 'ENGAGEMENT', dateValue: '1986' } });
  const { tree } = await graphql('TreeCanvas', { id: 'sample' });
  assert.equal(tree.unions.find(u => u.id === createUnion.id).date, '1986');
}

async function check(dist, guest) {
  const server = createPreview({ dist, guest });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const { address, port } = server.address();
  assert.equal(address, '127.0.0.1');
  const base = 'http://' + address + ':' + port;
  const get = route => fetch(base + route);

  async function graphql(operationName, variables = {}, status = 200) {
    const kind = operationName === 'TreeResearch' ? 'query' : 'mutation';
    const query = queries[operationName] ?? kind + ' ' + operationName + ' { id }';
    const res = await fetch(base + '/graphql', {
      method: 'POST', headers: { 'Content-Type': 'application/json', Origin: base },
      body: JSON.stringify({ operationName, query, variables }),
    });
    const { data, errors } = await res.json();
    assert.equal(res.status, status, operationName);
    if (status === 200) assert(data && !errors, operationName);
    else assert(!data && errors.length);
    return data;
  }
  try {
    assert.deepEqual(await (await get('/api/auth/status')).json(), {
      setupRequired: false, passkeysEnabled: false, invitationsEnabled: false,
    });
    const user = await (await get('/api/auth/me')).json();
    assert.equal(user.role, guest ? 'MEMBER' : 'ADMIN');
    if (guest) assert.deepEqual(user.treeRoles, { sample: 'VIEWER', ancestry: 'VIEWER' });
    assert.equal((await get('/api/trees/sample/tasks')).status, guest ? 403 : 200);
    const administration = await get('/api/auth/administration');
    assert.equal(administration.status, guest ? 403 : 200);
    if (!guest) {
      const { currentUserId, trees, users } = await administration.json();
      assert.equal(currentUserId, user.id);
      assert.deepEqual(trees.map(tree => tree.id), ['sample', 'ancestry']);
      assert.deepEqual(users.find(person => person.role === 'MEMBER').memberships, [
        { treeId: 'sample', role: 'VIEWER' }, { treeId: 'ancestry', role: 'VIEWER' },
      ]);
    }
    const lesson = await get('/guide');
    assert.equal(lesson.status, 200);
    assert.match(lesson.headers.get('content-security-policy'), /script-src 'self'/);
    assert.match(await lesson.text(), /lesson.js/);
    for (const file of ['/lesson.css', '/lesson.js']) assert.equal((await get(file)).status, 200, file);
    if (fs.existsSync(path.join(dist, 'heritage-source.tar.gz'))) {
      const archive = await get('/heritage-source.tar.gz');
      assert.equal(archive.status, 200);
      assert.equal(archive.headers.get('content-disposition'), 'attachment; filename="heritage-source.tar.gz"');
      const downloaded = createHash('sha256').update(Buffer.from(await archive.arrayBuffer())).digest('hex');
      assert.equal(downloaded, createHash('sha256').update(fs.readFileSync(path.join(dist, 'heritage-source.tar.gz'))).digest('hex'));
    }
    assert.equal((await get('/docs/operations.md')).status, 404);
    const index = await get('/trees');
    assert.match(index.headers.get('content-security-policy'), /connect-src 'self'/);
    const html = await index.text();
    const assets = [...html.matchAll(/(?:src|href)="(\/assets\/[^"]+)"/g)].map(match => match[1]);
    assert(assets.some(asset => asset.startsWith('/assets/index-')));
    for (const asset of assets) assert.equal((await get(asset)).status, 200, asset);
    const photos = fs.readdirSync(path.join(dist, 'assets')).filter(name => name.endsWith('.webp'));
    assert.equal(photos.length, 5, 'Expected two cover sizes for each tree and the guide photo');
    for (const photo of photos) {
      const response = await get('/assets/' + photo);
      assert.equal(response.status, 200, photo);
      assert.equal(response.headers.get('content-type'), 'image/webp');
      assert.equal(Buffer.from(await response.arrayBuffer()).toString('ascii', 8, 12), 'WEBP');
    }
    for (const route of ['/', '/account', '/administration', '/login', '/trees/sample', '/trees/ancestry', '/trees/'])
      assert.equal(await (await get(route)).text(), html);
    for (const route of ['/trees/invalid', '/.env', '/package.json', '/assets/.env', '/api/assistant/chat/stream',
      '/assets/%2e%2e/package.json', '/assets/%2Fetc', '/api/trees/sample/gedcom',
      '/portraits.jpg', '/api/media/portraits.jpg/file', '/api/media/portrait-x/file',
      '/api/media/ref-portrait-x/file', '/api/media/%2e%2e%2fmeadow.cjs/file'])
      assert.equal((await get(route)).status, 404, route);
    const invalidHost = http.request({ host: address, port, path: '/trees', headers: { Host: 'other.invalid' } });
    invalidHost.end();
    const [denied] = await once(invalidHost, 'response');
    denied.resume();
    assert.equal(denied.statusCode, 403);
    assert.equal((await fetch(base + '/graphql', { method: 'POST', headers: { Origin: 'https://other.invalid' } })).status, 403);
    assert.equal((await fetch(base + '/graphql', { method: 'POST', body: '{}' })).status, 415);
    assert.equal((await fetch(base + '/api/media/upload', { method: 'POST', body: '' })).status, 404);
    assert.equal((await get('/api/auth/members/sample')).status, guest ? 404 : 200);
    assert.equal((await get('/api/auth/invitations/pending/sample')).status, guest ? 404 : 200);

    const { trees } = await graphql('Trees');
    assert.deepEqual(trees.map(t => [t.name, t.persons.length]), [['Meadow Family', 28], ['Full Ancestry Tree', 44]]);
    for (const summary of trees) {
      const { tree } = await graphql('TreeCanvas', { id: summary.id });
      const prefix = summary.id === 'ancestry' ? 'ref-' : '';
      const arlo = tree.persons.find(p => p.id === prefix + 'a');
      assert.equal(arlo.photoMediaId, prefix + 'portrait-a');
      const portrait = await get('/api/media/' + arlo.photoMediaId + '/file');
      assert.equal(portrait.status, 200);
      assert.equal(portrait.headers.get('content-type'), 'image/svg+xml');
      const portraitSvg = await portrait.text();
      const embedded = /<image width="1254" height="1254" href="data:image\/jpeg;base64,([^"]+)"\/>/.exec(portraitSvg);
      assert(embedded && portraitSvg.includes('viewBox="2 2 414 414"'), 'Expected Arlo’s portrait viewport');
      assert.equal((portraitSvg.match(/href=/g) || []).length, 1);
      assert(Buffer.from(embedded[1], 'base64').equals(fs.readFileSync(path.join(__dirname, 'portraits.jpg'))),
        'The portrait must use only the local fictional sheet');
      const ids = new Set(tree.persons.map(p => p.id));
      assert.equal(ids.size, summary.persons.length);
      assert(guest ? tree.mySelfPersonId === null : ids.has(tree.mySelfPersonId));
      const { tree: { sources } } = await graphql('TreeSources', { id: tree.id });
      const sourceIds = new Set(sources.map(source => source.id));
      const records = await graphql('TreeResearch', { id: tree.id }, guest ? 403 : 200);
      if (!guest) {
        assert.equal(records.tree.persons.length, ids.size);
        assert.equal(records.tree.unions.length, tree.unions.length);
      }
      for (const union of tree.unions) {
        const { union: detail } = await graphql('UnionDetail', { id: union.id });
        assert.equal(detail.treeId, tree.id);
        assert(detail.partners.every(p => ids.has(p.id)));
        assert(detail.children.every(c => ids.has(c.personId) && c.person.id === c.personId));
      }
      for (const id of ids) {
        const { person } = await graphql('PersonDetail', { id });
        assert.equal(person.treeId, tree.id);
        assert(person.unions.every(u => u.partners.some(p => p.id === id)));
        assert(person.events.every(e => e.citations.every(c => sourceIds.has(c.source.id))));
      }
    }
    const { person } = await graphql('PersonDetail', { id: 'h' });
    const birth = person.events.find(e => e.type === 'BIRTH');
    assert.equal(birth.dateValue, '14 MAR 1930');
    assert.match(birth.place, /Montréal/);
    assert.equal(birth.citations[0].source.title, 'Meadow register');
    assert.equal(birth.citations[0].page, 'Page 12, line 9');
    assert(person.unions[0].partners.some(p => p.firstName === 'Émilie'));
    for (const media of person.media) {
      const artwork = await get('/api/media/' + media.id + '/file');
      if (media.type === 'IMAGE') {
        assert.equal(artwork.headers.get('content-type'), 'image/webp');
        assert.equal(Buffer.from(await artwork.arrayBuffer()).toString('ascii', 8, 12), 'WEBP');
      } else {
        assert.equal(artwork.headers.get('content-type'), 'image/svg+xml');
        assert.match(await artwork.text(), /^<svg/);
      }
    }
    const younger = (await graphql('PersonDetail', { id: 'f' })).person;
    assert.match(younger.events[0].place, /Toronto/);
    assert.equal(younger.events[0].citations.length, 0);
    await checkEventOwnership(graphql, guest);
    const editStatus = guest ? 403 : 200;
    await graphql('UpdatePerson', { id: 'a', input: { firstName: 'Arlie' } }, editStatus);
    const after = (await graphql('TreeCanvas', { id: 'sample' })).tree.persons.find(p => p.id === 'a');
    assert.equal(after.firstName, guest ? 'Arlo' : 'Arlie');
    const reference = (await graphql('PersonDetail', { id: 'ref-a' })).person;
    assert.equal(reference.firstName, 'Arlo');
    await graphql('UpdatePerson', { id: 'a', input: { phone: 'No contact information' } }, guest ? 403 : 400);
    await graphql('DeleteTree', { id: 'sample' }, guest ? 403 : 400);
    await graphql('PersonDetail', { id: 'missing' }, 404);
    if (!guest) {
      const { createPerson: separate } = await graphql('CreatePerson', { input: {
        treeId: 'sample', firstName: 'Ari', lastName: 'Cove', address: null, email: null, phone: null, sex: 'NON_BINARY',
      } });
      assert.equal((await graphql('PersonDetail', { id: separate.id })).person.firstName, 'Ari');
      const { createPerson: child } = await graphql('CreatePerson', { input: { treeId: 'sample', sex: 'FEMALE' } });
      await graphql('AddUnionChild', { input: { unionId: 'children', personId: child.id } });
      const { createEvent: event } = await graphql('CreateEvent', { input: {
        type: 'BIRTH', personId: child.id, dateValue: '2020', place: 'Halifax, Nova Scotia, Canada',
      } });
      await graphql('CreateCitation', { input: { eventId: event.id, sourceId: 's' } });
      await graphql('CreateCitation', { input: { eventId: event.id, sourceId: 'ref-s' } }, 400);
      const saved = (await graphql('PersonDetail', { id: child.id })).person;
      assert.equal(saved.parentUnions[0].id, 'children');
      assert.equal(saved.events[0].citations[0].source.title, 'Meadow register');
    }
    const logout = await fetch(base + '/api/auth/logout', { method: 'POST', headers: { Origin: base } });
    assert.deepEqual(await logout.json(), { ok: true });
    const cookie = logout.headers.get('set-cookie');
    assert.match(cookie, /; Path=\/; HttpOnly; SameSite=Strict$/);
    const cookieHeader = { Cookie: cookie.split(';')[0] };
    for (const route of ['/api/auth/me', '/api/media/portrait-a/file'])
      assert.equal((await fetch(base + route, { headers: cookieHeader })).status, 401, route);
    assert.equal((await fetch(base + '/graphql', { method: 'POST', headers: cookieHeader })).status, 401);
    assert.equal((await get('/api/auth/me')).status, 200, 'Sign out should affect only its browser session');
    console.log((guest ? 'Guest' : 'Owner') + ' preview verified on temporary loopback port.');
  } finally {
    server.closeAllConnections();
    server.close();
  }
}

(async () => {
  checkPreferenceStorage();
  const dist = previewDist(process.argv[2]);
  const tmp = fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'heritage-preview-test-'));
  try {
    const source = Buffer.from('synthetic archive');
    const sourceSha256 = createHash('sha256').update(source).digest('hex');
    const directory = 'preview-' + sourceSha256.slice(0, 16);
    const selected = path.join(tmp, directory);
    const index = path.join(selected, 'index.html');
    fs.mkdirSync(path.join(selected, 'assets'), { recursive: true });
    fs.writeFileSync(index, 'compiled app');
    fs.writeFileSync(path.join(selected, 'heritage-source.tar.gz'), source);
    assert.throws(() => previewDist(undefined, tmp), /preview:build/);
    const files = { 'index.html': createHash('sha256').update('compiled app').digest('hex'), 'heritage-source.tar.gz': sourceSha256 };
    fs.writeFileSync(path.join(tmp, 'preview.json'), JSON.stringify({ directory, files, sourceSha256 }));
    assert.equal(previewDist(undefined, tmp), selected);
    fs.writeFileSync(index, 'modified app');
    assert.throws(() => previewDist(undefined, tmp), /preview:build/);
    assert.equal(fs.readFileSync(index, 'utf8'), 'modified app');
  } finally {
    fs.rmSync(tmp, {recursive: true, force: true});
  }
  await check(dist, false);
  await check(dist, true);
})().catch(error => { console.error(error); process.exitCode = 1; });
