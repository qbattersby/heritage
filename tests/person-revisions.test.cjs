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
const { ArchiveService } = api('./dist/research/archive.service.js');
const { ArchiveController } = api('./dist/research/archive.controller.js');
const contributor = { id: 'tester', displayName: 'Rowan', role: 'MEMBER', email: 'excluded@example.test' };
const admin = { id: 'owner', displayName: 'Lee', role: 'ADMIN' };
let engine, folder, server, db, history, persons, events;

before(async () => {
  engine = await PGlite.create();
  for (const name of fs.readdirSync('prisma/migrations').filter(n => /^\d/.test(n)).sort()) {
    if (name === '20270101010000_archive_upserts') {
      await engine.exec(`
        INSERT INTO "Tree" (id, name, "updatedAt") VALUES ('existing', 'Meadow', now());
        INSERT INTO "Person" (id, "treeId", "firstName", "gedcomId", "updatedAt")
        VALUES ('before', 'existing', 'Ada', '@I7@', now());
      `);
    }
    await engine.exec(fs.readFileSync(path.join('prisma/migrations', name, 'migration.sql'), 'utf8'));
  }
  assert.deepEqual((await engine.query('SELECT "firstName", "gedcomId" FROM "Person" WHERE id = $1', ['before'])).rows,
    [{ firstName: 'Ada', gedcomId: '@I7@' }]);
  for (const table of ['ArchiveGrant', 'ArchiveKey', 'ArchivePreview']) {
    assert.equal((await engine.query(`SELECT 1 FROM "${table}" LIMIT 1`)).rows.length, 0);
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

const entry = {
  archive: 'fiction', personKey: 'house-7-row-2', create: true,
  names: { firstName: 'Ada', lastName: 'Lane' },
  event: { type: 'BIRTH', dateValue: 'ABT 1851', place: 'Meadow' },
  source: { key: 'register', title: 'Synthetic Register', page: '7' },
};
async function connector() {
  const service = new ArchiveService(db);
  const { token } = await service.issue('t', contributor.id);
  const request = (operation, body) => service.request('t', token, operation, body);
  const approve = async id => {
    const { fingerprint } = await service.ownerReview(id);
    return service.ownerReview(id, fingerprint);
  };
  return { service, token, request, approve,
    preview: (input = entry) => request('preview', input),
    apply: previewId => request('apply', { previewId }) };
}

test('archive: only the dedicated credential reaches the hosted HTTP workflow', async t => {
  const { NestFactory, Reflector } = api('@nestjs/core');
  const { Module, ValidationPipe } = api('@nestjs/common');
  const { AuthGuard } = api('./dist/auth/auth.guard.js');
  const { token, approve, service } = await connector();
  class Fixture {}
  Module({ controllers: [ArchiveController], providers: [{ provide: ArchiveService, useValue: service }] })(Fixture);
  const app = await NestFactory.create(Fixture, { logger: false });
  t.after(() => app.close());
  app.useGlobalGuards(new AuthGuard(new Reflector(), db));
  app.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true }));
  await app.listen(0, '127.0.0.1');
  const base = (await app.getUrl()) + '/api/auth/archive/t/';
  const post = (op, body, credential = token) => fetch(base + op, {
    method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Heritage-Archive': credential },
    body: JSON.stringify(body),
  });
  const input = { archive: 'demo', personKey: 'person', personId: 'p', names: { nickname: 'Addie' }, source: entry.source };
  assert.equal((await post('preview', input, '')).status, 403);
  assert.equal((await post('connection', {}, '')).status, 403);
  assert.equal((await post('connection', { other: 'tree' })).status, 400);
  const check = await (await post('connection', {})).json();
  assert.deepEqual(Object.keys(check).sort(), ['expiresAt', 'status', 'treeId']);
  assert.equal(check.treeId, 't');
  assert.equal(check.status, 'connected');
  assert.equal(await db.archivePreview.count(), 0);
  const { previewId } = await (await post('preview', input)).json();
  assert(previewId);
  assert.deepEqual(await (await post('connection', {})).json(), check);
  assert.equal((await post('approve', { previewId })).status, 400);
  await approve(previewId);
  const receipt = await (await post('apply', { previewId })).json();
  assert.equal(receipt.status, 'applied');
  assert.equal(receipt.eventId, null);
  assert.equal((await person()).nickname, 'Addie');
  assert.equal((await db.citation.findUnique({ where: { id: receipt.citationId } })).personId, 'p');
  assert.equal((await (await post('preview', input)).json()).status, 'unchanged');
  assert.deepEqual(await (await post('status', { previewId })).json(), receipt);
});

test('archive: exact retries and a fresh connector converge without matching a namesake', async () => {
  const { preview, approve, apply, request } = await connector();
  await assert.rejects(preview({ ...entry, names: { nickname: 'Annie' } }), { status: 400 });
  const pending = await preview();
  const { previewId } = pending;
  assert.equal(pending.status, 'pending');
  assert.doesNotMatch(JSON.stringify(pending), /Ada|Meadow|Synthetic/);
  assert.equal(await db.person.count(), 1);
  await assert.rejects(apply(previewId), { status: 403 });
  await assert.rejects(request('approve', { previewId }), { status: 400 });
  await assert.rejects(request('apply', { previewId, confirmed: true }), { status: 400 });
  const { review } = await approve(previewId);
  assert.deepEqual(review.proposed, entry);
  assert.equal((await request('status', { previewId })).status, 'approved');
  const [saved, retry] = await Promise.all([apply(previewId), apply(previewId)]);
  assert.deepEqual(retry, saved);
  assert.deepEqual(await request('status', { previewId }), saved);
  assert.notEqual(saved.personId, 'p');
  assert.equal((await db.archivePreview.findUnique({ where: { id: previewId } })).proposal, null);
  const fresh = await connector();
  const same = await fresh.preview();
  assert.equal(same.status, 'unchanged');
  assert.equal(same.personId, saved.personId);
  assert.equal(same.citationId, saved.citationId);
  assert.equal(await db.person.count(), 2);
  assert.equal(await db.event.count({ where: { personId: saved.personId } }), 1);
  assert.equal(await db.source.count(), 1);
  assert.equal(await db.citation.count(), 1);
  assert.equal(await db.personRevision.count(), 0);
  const update = { ...entry, names: { firstName: 'Adeline' } };
  const next = await fresh.preview(update);
  assert.deepEqual(next.changes, ['firstName']);
  const { review: correction } = await fresh.approve(next.previewId);
  assert.equal(correction.personAction, 'Use existing person');
  assert.equal(correction.proposed.create, undefined);
  assert.equal((await fresh.preview()).status, 'unchanged');
  assert.equal((await fresh.request('status', { previewId: next.previewId })).status, 'approved');
  assert.equal((await fresh.apply(next.previewId)).personId, saved.personId);
  assert.equal((await fresh.preview(update)).status, 'unchanged');
  const revisions = await db.personRevision.findMany();
  assert.equal(revisions.length, 1);
  assert.equal(revisions[0].actorId, contributor.id);
  assert.equal((await person()).firstName, 'Ada');
});

test('archive: explicit binding, existing birth, stale human edits and conflicting keys', async () => {
  const { preview, approve, apply, service } = await connector();
  const input = { ...entry, personId: 'p', names: {} };
  delete input.create;
  const a = await preview(input);
  await assert.rejects(service.ownerReview(a.previewId, 'wrong'), { status: 409 });
  await approve(a.previewId);
  await edit({ nickname: 'Human' });
  await assert.rejects(apply(a.previewId), { status: 409 });
  assert.equal(await db.archiveKey.count(), 0);
  assert.equal((await person()).nickname, 'Human');
  const b = await preview(input);
  await approve(b.previewId);
  const receipt = await apply(b.previewId);
  assert.equal(receipt.eventId, 'e');
  assert.equal(await db.event.count(), 1);
  assert.equal((await db.event.findUnique({ where: { id: 'e' } })).dateValue, 'ABT 1851');
  assert.equal((await list()).entries[0].eventType, 'BIRTH');
  assert.equal((await preview(input)).status, 'unchanged');
  await assert.rejects(preview({ ...input, personId: 'another' }), { status: 409 });
  await assert.rejects(preview({ ...input, source: { ...entry.source, title: 'Different' } }), { status: 409 });
  await db.event.create({ data: { personId: 'p', type: 'BIRTH' } });
  await assert.rejects(preview(input), { status: 409 });
});

test('archive: host-only approval expires, is replaced, and cannot outlive access', async () => {
  const { preview, approve, apply, service, token } = await connector();
  const controller = new ArchiveController(service);
  await assert.rejects(controller.request('t', 'preview', undefined, entry), { status: 403 });
  await assert.rejects(controller.request('other', 'preview', token, entry), { status: 403 });
  for (const extra of [{ actor: 'owner' }, { names: { email: 'private' } }, { delete: true }, { treeId: 'x' }]) {
    await assert.rejects(preview({ ...entry, ...extra }), { status: 400 });
  }
  const a = await preview();
  await approve(a.previewId);
  const b = await preview();
  await assert.rejects(apply(a.previewId), { status: 409 });
  await approve(b.previewId);
  await db.archivePreview.updateMany({ data: { expiresAt: new Date(0) } });
  await assert.rejects(apply(b.previewId), { status: 409 });
  const c = await preview();
  await approve(c.previewId);
  await db.treeMembership.updateMany({ data: { role: 'VIEWER' } });
  await assert.rejects(apply(c.previewId), { status: 403 });
  await assert.rejects(service.issue('t', contributor.id), { status: 403 });
  await db.treeMembership.updateMany({ data: { role: 'CONTRIBUTOR' } });
  await service.revoke('t', contributor.id);
  await assert.rejects(apply(c.previewId), { status: 403 });
  assert.equal(await db.archivePreview.count(), 0);
  assert.equal(await db.person.count(), 1);
});

test('archive: cross-tree references fail and a late failure rolls back the complete change', async () => {
  const { preview, approve, apply } = await connector();
  await db.tree.create({ data: { id: 'other', name: 'Other', persons: { create: { id: 'foreign' } },
    sources: { create: { id: 'foreign-book', title: entry.source.title } } } });
  await assert.rejects(preview({ ...entry, create: undefined, personId: 'foreign' }), { status: 409 });
  await assert.rejects(preview({ ...entry, source: { ...entry.source, sourceId: 'foreign-book' } }), { status: 409 });
  const { previewId } = await preview();
  await approve(previewId);
  await db.$executeRaw`ALTER TABLE "Citation" ADD CONSTRAINT reject_archive CHECK (false) NOT VALID`;
  try {
    await assert.rejects(apply(previewId), /reject_archive|constraint/i);
    assert.equal(await db.archiveKey.count(), 0);
    assert.equal(await db.source.count({ where: { treeId: 't' } }), 0);
    assert.equal(await db.person.count({ where: { treeId: 't' } }), 1);
    assert.equal(await db.event.count(), 1);
    assert.equal(await db.archivePreview.count({ where: { appliedAt: null } }), 1);
  } finally {
    await db.$executeRaw`ALTER TABLE "Citation" DROP CONSTRAINT reject_archive`;
  }
});

test('archive: a competing approval cannot duplicate a person or overwrite another editor', async () => {
  const one = await connector();
  const userId = 'other-contributor';
  await db.user.create({ data: { id: userId, email: 'second@example.test', passwordHash: 'unused',
    memberships: { create: { treeId: 't', role: 'CONTRIBUTOR' } } } });
  try {
    const { token } = await one.service.issue('t', userId);
    const other = (op, body) => one.service.request('t', token, op, body);
    const a = await one.preview();
    const b = await other('preview', entry);
    await one.approve(a.previewId);
    await one.approve(b.previewId);
    const results = await Promise.allSettled([one.apply(a.previewId), other('apply', { previewId: b.previewId })]);
    assert.equal(results.filter(row => row.status === 'fulfilled').length, 1);
    assert.equal(results.find(row => row.status === 'rejected').reason.status, 409);
    assert.equal(await db.person.count(), 2);
    assert.equal(await db.citation.count(), 1);
    const next = await other('preview', { ...entry, names: { nickname: 'Annie' } });
    await one.approve(next.previewId);
    await db.user.update({ where: { id: userId }, data: { suspendedAt: new Date() } });
    await assert.rejects(other('apply', { previewId: next.previewId }), { status: 403 });
    await db.archiveGrant.updateMany({ data: { expiresAt: new Date(0) } });
    await assert.rejects(one.preview(), { status: 403 });
    assert.equal(await db.personRevision.count(), 0);
  } finally {
    await db.user.delete({ where: { id: userId } });
  }
});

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
