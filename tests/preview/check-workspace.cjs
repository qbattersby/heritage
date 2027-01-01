// node tests/preview/check-workspace.cjs [compiled-client-directory]
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { once } = require('node:events');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const queries = require('../../application/apps/heritage-api/src/auth/viewer-queries.json');
const { createPreview, previewDist } = require('./server.cjs');
const fixture = require('../../mcp/meadow-family.json');
const { createWorkspace, openWorkspace } = require('../../mcp/storage.mjs');
const { applyChanges } = require('../../mcp/changes.mjs');
const { research } = require('../../mcp/research.mjs');

async function checkDates(store, query) {
  const { data, revision } = store.read();
  const competing = applyChanges(data, [
    { op: 'create_event', id: 'alternate', personId: 'h', type: 'BIRTH', dateValue: '1929' },
    { op: 'create_event', id: 'repeat', personId: 'f', type: 'BIRTH', dateValue: '1960', place: 'Toronto' },
    { op: 'create_person', id: 'lee', firstName: 'Lee' },
    { op: 'create_event', id: 'undated', personId: 'lee', type: 'BIRTH', place: 'Gatineau' },
    { op: 'create_event', id: 'dated', personId: 'lee', type: 'BIRTH', dateValue: 'ABT 1980' },
    { op: 'create_event', id: 'wedding', unionId: 'parents', type: 'MARRIAGE', dateValue: '1982' },
    { op: 'create_event', id: 'engaged', unionId: 'ancestors', type: 'ENGAGEMENT', dateValue: '1955' },
  ]).data;
  store.commit(revision, competing, 'Exercise conflicting and repeated dates.');
  const { tree } = await query('TreeCanvas', { id: 'sample' });
  const tools = research(competing);
  for (const personId of ['h', 'f', 'lee']) {
    const { person } = tools.get_person({ personId });
    assert.equal(tree.persons.find(p => p.id === personId).birthDate, person.birth ?? null, personId);
  }
  assert.equal(tools.get_person({ personId: 'h' }).person.birthDateConflict, true);
  const profile = (await query('PersonDetail', { id: 'h' })).person;
  assert.deepEqual(profile.events.filter(e => e.type === 'BIRTH').map(e => e.dateValue), ['14 MAR 1930', '1929']);
  assert.equal(tree.unions.find(u => u.id === 'parents').date, null);
  assert.equal(tree.unions.find(u => u.id === 'ancestors').date, '1956');

  const corrected = applyChanges(competing, [
    { op: 'update_event', id: 'birth-h', type: 'OCCUPATION', description: 'Printing' },
    { op: 'update_event', id: 'post-h', type: 'RESIDENCE' },
    { op: 'update_event', id: 'marriage-ancestors', type: 'ENGAGEMENT' },
  ]).data;
  store.commit(revision + 1, corrected, 'Reclassify the events.');
  const updated = (await query('PersonDetail', { id: 'h' })).person;
  const job = updated.events.find(e => e.id === 'birth-h');
  assert.equal(job.description, 'Printing');
  assert.equal(job.notes, null);
  assert.equal(job.citations[0].page, 'Page 12, line 9');
  const home = updated.events.find(e => e.id === 'post-h');
  assert.equal(home.description, null);
  assert.equal(home.notes, null);
  assert.equal(updated.unions[0].type, 'UNKNOWN');
  assert.equal(updated.unions[0].notes, null);
  const resolved = (await query('TreeCanvas', { id: 'sample' })).tree;
  assert.equal(resolved.persons.find(p => p.id === 'h').birthDate, '1929');
  assert.equal(resolved.unions.find(u => u.id === 'ancestors').date, null);
}

async function check(root, dist) {
  const workspace = join(root, 'demo');
  const other = join(root, 'other');
  // An identical fictional file opened as an offline snapshot must still fail.
  createWorkspace(other, fixture, 'offline-snapshot');
  assert.throws(() => createPreview({ dist, workspace: other }), /fictional Meadow Family/);
  const wrongSeed = join(root, 'wrong-seed');
  createWorkspace(wrongSeed, { ...fixture, notes: [
    { id: 'extra', personId: 'h', kind: 'research', text: 'Different fictional seed.', eventIds: [] },
  ] }, 'fictional-demo');
  assert.throws(() => createPreview({ dist, workspace: wrongSeed }), /fictional Meadow Family/);
  createWorkspace(workspace, fixture, 'fictional-demo');
  const store = openWorkspace(workspace);
  const server = createPreview({ dist, workspace, guest: false });
  try {
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    const base = 'http://127.0.0.1:' + server.address().port;
    async function query(operationName, variables = {}, expected = 200) {
      const query = queries[operationName] ?? 'mutation ' + operationName + ' { id }';
      const res = await fetch(base + '/graphql', {
        method: 'POST', headers: { 'Content-Type': 'application/json', Origin: base },
        body: JSON.stringify({ operationName, query, variables }),
      });
      const { data, errors } = await res.json();
      assert.equal(res.status, expected, operationName);
      if (expected !== 200) assert(!data && errors.length);
      return data;
    }
    assert.equal((await (await fetch(base + '/api/auth/me')).json()).role, 'MEMBER');
    for (const route of ['/trees/ancestry', '/api/media/ref-portrait-h/file', '/api/trees/sample/share',
      '/history.sqlite', '/mcp/meadow-family.json']) assert.equal((await fetch(base + route)).status, 404);
    assert.equal((await fetch(base + '/trees/sample')).status, 200);
    assert.equal((await fetch(base + '/api/media/portrait-h/file')).status, 200);
    const { trees } = await query('Trees');
    assert.deepEqual(trees.map(tree => tree.id), ['sample']);
    assert.match(trees[0].description, /Revision 0/);
    await query('PersonDetail', { id: 'ref-h' }, 404);
    await query('TreeResearch', { id: 'sample' }, 403);
    await query('UpdatePerson', { id: 'h', input: { firstName: 'No change' } }, 403);
    const before = (await query('PersonDetail', { id: 'h' })).person;
    assert.equal(before.firstName, 'August');
    assert.equal(before.photoMediaId, 'portrait-h');
    assert.equal(before.media.length, 3);
    assert.equal(before.events.find(row => row.id === 'post-h').description, 'Letterpress operator');
    assert.match(before.events.find(row => row.id === 'birth-h').notes, /names Ellis Reed/);
    assert.match(before.unions[0].notes, /wedding portrait/);

    // This is the separate writer. The running preview should see the whole
    // revision and subsequently the undo without a restart.
    const { data, revision } = store.read();
    assert.equal(revision, 0);
    data.persons.find(person => person.id === 'h').nickname = 'Auggie';
    data.persons.push({ id: 'sid', firstName: 'Sid', lastName: 'Reed' });
    data.unions.find(row => row.id === 'ancestors').children.push({ personId: 'sid', pedigree: 'ADOPTED' });
    data.sources.push({ id: 'poster', title: 'Poster collection' });
    data.events.push({ id: 'show', personId: 'h', type: 'OTHER', description: 'Poster exhibition', dateValue: '1968',
      citations: [{ sourceId: 'poster', page: 'Sheet 27', quality: 0 }] });
    data.notes.push({ id: 'life', personId: 'h', kind: 'biography', text: 'August exhibited his prints.',
      eventIds: ['show', 'marriage-ancestors'] });
    data.notes.push({ id: 'check', personId: 'h', kind: 'research', text: 'Check the date.', eventIds: [] });
    store.commit(0, data, 'Add the exhibition and research notes.');

    const updated = (await query('PersonDetail', { id: 'h' })).person;
    assert.equal(updated.nickname, 'Auggie');
    assert(updated.notes.startsWith(before.notes));
    assert.match(updated.notes, /Biography[\s\S]*August exhibited his prints\./);
    assert.match(updated.notes, /Poster collection · Sheet 27/);
    assert.match(updated.notes, /Meadow register · Page 207, line 14/);
    assert.match(updated.notes, /Research note\n\nCheck the date\./);
    const event = updated.events.find(row => row.id === 'show');
    assert.equal(event.description, 'Poster exhibition');
    assert.equal(event.citations[0].quality, 0);
    assert.equal(event.citations[0].source.title, 'Poster collection');
    assert.equal(updated.unions[0].children.find(c => c.personId === 'sid').pedigree, 'ADOPTED');
    const sid = (await query('PersonDetail', { id: 'sid' })).person;
    assert.equal(sid.parentUnions[0].id, 'ancestors');
    assert.equal(sid.sex, null);
    assert.equal((await query('TreeCanvas', { id: 'sample' })).tree.persons.length, 29);
    assert.match((await query('Trees')).trees[0].description, /Revision 1/);

    store.commit(1, store.previous(1), 'Undo the changes.');
    assert.deepEqual((await query('PersonDetail', { id: 'h' })).person, before);
    await query('PersonDetail', { id: 'sid' }, 404);
    assert.match((await query('Trees')).trees[0].description, /Revision 2/);
    await checkDates(store, query);
    // Fail closed rather than continuing to serve the previous projection.
    store.commit(store.head(), { ...fixture, tree: { ...fixture.tree, name: 'Unexpected tree' } }, 'Invalid for review.');
    await query('Trees', {}, 503);
    console.log('Fictional workspace verified on a temporary loopback port.');
  } finally {
    server.closeAllConnections();
    await new Promise(resolve => server.close(resolve));
    store.close();
  }
}

(async () => {
  const root = fs.mkdtempSync(join(tmpdir(), 'heritage-workspace-test-'));
  try { await check(root, previewDist(process.argv[2])); }
  finally { fs.rmSync(root, { recursive: true, force: true }); }
})().catch(error => { console.error(error); process.exitCode = 1; });
