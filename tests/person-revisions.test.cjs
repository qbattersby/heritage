// Apply the production migrations to an in-memory database on a private socket.
const { test, before, beforeEach, after } = require('node:test');
const assert = require('node:assert/strict');
const { createRequire } = require('node:module');
const path = require('node:path');
const fs = require('node:fs');
const api = createRequire(path.resolve('package.json'));
const cli = createRequire(api.resolve('prisma/package.json'));
const dev = createRequire(cli.resolve('@prisma/dev'));
const { PGlite } = dev('@electric-sql/pglite');
const { PGLiteSocketServer } = dev('@electric-sql/pglite-socket');
const { PrismaPg } = api('@prisma/adapter-pg');
const { PrismaClient } = api('./dist/generated/prisma/client.js');
const { PersonsService } = api('./dist/persons/persons.service.js');
const { EventsService } = api('./dist/events/events.service.js');
const { SourceUsageController } = api('./dist/sources/source-usage.controller.js');
const { FamilySheetController } = api('./dist/sources/family-sheet.controller.js');
const { RevisionsController } = api('./dist/persons/revisions.controller.js');
const { TreeAccessService } = api('./dist/auth/tree-access.service.js');
const contributor = { id: 'tester', displayName: 'Rowan', role: 'MEMBER', email: 'excluded@example.test' };
const admin = { id: 'owner', displayName: 'Lee', role: 'ADMIN' };
let engine, folder, server, db, history, persons, events;

before(async () => {
  engine = await PGlite.create();
  for (const name of fs.readdirSync('prisma/migrations').filter(n => /^\d/.test(n)).sort()) {
    await engine.exec(fs.readFileSync(path.join('prisma/migrations', name, 'migration.sql'), 'utf8'));
  }
  folder = fs.mkdtempSync('/tmp/heritage-history-');
  server = new PGLiteSocketServer({ db: engine, path: path.join(folder, '.s.PGSQL.5432') });
  await server.start();
  db = new PrismaClient({ adapter: new PrismaPg({
    host: folder, port: 5432, user: 'postgres', database: 'postgres', max: 1, ssl: false,
  }) });
  history = new RevisionsController(db, new TreeAccessService(db));
  persons = new PersonsService(db);
  events = new EventsService(db);
  await db.user.create({ data: { ...contributor, passwordHash: 'unused' } });
});

after(async () => {
  await db?.$disconnect();
  await server?.stop();
  await engine?.close();
  if (folder) fs.rmSync(folder, { recursive: true, force: true });
});

beforeEach(async () => {
  await db.tree.deleteMany();
  await db.$executeRaw`TRUNCATE "PersonRevision" RESTART IDENTITY`;
  await db.tree.create({ data: { id: 't', name: 'Fiction', memberships: {
    create: { userId: contributor.id, role: 'CONTRIBUTOR' },
  } } });
  await db.person.create({ data: { id: 'p', treeId: 't', firstName: 'Ada', lastName: 'Lane',
    sex: 'FEMALE', notes: 'Do not duplicate unchanged text.' } });
  await db.event.create({ data: { id: 'e', personId: 'p', type: 'BIRTH', dateValue: '1850',
    place: 'Kent', dateSort: new Date('1850-01-01') } });
});
const person = () => db.person.findUniqueOrThrow({ where: { id: 'p' } });
const edit = input => persons.update('p', input, contributor);
const list = before => history.list(contributor, 't', 'p', before);
const undo = id => history.undo(admin, 't', 'p', id, admin.id);

test('records only actual profile changes, restores nulls and records the inverse under its author', async () => {
  await edit({ firstName: 'Ada' });
  assert.equal((await list()).entries.length, 0);
  await edit({ firstName: 'Adeline', nickname: 'Addie' });
  const { entries } = await list();
  assert.equal(entries.length, 1);
  assert.deepEqual(entries[0].changes, [
    { field: 'firstName', before: 'Ada', after: 'Adeline' },
    { field: 'nickname', before: null, after: 'Addie' },
  ]);
  assert(entries[0].canUndo && entries[0].mine && entries[0].createdAt instanceof Date);
  assert.doesNotMatch(JSON.stringify(entries), /excluded|Do not duplicate|photoMediaId/);
  await undo(entries[0].id);
  assert.equal((await person()).firstName, 'Ada');
  assert.equal((await person()).nickname, null);
  const fresh = (await list()).entries;
  assert.equal(fresh[0].undoOf, entries[0].id);
  assert.equal(fresh[0].actorName, 'Lee');
  assert(!fresh[0].mine && !fresh[1].canUndo);
  await assert.rejects(undo(entries[0].id), { status: 409 });
});

test('later edits including changing back to the same value and out-of-band changes block undo', async () => {
  for (const name of ['Adeline', 'Eda', 'Adeline']) await edit({ firstName: name });
  await assert.rejects(undo(1), { status: 409 });
  await db.person.update({ where: { id: 'p' }, data: { firstName: 'Another correction' } });
  await assert.rejects(undo(3), { status: 409 });
  assert.equal((await person()).firstName, 'Another correction');
  assert.equal(await db.personRevision.count(), 3);
});

test('writing the correction and the history or inverse succeeds or fails together', async () => {
  await edit({ nickname: 'Anna' });
  await db.$executeRaw`ALTER TABLE "PersonRevision" ADD CONSTRAINT reject_revision CHECK (false) NOT VALID`;
  try {
    await assert.rejects(edit({ nickname: 'Anne' }), /reject_revision|constraint/i);
    assert.equal((await person()).nickname, 'Anna');
    await assert.rejects(undo(1), /reject_revision|constraint/i);
    assert.equal((await person()).nickname, 'Anna');
    assert.equal(await db.personRevision.count(), 1);
  } finally {
    await db.$executeRaw`ALTER TABLE "PersonRevision" DROP CONSTRAINT reject_revision`;
  }
});

test('personal events restore sortable dates and original wording independently of names', async () => {
  await events.update('e', { dateValue: 'ABT 1851', dateSort: new Date('1851-01-01'), place: 'Kent, England' }, contributor);
  await edit({ firstName: 'Adeline' });
  assert((await list()).entries.every(change => change.canUndo));
  await undo(1);
  const event = await db.event.findUniqueOrThrow({ where: { id: 'e' } });
  assert.equal(event.dateValue, '1850');
  assert.equal(event.dateSort.toISOString(), '1850-01-01T00:00:00.000Z');
  assert.equal(event.place, 'Kent');
  assert.equal((await person()).firstName, 'Adeline');
  await db.union.create({ data: { treeId: 't', events: { create: { id: 'union-event', type: 'MARRIAGE' } } } });
  await events.update('union-event', { place: 'Elsewhere' }, contributor);
  assert.equal(await db.personRevision.count(), 3);
  await db.event.delete({ where: { id: 'e' } });
  await assert.rejects(undo(3), { status: 404 });
  assert.equal(await db.personRevision.count(), 1);
  await db.person.delete({ where: { id: 'p' } });
  assert.equal(await db.personRevision.count(), 0);
});

test('list and undo recheck membership, tree, person and revision together', async () => {
  await edit({ lastName: 'West' });
  await db.person.create({ data: { id: 'other', treeId: 't' } });
  await assert.rejects(history.list(admin, 'wrong', 'p'), { status: 404 });
  await assert.rejects(history.undo(admin, 'wrong', 'p', 1, admin.id), { status: 404 });
  await assert.rejects(history.undo(contributor, 't', 'p', 2, contributor.id), { status: 404 });
  assert.equal((await history.list(contributor, 't', 'other')).entries.length, 0);
  await assert.rejects(history.undo(contributor, 't', 'other', 1, contributor.id), { status: 404 });
  await assert.rejects(history.undo(contributor, 'no-access', 'p', 1, contributor.id), { status: 403 });
  await assert.rejects(history.undo(admin, 't', 'p', 1, contributor.id), { status: 403 });
  await assert.rejects(history.undo(admin, 't', 'p', 1), { status: 403 });
  await db.treeMembership.updateMany({ data: { role: 'VIEWER' } });
  await assert.rejects(list(), { status: 403 });
  await assert.rejects(history.undo(contributor, 't', 'p', 1, contributor.id), { status: 403 });
  assert.equal((await person()).lastName, 'West');
});

test('page by stable id even after another write and never expose undo for superseded revisions', async () => {
  for (let n = 0; n < 23; n++) await edit({ firstName: 'Ada ' + n });
  const page = await list();
  assert.equal(page.entries.length, 20);
  assert(page.more);
  await edit({ firstName: 'Last' });
  const next = await list(String(page.entries.at(-1).id));
  assert.deepEqual(next.entries.map(entry => entry.id), [3, 2, 1]);
  assert(!next.more && !next.entries.some(entry => entry.canUndo));
  await assert.rejects(list('-3'), { status: 400 });
});

const { RecordsController } = api('./dist/research/records.controller.js');
test('personal bookmarks follow permissions, reject foreign links and cascade on deletion', async () => {
  const records = new RecordsController(db, new TreeAccessService(db));
  const input = { actor: contributor.id, kind: 'event', id: 'e', saved: true };
  await records.bookmark(contributor, 't', input);
  await records.bookmark(contributor, 't', input);
  assert.equal((await records.bookmarks(contributor, 't')).length, 1);
  assert.deepEqual(await records.bookmarks(admin, 't'), []);
  await assert.rejects(records.bookmark(contributor, 'foreign', input), { status: 403 });
  await assert.rejects(records.bookmark(admin, 'foreign', { ...input, actor: admin.id }), { status: 404 });
  await assert.rejects(records.bookmark(admin, 't', input), { status: 403 });
  assert.equal((await records.recent(contributor, 't'))[0].id, 'p');
  await db.event.delete({ where: { id: 'e' } });
  assert.equal(await db.bookmark.count(), 0);
  await records.bookmark(contributor, 't', { ...input, kind: 'person', id: 'p' });
  await db.treeMembership.deleteMany();
  await assert.rejects(records.bookmarks(contributor, 't'), { status: 403 });
  await assert.rejects(records.recent(contributor, 't'), { status: 403 });
});

test('shared image transcription enforces tree, role, actor, version, media type and deletion', async () => {
  const records = new RecordsController(db, new TreeAccessService(db));
  await db.media.create({ data: { id: 'm', treeId: 't', type: 'IMAGE', filePath: 'scan', mimeType: 'image/png' } });
  const write = input => records.write(contributor, 't', 'm',
    { actor: contributor.id, text: 'Montréal 1932', language: 'fra', version: 0, ...input });
  assert.deepEqual(await records.read(contributor, 't', 'm'), { value: null });
  await assert.rejects(write({ actor: admin.id }), { status: 403 });
  await assert.rejects(write({ text: '   ' }), { status: 400 });
  await assert.rejects(write({ language: 'arbitrary' }), { status: 400 });
  await write({});
  await assert.rejects(write({}), { status: 409 });
  await write({ version: 1, text: 'Montréal 1931' });
  await assert.rejects(write({ version: 1 }), { status: 409 });
  assert.equal((await records.read(admin, 't', 'm')).value.text, 'Montréal 1931');
  await assert.rejects(records.read(admin, 'other', 'm'), { status: 404 });
  await db.treeMembership.updateMany({ data: { role: 'VIEWER' } });
  await assert.rejects(write({ version: 2 }), { status: 403 });
  await assert.rejects(records.read(contributor, 't', 'm'), { status: 403 });
  await db.media.update({ where: { id: 'm' }, data: { type: 'DOCUMENT' } });
  await assert.rejects(records.read(admin, 't', 'm'), { status: 404 });
  await db.media.delete({ where: { id: 'm' } });
  assert.equal(await db.transcription.count(), 0);
});

test('a viewer can print a single visible family, without contacts, notes or foreign records', async () => {
  const sheets = new FamilySheetController(db, new TreeAccessService(db));
  await db.treeMembership.updateMany({ data: { role: 'VIEWER' } });
  await db.tree.create({ data: { id: 'private', name: 'Other', persons: { create: { id: 'foreign', firstName: 'Secret' } } } });
  await db.person.update({ where: { id: 'p' }, data: { email: 'hidden@example.test', phone: 'hidden' } });
  await db.union.create({ data: { treeId: 't', id: 'family', type: 'MARRIAGE',
    partners: { create: [{ personId: 'p' }, { personId: 'foreign' }] },
    events: { create: { id: 'ceremony', type: 'MARRIAGE', dateValue: '1870' } },
  } });
  for (const treeId of ['t', 'private']) {
    await db.source.create({ data: { treeId, title: treeId === 't' ? 'Ledger' : 'Secret',
      citations: { create: { eventId: 'ceremony', page: 'Page 8', quality: 0 } } } });
  }
  const result = await sheets.read(contributor, 't', 'family');
  assert.equal(result.partners.length, 1);
  assert.equal(result.partners[0].person.events[0].dateValue, '1850');
  assert.equal(result.events[0].citations[0].quality, 0);
  assert.doesNotMatch(JSON.stringify(result), /Secret|foreign|hidden|notes|email|phone|address/);
  await assert.rejects(sheets.read(contributor, 'private', 'family'), { status: 403 });
  await assert.rejects(sheets.read(admin, 'private', 'family'), { status: 404 });
});

test('source usage is paged and scoped to the tree at both ends of every citation', async () => {
  const usage = new SourceUsageController(db, new TreeAccessService(db));
  await db.treeMembership.updateMany({ data: { role: 'VIEWER' } });
  await db.tree.create({ data: { id: 'other', name: 'Unrelated', persons: { create: { id: 'elsewhere',
    events: { create: { id: 'outside', type: 'BIRTH' } } } } } });
  await db.union.create({ data: { treeId: 't', id: 'group', events: { create: { id: 'wedding', type: 'MARRIAGE' } },
    partners: { create: [{ personId: 'p' }, { personId: 'elsewhere' }] } } });
  await db.source.create({ data: { id: 's', treeId: 't', title: 'Register' } });
  await db.source.create({ data: { id: 'x', treeId: 'other', title: 'Other' } });
  await db.citation.createMany({ data: [
    ...Array.from({ length: 31 }, (_, i) => ({ id: 'b' + i, sourceId: 's', eventId: 'e', page: String(i) })),
    { id: 'w', sourceId: 's', eventId: 'wedding', page: 'Leaf 4' },
    { id: 'foreign-source', sourceId: 'x', eventId: 'e' },
    { id: 'foreign-person', sourceId: 's', eventId: 'outside' },
  ] });
  assert.deepEqual(await usage.counts(contributor, 't', 's,x'), [{ id: 's', count: 32 }]);
  const first = await usage.links(contributor, 't', 's');
  assert.equal(first.entries.length, 30);
  assert(first.more && first.entries.every(row => row.personId === 'p'));
  const last = await usage.links(contributor, 't', 's', first.entries.at(-1).id);
  assert(!last.more && last.entries.length === 2);
  assert.equal(last.entries[1].unionId, 'group');
  assert.deepEqual(last.entries[1].names, [{ firstName: 'Ada', lastName: 'Lane' }]);
  await assert.rejects(usage.counts(contributor, 't', Array(31).fill('s').join(',')), { status: 400 });
  await assert.rejects(usage.links(contributor, 't', 'x'), { status: 404 });
  await assert.rejects(usage.counts(contributor, 'other', 's'), { status: 403 });
  await assert.rejects(usage.links(contributor, 'other', 'x'), { status: 403 });
});
