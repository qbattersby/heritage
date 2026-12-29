// Heritage Family. AGPL-3.0-only. Only temporary, fictional working copies.
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { chmodSync, existsSync, linkSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync,
  renameSync, rmSync, symlinkSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { Worker } from 'node:worker_threads';
import { QueryError } from './research.mjs';
import { load } from './schema.mjs';
import { createWorkspace, openWorkspace, restoreBackup } from './storage.mjs';

const baseline = 'revision-00000000.heirloom';
const firstEdit = 'revision-00000001.heirloom';
const secondEdit = 'revision-00000002.heirloom';

function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), 'heirloom-history-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const directory = join(root, 'meadow');
  const { mode, ...data } = load(['--demo']);
  return { root, directory, data, origin: mode, file: join(directory, 'history.sqlite') };
}

test('Revision history survives reopening, restores append new revisions, readers see committed data', t => {
  const { directory, data, origin, file } = fixture(t);
  const initial = createWorkspace(directory, data, origin);
  assert.equal(lstatSync(directory).mode & 0o777, 0o700);
  assert.equal(lstatSync(file).mode & 0o777, 0o600);
  assert.equal(initial.revision, 0);
  assert.deepEqual(initial.data.notes, []);
  const writer = openWorkspace(directory);
  const viewer = openWorkspace(directory, { readOnly: true, origin });
  t.after(() => viewer.close());
  assert.equal(viewer.origin, origin);
  assert.equal(viewer.head(), 0);
  assert.deepEqual(viewer.read(), initial);
  assert.throws(() => writer.previous(0), /no earlier revision/i);
  assert.throws(() => viewer.commit(0, data, 'Blocked'), /read-only/i);

  const draft = writer.read().data;
  draft.notes.push({ id: 'proof', personId: 'h', text: 'An entry in Montréal.', kind: 'biography', eventIds: ['birth-h'] });
  draft.events[0].description = 'Fictional entry';
  assert.deepEqual(viewer.read(), initial);
  const saved = writer.commit(0, draft, '  Add a sourced biography  ');
  assert.equal(saved.revision, 1);
  assert.equal(viewer.head(), 1);
  assert.deepEqual(viewer.read(), saved);
  assert.deepEqual(viewer.read(0), initial);
  assert.deepEqual(viewer.previous(1), initial.data);
  assert.throws(() => writer.previous(0), /changed/);
  assert.throws(() => writer.commit(0, data, 'Stale'), /changed/);
  const restored = writer.commit(1, writer.previous(1), 'Restore the starting tree');
  assert.deepEqual(restored.data, initial.data);
  assert.equal(restored.revision, 2);
  writer.close();

  const reopened = openWorkspace(directory);
  t.after(() => reopened.close());
  assert.equal(reopened.head(), 2);
  assert.deepEqual(reopened.read(), restored);
  assert.deepEqual(reopened.previous(2), saved.data);
  assert.deepEqual(reopened.read(1), saved);
  const { items, nextOffset } = reopened.history({ limit: 2 });
  assert.equal(nextOffset, 2);
  assert.deepEqual(items.map(item => item.revision), [2, 1]);
  assert.equal(items[1].summary, 'Add a sourced biography');
  for (const item of items) {
    assert.deepEqual(Object.keys(item).sort(), ['createdAt', 'revision', 'summary']);
    assert.equal(new Date(item.createdAt).toISOString(), item.createdAt);
  }
  const tail = reopened.history({ offset: nextOffset, limit: 2 });
  assert.deepEqual(tail.items.map(item => item.revision), [0]);
  assert.equal(tail.nextOffset, null);
  for (const bad of [-1, 3, '1', 1.1, null, 'PRIVATE_INPUT']) {
    assert.throws(() => reopened.read(bad), error => error instanceof QueryError && !error.message.includes('PRIVATE_INPUT'));
  }
  for (const bad of [{ offset: -1 }, { offset: 0.1 }, { limit: 11 }, { limit: 0 }])
    assert.throws(() => reopened.history(bad), QueryError);
});

test('Two agents preview the same revision concurrently and exactly one can publish it', async t => {
  const { directory, data, origin } = fixture(t);
  createWorkspace(directory, data, origin);
  // A barrier ensures both agents read revision zero before either writes.
  const script = `
    import { parentPort, workerData } from 'node:worker_threads';
    import { openWorkspace } from '${new URL('./storage.mjs', import.meta.url).href}';
    const db = openWorkspace(workerData.directory);
    const { revision, data } = db.read();
    data.persons[0].nickname = workerData.name;
    parentPort.once('message', () => {
      try { parentPort.postMessage(db.commit(revision, data, workerData.name).revision); }
      catch (error) { parentPort.postMessage(error.message); }
      finally { db.close(); }
    });
    parentPort.postMessage(revision);`;
  const workers = ['Alpha', 'Beta'].map(name => new Worker(
    new URL('data:text/javascript,' + encodeURIComponent(script)), { workerData: { directory, name } }));
  t.after(() => Promise.all(workers.map(worker => worker.terminate())));
  const results = () => Promise.all(workers.map(worker => once(worker, 'message').then(([value]) => value)));
  assert.deepEqual(await results(), [0, 0]);
  const pending = results();
  for (const worker of workers) worker.postMessage('publish');
  const response = await pending;
  assert.equal(response.filter(value => value === 1).length, 1);
  assert.match(response.find(value => value !== 1), /working copy changed/);
  const db = openWorkspace(directory);
  t.after(() => db.close());
  assert.equal(db.head(), 1);
  assert.equal(db.read().data.persons[0].nickname, response[0] === 1 ? 'Alpha' : 'Beta');
  assert.equal(db.history().items.length, 2);
  assert.deepEqual(readdirSync(directory + '.backups').sort(), [baseline, firstEdit]);
  assert.deepEqual(restoreBackup(join(directory + '.backups', firstEdit), directory + '-recovered'), db.read());
});

test('Invalid, oversized and cross-tree changes leave the complete prior revision intact', t => {
  const { directory, data } = fixture(t);
  assert.throws(() => createWorkspace(directory, data, 'other'), QueryError);
  assert.throws(() => createWorkspace(directory, { ...data, invalid: true }, 'fictional-demo'));
  assert(!existsSync(directory));
  const initial = createWorkspace(directory, data, 'offline-snapshot');
  assert.throws(() => openWorkspace(directory, { origin: 'fictional-demo', readOnly: true }), /origin/);
  const db = openWorkspace(directory);
  t.after(() => db.close());
  assert.equal(db.origin, 'offline-snapshot');
  assert.throws(() => db.commit(0, { ...data, tree: { ...data.tree, id: 'other' } }, 'Wrong tree'), /open tree/);
  assert.throws(() => db.commit(0, { ...data, persons: [] }, 'Invalid'));
  for (const summary of ['   ', 'A\nB', 'x'.repeat(241), null])
    assert.throws(() => db.commit(0, data, summary), QueryError);
  const text = '記'.repeat(4000);
  const notes = Array.from({ length: 2800 }, (_, i) => ({
    personId: 'h', id: 'n' + i, text, kind: 'research', eventIds: [],
  }));
  assert.throws(() => db.commit(0, { ...data, notes }, 'Too many bytes'), /32 MiB/);
  assert.deepEqual(db.read(), initial);
  assert.equal(db.history().items.length, 1);
});

test('A workspace never follows links, reuses a directory, or opens shared files', t => {
  const { root, directory, file, data, origin } = fixture(t);
  const create = path => createWorkspace(path, data, origin);
  const refuse = action => assert.throws(action, error =>
    error instanceof QueryError && !error.message.includes(root) && !error.message.includes('PRIVATE_INPUT'));
  refuse(() => create('relative'));
  refuse(() => create(root + '/x/../meadow'));
  const parent = join(root, 'PRIVATE_INPUT');
  mkdirSync(parent);
  refuse(() => create(parent));
  const alias = join(root, 'alias');
  symlinkSync(parent, alias);
  refuse(() => create(join(alias, 'new')));
  assert(!existsSync(join(parent, 'new')));
  create(directory);
  const original = readFileSync(file);
  refuse(() => create(directory));
  const redirect = join(root, 'redirect');
  symlinkSync(root, redirect);
  refuse(() => openWorkspace(join(redirect, 'meadow')));
  symlinkSync(directory, join(root, 'other'));
  refuse(() => openWorkspace(join(root, 'other')));
  chmodSync(directory, 0o755);
  refuse(() => openWorkspace(directory));
  chmodSync(directory, 0o700);
  chmodSync(file, 0o640);
  refuse(() => openWorkspace(directory));
  chmodSync(file, 0o600);
  const target = join(root, 'copy');
  renameSync(file, target);
  refuse(() => openWorkspace(directory));
  assert(!existsSync(file));
  symlinkSync(target, file);
  refuse(() => openWorkspace(directory));
  unlinkSync(file);
  linkSync(target, file);
  refuse(() => openWorkspace(directory));
  unlinkSync(file);
  renameSync(target, file);
  writeFileSync(target, 'PRIVATE_INPUT');
  symlinkSync(target, file + '-journal');
  refuse(() => openWorkspace(directory));
  assert.equal(readFileSync(target, 'utf8'), 'PRIVATE_INPUT');
  assert.deepEqual(readFileSync(file), original);
});

test('A separate copy of each revision survives database loss and restores into a fresh workspace', t => {
  const { directory, data, origin, file, root } = fixture(t);
  const initial = createWorkspace(directory + '/', data, origin);
  const folder = directory + '.backups';
  assert.equal(lstatSync(folder).mode & 0o777, 0o700);
  assert.equal(lstatSync(join(folder, baseline)).mode & 0o777, 0o600);
  const baseBytes = readFileSync(join(folder, baseline));
  const db = openWorkspace(directory);
  const next = db.read().data;
  next.notes.push({ id: 'story', kind: 'biography', personId: 'h', text: 'A first story.', eventIds: ['birth-h'] });
  const saved = db.commit(0, next, 'First story');
  const savedBytes = readFileSync(join(folder, firstEdit));
  db.commit(1, db.previous(1), 'Undo the story');
  db.close();
  assert.deepEqual(readdirSync(folder).sort(), [baseline, firstEdit, secondEdit]);
  assert.deepEqual(readFileSync(join(folder, baseline)), baseBytes);
  assert.deepEqual(readFileSync(join(folder, firstEdit)), savedBytes);
  // Simulate losing the disposable database. No archive needs the database or
  // another revision to restore all the records, including notes and evidence.
  unlinkSync(file);
  assert.throws(() => restoreBackup(join(folder, firstEdit), directory), QueryError);
  const recovered = join(root, 'recovered');
  assert.deepEqual(restoreBackup(join(folder, firstEdit), recovered), saved);
  const reader = openWorkspace(recovered, { readOnly: true, origin: 'fictional-demo' });
  t.after(() => reader.close());
  assert.deepEqual(reader.read(0), initial);
  assert.deepEqual(reader.read(1), saved);
  assert.deepEqual(readdirSync(recovered + '.backups').sort(), [baseline, firstEdit]);
  assert.deepEqual(restoreBackup(join(folder, baseline), join(root, 'fresh')), initial);
  assert.deepEqual(restoreBackup(join(folder, secondEdit), join(root, 'after-undo')), initial);
});

test('A practice backup from before the Hints lesson restores without importing newer sources', async t => {
  const { directory, root, data, origin } = fixture(t);
  data.sources = data.sources.filter(row => row.id !== 'index');
  const original = createWorkspace(directory, data, origin);
  const writer = openWorkspace(directory);
  const draft = writer.read().data;
  draft.persons[0].nickname = 'Fictional example';
  const edit = writer.commit(0, draft, 'Preserve the practice edit');
  writer.close();
  const recovered = join(root, 'recovered');
  assert.deepEqual(restoreBackup(join(directory + '.backups', firstEdit), recovered), edit);
  const restored = openWorkspace(recovered, { readOnly: true, origin });
  t.after(() => restored.close());
  assert.deepEqual(restored.read(0), original);
  assert.deepEqual(restored.read(1), edit);
  if (existsSync(new URL('../tests/preview/workspace.cjs', import.meta.url))) {
    const { openReview } = await import('../tests/preview/workspace.cjs');
    for (const path of [directory, recovered]) openReview(path).close();
    const altered = join(root, 'altered');
    createWorkspace(altered, draft, origin);
    assert.throws(() => openReview(altered), /fictional Meadow Family/);
    const offline = join(root, 'offline');
    createWorkspace(offline, data, 'offline-snapshot');
    assert.throws(() => openReview(offline), /fictional Meadow Family/);
  }
});

test('Re-opening a workspace remembers the custom archive location and preserves offline provenance on restore', t => {
  const { directory, root, data } = fixture(t);
  const folder = join(root, 'other-volume');
  for (const unsafe of ['relative', root, directory, root + '/a/../b']) {
    assert.throws(() => createWorkspace(directory, data, 'offline-snapshot', unsafe), QueryError);
    assert(!existsSync(directory));
  }
  createWorkspace(directory, data, 'offline-snapshot', folder);
  const db = openWorkspace(directory);
  const draft = db.read().data;
  draft.persons[0].nickname = 'A new nickname';
  db.commit(0, draft, 'Nickname');
  db.close();
  assert(!existsSync(directory + '.backups'));
  assert.deepEqual(readdirSync(folder).sort(), [baseline, firstEdit]);
  const recovered = join(root, 'recovered');
  assert.deepEqual(restoreBackup(join(folder, firstEdit), recovered),
    { origin: 'offline-snapshot', data: draft, revision: 0 });
  assert.throws(() => openWorkspace(recovered, { origin: 'fictional-demo' }), /origin/);
  // Even a mislabeled fictional copy never acquires the trusted demo seed by restoration.
  const elsewhere = join(root, 'alternate');
  createWorkspace(elsewhere, draft, 'fictional-demo');
  const alternate = openWorkspace(elsewhere);
  draft.persons[0].nickname = 'Different';
  alternate.commit(0, draft, 'Changed alternate seed');
  alternate.close();
  const result = restoreBackup(join(elsewhere + '.backups', firstEdit), join(root, 'alternate-recovered'));
  assert.equal(result.revision, 0);
  assert.deepEqual(result.data, draft);
});

test('A missing, redirected, shared, corrupt or conflicting backup blocks publication and leaves no partial edit', t => {
  const { directory, data, origin, root } = fixture(t);
  const initial = createWorkspace(directory, data, origin);
  const db = openWorkspace(directory);
  t.after(() => db.close());
  const folder = directory + '.backups';
  const moved = join(root, 'disconnected');
  const archive = join(folder, baseline);
  const bytes = readFileSync(archive);
  const draft = db.read().data;
  draft.persons[0].nickname = 'Draft';
  function blocked() {
    assert.throws(() => db.commit(0, draft, 'Not durable'), /backup/);
    assert.deepEqual(db.read(), initial);
    assert.equal(db.history().items.length, 1);
  }
  renameSync(folder, moved);
  blocked();
  assert(!existsSync(folder));
  symlinkSync(moved, folder);
  blocked();
  assert.throws(() => restoreBackup(archive, join(root, 'copy')), QueryError);
  unlinkSync(folder);
  renameSync(moved, folder);
  chmodSync(folder, 0o755);
  blocked();
  chmodSync(folder, 0o700);
  const corrupt = Buffer.from(bytes);
  corrupt[corrupt.length - 2] ^= 1;
  writeFileSync(archive, corrupt);
  blocked();
  writeFileSync(archive, bytes);
  const conflict = join(folder, firstEdit);
  writeFileSync(conflict, 'Intentionally occupied');
  blocked();
  assert.equal(readFileSync(conflict, 'utf8'), 'Intentionally occupied');
  assert.deepEqual(readdirSync(folder).sort(), [baseline, firstEdit]);
  unlinkSync(conflict);
  assert.equal(db.commit(0, draft, 'Now durable').revision, 1);
  assert.deepEqual(readFileSync(archive), bytes);
});

test('Damaged backup content, altered metadata and linked files never initialize a restored copy', t => {
  const { directory, data, origin, root } = fixture(t);
  createWorkspace(directory, data, origin);
  const archive = join(directory + '.backups', baseline);
  const destination = join(root, 'unused');
  const bytes = readFileSync(archive);
  function refuse(path) {
    assert.throws(() => restoreBackup(path, destination), error =>
      error instanceof QueryError && !error.message.includes(root));
    assert(!existsSync(destination));
    assert(!existsSync(destination + '.backups'));
  }
  refuse('relative');
  for (const index of [2, 66, bytes.length - 3]) {
    const damaged = Buffer.from(bytes);
    damaged[index] ^= 1;
    writeFileSync(archive, damaged);
    refuse(archive);
  }
  writeFileSync(archive, bytes.subarray(0, 120));
  refuse(archive);
  writeFileSync(archive, bytes);
  chmodSync(archive, 0o644);
  refuse(archive);
  chmodSync(archive, 0o600);
  const alias = join(root, 'alias');
  symlinkSync(archive, alias);
  refuse(alias);
  unlinkSync(alias);
  linkSync(archive, alias);
  refuse(archive);
  refuse(alias);
});
