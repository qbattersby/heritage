// Run from the compiled API directory. The default suite needs no database.
'use strict';
const assert = require('node:assert/strict');
const { test } = require('node:test');
const { createRequire } = require('node:module');
const { resolve } = require('node:path');
const api = createRequire(resolve('package.json'));
const { GedcomService } = api('./dist/gedcom/gedcom.service.js');
const { GedcomController } = api('./dist/gedcom/gedcom.controller.js');

const example = `0 HEAD
1 SOUR FICTION
1 GEDC
2 VERS 5.5.1
1 CHAR UTF-8
0 @I1@ INDI
1 NAME August /Reed/
1 SEX M
1 BIRT
2 DATE 14 MAR 1930
2 PLAC Montréal
2 NOTE First line
3 CONT Second
3 CONC  line
2 SOUR @S1@
3 PAGE Page 12, line 9
3 QUAY 0
2 SOUR @S1@
3 PAGE Page 15
3 QUAY 2
1 FAMC @F1@
2 PEDI adopted
0 @I2@ INDI
1 NAME Sofia /Briand/
1 SEX F
1 FAMS @F1@
0 @I3@ INDI
1 NAME Emery /Reed/
1 SEX X
1 FAMS @F1@
0 @F1@ FAM
1 HUSB @I3@
1 WIFE @I2@
1 CHIL @I1@
1 MARR Y
2 DATE ABT 1928
2 NOTE @N1@
2 SOUR @S1@
3 PAGE Marriage register, folio 7
3 QUAY 3
2 SOUR @S2@
0 @S1@ SOUR
1 TITL The Meadow register
1 AUTH M. Clerk
1 PUBL County Press
1 REPO @R7@
1 NOTE Reference
2 CONT Page @@ archive
0 @S2@ SOUR
1 TITL Marriage index
0 @N1@ NOTE Approximate year
0 @R7@ REPO
1 NAME Town archive
0 TRLR
`;

const summary = { persons: 3, unions: 1, sources: 2, citations: 4 };
const tables = ['person', 'union', 'source', 'unionPartner', 'childInUnion', 'event', 'citation', 'media'];

// Only model the mutations the service is allowed to perform. Any accidental
// delete, update, or old upsert path fails here before it reaches a real tree.
function mock() {
  let rows = Object.fromEntries(tables.map(t => [t, []]));
  const db = {
    async $transaction(operation, options) {
      assert.equal(options.isolationLevel, 'ReadCommitted');
      const staged = structuredClone(rows);
      let locked = false;
      const tx = {
        async $queryRaw(sql, ...params) {
          assert.match(sql.join('?'), /SELECT id FROM "Tree" WHERE id = \? FOR UPDATE/);
          assert.deepEqual(params, ['empty']);
          locked = true;
          return [{ id: 'empty' }];
        },
        tree: { async findUniqueOrThrow({ where, select }) {
          assert.equal(locked, true);
          assert.equal(where.id, 'empty');
          assert.deepEqual(select._count.select, { persons: true, unions: true, sources: true, media: true });
          return { _count: { persons: staged.person.length, unions: staged.union.length,
            sources: staged.source.length, media: staged.media.length } };
        } },
      };
      for (const name of tables) {
        tx[name] = { async createMany({ data }) {
          assert.ok(data.length > 0 && data.length <= 500);
          staged[name].push(...data);
        } };
      }
      await operation(tx);
      rows = staged;
    },
    tree: { async findUnique({ include }) {
      for (const k of ['persons', 'unions']) {
        const shape = include[k].include.events.include.citations.select;
        assert.deepEqual(shape, { sourceId: true, page: true, quality: true });
      }
      const events = (key, id) => rows.event.filter(e => e[key] === id).map(e => ({
        ...e, citations: rows.citation.filter(c => c.eventId === e.id),
      }));
      return structuredClone({
        name: 'Fiction',
        persons: rows.person.map(p => ({ ...p, events: events('personId', p.id) })),
        unions: rows.union.map(u => ({ ...u, events: events('unionId', u.id),
          partners: rows.unionPartner.filter(p => p.unionId === u.id),
          children: rows.childInUnion.filter(c => c.unionId === u.id) })),
        sources: rows.source,
      });
    } },
  };
  return { service: new GedcomService(db), get rows() { return rows; } };
}

function checkExport(gedcom) {
  assert.ok(gedcom.includes('2 DATE 14 MAR 1930\n2 PLAC Montréal\n2 NOTE First line\n3 CONT Second line\n'));
  assert.ok(gedcom.includes('2 SOUR @S1@\n3 PAGE Page 12, line 9\n3 QUAY 0\n'));
  assert.ok(gedcom.includes('2 SOUR @S1@\n3 PAGE Page 15\n3 QUAY 2\n'));
  assert.ok(gedcom.includes('1 FAMC @F1@\n2 PEDI adopted\n'));
  assert.ok(gedcom.includes('1 MARR Y\n2 DATE ABT 1928\n2 NOTE Approximate year\n'));
  assert.ok(gedcom.includes('2 SOUR @S1@\n3 PAGE Marriage register, folio 7\n3 QUAY 3\n'));
  assert.ok(gedcom.includes('2 SOUR @S2@\n'));
  assert.ok(gedcom.includes('0 @S1@ SOUR\n1 TITL The Meadow register\n1 AUTH M. Clerk\n1 PUBL County Press\n'));
  assert.ok(gedcom.includes('1 NOTE Reference\n2 CONT Page @@ archive\n'));
  const repo = gedcom.match(/1 REPO (@R\d+@)\n/);
  assert.ok(repo && gedcom.includes('0 ' + repo[1] + ' REPO\n1 NAME Town archive\n'));
  assert.equal(gedcom.match(/^2 SOUR /gm).length, 4);
}

test('person and family citations keep the same links, page, zero, missing and nonzero quality', async () => {
  const first = mock(), second = mock();
  assert.deepEqual(await first.service.importTree('empty', '\uFEFF' + example.replaceAll('\n', '\r\n')), summary);
  const { gedcom } = await first.service.exportTree('empty');
  checkExport(gedcom);
  assert.deepEqual(await second.service.importTree('empty', gedcom), summary);
  const rows = second.rows;
  assert.deepEqual(rows.citation.map(c => {
    const e = rows.event.find(x => x.id === c.eventId);
    const s = rows.source.find(x => x.id === c.sourceId);
    return [e.type, s.title, c.page, c.quality];
  }), [
    ['MARRIAGE', 'The Meadow register', 'Marriage register, folio 7', 3],
    ['MARRIAGE', 'Marriage index', null, null],
    ['BIRTH', 'The Meadow register', 'Page 12, line 9', 0],
    ['BIRTH', 'The Meadow register', 'Page 15', 2],
  ]);
  assert.equal(rows.childInUnion[0].pedigree, 'ADOPTED');
  assert.equal(rows.source[0].notes, 'Reference\nPage @ archive');
  assert.equal(rows.source[0].repository, 'Town archive');
  assert.equal((await second.service.exportTree('empty')).gedcom, gedcom);
});

test('unknown, blank and omitted sex round-trip as U while M, F and X retain their values', async () => {
  for (const sex of ['', '1 SEX\n', '1 SEX   \n', '1 SEX U\n']) {
    const first = mock(), second = mock();
    const input = example.replace('0 TRLR', '0 @I4@ INDI\n1 NAME Robin /Fixture/\n' + sex + '0 TRLR');
    await first.service.importTree('empty', input);
    const { gedcom } = await first.service.exportTree('empty');
    assert.match(gedcom, /^0 @I4@ INDI\n1 NAME Robin \/Fixture\/\n2 GIVN Robin\n2 SURN Fixture\n1 SEX U$/m);
    await second.service.importTree('empty', gedcom);
    assert.deepEqual(second.rows.person.map(person => person.sex), ['MALE', 'FEMALE', 'NON_BINARY', 'UNKNOWN']);
  }
});

test('unsupported and duplicate sex stop import at the offending line before database access', async () => {
  const service = new GedcomService({ $transaction() { assert.fail('unexpected database access'); } });
  const invalid = [
    ['1 SEX Z', 'SEX_UNSUPPORTED', 8],
    ['1 SEX M\n1 SEX M', 'SEX_DUPLICATE', 9],
    ['1 SEX M\n1 SEX U', 'SEX_DUPLICATE', 9],
  ];
  for (const [field, reason, line] of invalid) {
    await assert.rejects(service.importTree('empty', example.replace('1 SEX M', field)), error => {
      const payload = error.getResponse();
      assert.equal(error.getStatus(), 400);
      assert.equal(payload.code, 'GEDCOM_INVALID');
      assert.equal(payload.reason, reason);
      assert.equal(payload.line, line);
      return true;
    });
  }
});

test('inline descriptions get fresh IDs and long Unicode fields remain intact', async () => {
  const first = mock(), second = mock();
  const title = 'x'.repeat(199) + '🔎 chapter';
  const input = example.replace('2 SOUR @S2@', '2 SOUR ' + title + '\n3 NOTE Field notes\n3 QUAY 1');
  await first.service.importTree('empty', input);
  const { gedcom } = await first.service.exportTree('empty');
  assert.match(gedcom, /2 SOUR @S3@\n3 QUAY 1/);
  assert.doesNotMatch(gedcom, /\uFFFD/);
  await second.service.importTree('empty', Buffer.from(gedcom, 'utf8').toString('utf8'));
  const inline = second.rows.source.find(r => r.gedcomId === '@S3@');
  assert.equal(inline.title, title);
  assert.equal(inline.notes, 'Field notes');
  assert.equal(second.rows.citation.find(c => c.quality === 1).sourceId, inline.id);
});

test('re-import and imports into trees containing only sources, media or families cannot overwrite data', async () => {
  for (const kind of ['person', 'source', 'media', 'union', 'all']) {
    const data = mock();
    if (kind === 'all') await data.service.importTree('empty', example);
    else data.rows[kind].push({ id: 'existing', gedcomId: '@I1@' });
    const before = structuredClone(data.rows);
    await assert.rejects(data.service.importTree('empty', example),
      e => e.getStatus() === 409 && e.getResponse().code === 'GEDCOM_TREE_NOT_EMPTY');
    assert.deepEqual(data.rows, before);
  }
});

test('bad references, conflicting evidence, malformed files and parent cycles fail before any writes', async () => {
  const invalid = [
    ['REFERENCE', example.replace('2 SOUR @S1@', '2 SOUR @S999@')],
    ['REFERENCE', example.replace('2 SOUR @S2@', '2 SOUR @I1@')],
    ['REFERENCE', example.replace('0 @S2@ SOUR', '0 @S1@ SOUR')],
    ['REFERENCE', example.replace('1 HUSB @I3@', '1 HUSB @I999@')],
    ['REFERENCE', example.replace('0 @S1@ SOUR', '0 SOUR')],
    ['REFERENCE', example.replace('2 NOTE @N1@', '2 NOTE @N2@')],
    ['REFERENCE', example.replace('2 SOUR @S1@', '2 SOUR @S1')],
    ['CITATION', example.replace('3 QUAY 0', '3 QUAY 9')],
    ['CITATION', example.replace('3 QUAY 0', '3 QUAY 0\n3 QUAY 1')],
    ['CITATION', example.replace('3 PAGE Page 15', '3 PAGE Page 12, line 9')],
    ['FAMILY', example.replace('1 CHIL @I1@', '1 CHIL @I3@')],
    ['FAMILY', example.replace('2 PEDI adopted', '2 PEDI made-up')],
    ['FAMILY', example.replace('0 TRLR', '0 @F2@ FAM\n1 WIFE @I1@\n1 CHIL @I2@\n0 TRLR')],
    ['NO_PEOPLE', '0 HEAD\n0 TRLR'],
    ['FORMAT', example.replace('3 QUAY 0', '99 QUAY 0')],
    ['FORMAT', example.replace('1 BIRT', '1 BIRT N')],
    ['FORMAT', example.replace('3 QUAY 0', '3\x00QUAY 0')],
    ['FORMAT', example.replace('0 TRLR', '')],
  ];
  for (const [reason, input] of invalid) {
    const service = new GedcomService({ $transaction() { assert.fail('unexpected database access'); } });
    await assert.rejects(service.importTree('empty', input), error => {
      assert.equal(error.getStatus(), 400);
      const payload = error.getResponse();
      assert.equal(payload.code, 'GEDCOM_INVALID');
      assert.equal(payload.reason, reason);
      assert.doesNotMatch(JSON.stringify(payload), /Reed|Meadow|Montréal/);
      return true;
    });
  }
});

test('census and christening evidence survive as named events and occupation keeps its text', async () => {
  const first = mock(), second = mock();
  const input = example.replace('1 MARR Y', '1 CENS').replace('1 BIRT', '1 OCCU Carpenter\n1 CHR');
  assert.deepEqual(await first.service.importTree('empty', input), summary);
  const { gedcom } = await first.service.exportTree('empty');
  assert.match(gedcom, /1 OCCU Carpenter\n1 EVEN\n2 TYPE Christening\n2 DATE 14 MAR 1930/);
  assert.match(gedcom, /1 EVEN\n2 TYPE Census\n2 DATE ABT 1928/);
  assert.deepEqual(await second.service.importTree('empty', gedcom), summary);
  const { rows } = second;
  for (const c of rows.citation) {
    const e = rows.event.find(row => row.id === c.eventId);
    assert.equal(e.description, e.personId ? 'Christening' : 'Census');
    assert.equal(e.type, 'OTHER');
  }
});

test('a duplicate reference to the same source and page does not duplicate evidence', async () => {
  const { service } = mock();
  const repeated = example.replace('3 QUAY 0', '3 QUAY 0\n2 SOUR @S1@\n3 PAGE Page 12, line 9\n3 QUAY 0')
    .replace('2 SOUR @S2@', '2 SOUR @S2@\n2 SOUR @S2@');
  assert.deepEqual(await service.importTree('empty', repeated), summary);
});

test('export will never emit malformed, ambiguous or cross-tree pointers', async () => {
  const data = mock();
  await data.service.importTree('empty', example);
  data.rows.source[0].gedcomId = '@I1@';
  data.rows.source[1].gedcomId = '@S1@\n0 injected';
  const { gedcom } = await data.service.exportTree('empty');
  assert.doesNotMatch(gedcom, /0 injected/);
  const refs = Array.from(gedcom.matchAll(/^0 (@.+?@) /gm), m => m[1]);
  assert.equal(new Set(refs).size, refs.length);
  const second = mock();
  assert.deepEqual(await second.service.importTree('empty', gedcom), summary);
  data.rows.citation[0].sourceId = 'other-tree';
  await assert.rejects(data.service.exportTree('empty'), e => e.getStatus() === 409);
});

test('batch inserts retain links across the statement boundary', async () => {
  const data = mock();
  const rows = Array.from({ length: 1101 }, (_, i) => '0 @I' + i + '@ INDI\n1 BIRT\n2 SOUR @S1@');
  assert.deepEqual(await data.service.importTree('empty', rows.join('\n') + '\n0 @S1@ SOUR\n1 TITL Index'),
    { persons: 1101, unions: 0, sources: 1, citations: 1101 });
  assert.equal(new Set(data.rows.citation.map(c => c.eventId)).size, 1101);
});

test('the controller checks tree access and requires a non-empty text upload', async () => {
  const denied = new GedcomController({}, { canContribute: async () => false });
  await assert.rejects(denied.import({}, 'empty', example), e => e.getStatus() === 403);
  const allowed = new GedcomController({}, { canContribute: async () => true });
  for (const body of ['', '\n', {}, null]) {
    await assert.rejects(allowed.import({}, 'empty', body),
      e => e.getStatus() === 400 && e.getResponse().code === 'GEDCOM_INVALID');
  }
});

test('the real HTTP role guard restricts both file operations to administrators', async t => {
  const { NestFactory, Reflector } = api('@nestjs/core');
  const { Module } = api('@nestjs/common');
  const { AuthGuard } = api('./dist/auth/auth.guard.js');
  const { TreeAccessService } = api('./dist/auth/tree-access.service.js');
  const { service } = mock();
  class Fixture {}
  Module({
    controllers: [GedcomController],
    providers: [
      { provide: GedcomService, useValue: service },
      { provide: TreeAccessService, useValue: { assertView: async () => {}, canContribute: async () => true } },
    ],
  })(Fixture);
  const app = await NestFactory.create(Fixture, { logger: false });
  t.after(() => app.close());
  const { createHash } = require('node:crypto');
  const digest = value => createHash('sha256').update(value).digest('hex');
  const token = role => (role === 'ADMIN' ? 'a' : 'b').repeat(43);
  const cookie = 'heritage_' + digest(process.env.FRONTEND_URL || '').slice(0, 12);
  const db = { session: { findUnique: async ({ where }) => {
    const role = ['ADMIN', 'MEMBER'].find(r => digest(token(r)) === where.digest);
    return role && { user: { id: role, role, suspendedAt: null } };
  } } };
  app.use(api('cookie-parser')());
  app.useGlobalGuards(new AuthGuard(new Reflector(), db));
  app.useBodyParser('text', { type: 'text/plain', limit: '25mb' });
  await app.listen(0, '127.0.0.1');
  const url = (await app.getUrl()) + '/api/trees/empty/gedcom';
  const send = (role, write) => fetch(url + (write ? '/import' : ''), {
    method: write ? 'POST' : 'GET',
    headers: { 'Content-Type': 'text/plain', ...(role && { Cookie: cookie + '=' + token(role) }) },
    body: write ? example : undefined,
  });
  for (const write of [false, true]) {
    assert.equal((await send(null, write)).status, 401);
    assert.equal((await send('MEMBER', write)).status, 403);
  }
  const upload = await send('ADMIN', true);
  assert.equal(upload.status, 201);
  assert.deepEqual(await upload.json(), summary);
  const conflict = await send('ADMIN', true);
  assert.equal(conflict.status, 409);
  assert.equal((await conflict.json()).code, 'GEDCOM_TREE_NOT_EMPTY');
  const file = await send('ADMIN', false);
  assert.equal(file.status, 200);
  assert.match(file.headers.get('cache-control'), /no-store/);
  checkExport(await file.text());
});

// Optional integration proof. This starts one throwaway PostgreSQL on loopback,
// never reads DATABASE_URL and never runs the migrations against an existing DB.
if (process.env.GEDCOM_TEST_DOCKER === '1') test('PostgreSQL concurrency, rollback and citation round-trip', async t => {
  const { randomBytes } = require('node:crypto');
  const { execFileSync } = require('node:child_process');
  const { readFileSync, readdirSync } = require('node:fs');
  const { setTimeout: delay } = require('node:timers/promises');
  const { PrismaService } = api('./dist/prisma/prisma.service.js');
  const image = 'postgres@sha256:6ffe8a1f493d046f17c6ba72238347d9b9c63bf90d1dd385ecee394942eaf8bc';
  const password = randomBytes(32).toString('hex');
  const docker = (args, options = {}) => execFileSync('docker', args,
    { encoding: 'utf8', stdio: 'pipe', timeout: 30000, ...options }).trim();
  const id = docker(['run', '--pull=never', '--rm', '--detach', '--env', 'POSTGRES_PASSWORD',
    '--tmpfs', '/var/lib/postgresql:rw,size=512m', '-p', '127.0.0.1::5432', image],
    { env: { ...process.env, POSTGRES_PASSWORD: password } });
  assert.match(id, /^[0-9a-f]{64}$/);
  let db;
  t.after(async () => {
    try { if (db) await db.$disconnect(); }
    finally { docker(['rm', '--force', id]); }
  });
  const address = docker(['port', id, '5432/tcp']);
  assert.match(address, /^127\.0\.0\.1:\d+$/);
  for (let i = 0; i < 45; i++) {
    try {
      docker(['exec', id, 'pg_isready', '-U', 'postgres', '-h', '127.0.0.1']);
      break;
    } catch (err) { if (i === 44) throw err; await delay(500); }
  }
  const files = readdirSync('prisma/migrations').filter(x => /^\d+_/.test(x)).sort();
  assert.ok(files.length);
  const sql = files.map(dir => readFileSync('prisma/migrations/' + dir + '/migration.sql', 'utf8')).join('\n');
  docker(['exec', '-i', id, 'psql', '-v', 'ON_ERROR_STOP=1', '-U', 'postgres'], { input: sql });
  db = new PrismaService({ getOrThrow: key => {
    assert.equal(key, 'DATABASE_URL');
    return 'postgresql://postgres:' + password + '@' + address + '/postgres';
  } });
  await db.$connect();
  const service = new GedcomService(db);
  const makeTree = async name => (await db.tree.create({ data: { name } })).id;
  const one = await makeTree('Fiction 1');
  const two = await makeTree('Fiction 2');
  const results = await Promise.allSettled([service.importTree(one, example), service.importTree(one, example)]);
  assert.equal(results.filter(x => x.status === 'fulfilled').length, 1);
  const conflict = results.find(x => x.status === 'rejected').reason;
  assert.equal(conflict.getResponse().code, 'GEDCOM_TREE_NOT_EMPTY');
  assert.equal(await db.citation.count(), 4);
  const { gedcom } = await service.exportTree(one);
  checkExport(gedcom);
  assert.deepEqual(await service.importTree(two, gedcom), summary);
  checkExport((await service.exportTree(two)).gedcom);
  const all = await db.citation.findMany({
    include: { source: true, event: { include: { person: true, union: true } } },
  });
  assert.equal(all.length, 8);
  for (const c of all) assert.equal(c.source.treeId, (c.event.person ?? c.event.union).treeId);
  const birth = all.find(c => c.source.treeId === one && c.quality === 0);
  assert.equal(birth.page, 'Page 12, line 9');
  const media = await db.media.create({
    data: { treeId: one, type: 'IMAGE', mimeType: 'image/webp', filePath: 'fictional.webp',
      links: { create: { eventId: birth.eventId } } },
  });
  await assert.rejects(service.importTree(one, gedcom), e => e.getStatus() === 409);
  assert.equal(await db.mediaLink.count({ where: { mediaId: media.id, eventId: birth.eventId } }), 1);
  assert.equal(await db.citation.count(), 8);
  const rollback = await makeTree('Rollback');
  await db.$executeRaw`ALTER TABLE "Citation" ADD CONSTRAINT fail_final_batch CHECK ("quality" <> 3) NOT VALID`;
  await assert.rejects(service.importTree(rollback, example), /fail_final_batch|constraint/i);
  for (const table of ['person', 'union', 'source']) assert.equal(await db[table].count({ where: { treeId: rollback } }), 0);
  assert.equal(await db.citation.count(), 8);
  await db.$executeRaw`ALTER TABLE "Citation" DROP CONSTRAINT fail_final_batch`;
  assert.deepEqual(await service.importTree(rollback, example), summary);
  if (process.env.GEDCOM_TEST_LARGE === '1') {
    await t.test('all 11,405 citations on a 13,419-person tree keep their targets', async () => {
      const original = await makeTree('Large fictional tree');
      const restored = await makeTree('Second copy');
      const lines = ['0 HEAD', '1 SOUR CHECK', '1 GEDC', '2 VERS 5.5.1', '1 CHAR UTF-8'];
      for (let i = 1; i <= 13419; i++) {
        lines.push('0 @I' + i + '@ INDI', '1 NAME Fiction' + i + ' /Sample/', '1 SEX ' + (i % 2 ? 'M' : 'F'),
          '1 BIRT', '2 DATE 1 JAN ' + (1820 + i % 110), '2 PLAC Example Village');
        if (i <= 10000) lines.push('2 SOUR @S' + (1 + i % 455) + '@', '3 PAGE Birth ' + i, '3 QUAY ' + i % 4);
        if (i <= 11320) lines.push('1 DEAT', '2 DATE ABT ' + (1880 + i % 110));
      }
      for (let i = 1; i <= 4649; i++) {
        lines.push('0 @F' + i + '@ FAM', '1 HUSB @I' + (2 * i - 1) + '@', '1 WIFE @I' + (2 * i) + '@');
        if (9298 + i <= 13419) lines.push('1 CHIL @I' + (9298 + i) + '@');
        lines.push('1 MARR', '2 DATE ABT 1890');
        if (i <= 1405) lines.push('2 SOUR @S' + (1 + i % 455) + '@', '3 PAGE Marriage ' + i, '3 QUAY ' + i % 4);
      }
      for (let i = 1; i <= 455; i++) lines.push('0 @S' + i + '@ SOUR', '1 TITL Record ' + i);
      lines.push('0 TRLR');
      const before = await db.event.count();
      const counts = await service.importTree(original, lines.join('\n'));
      assert.deepEqual(counts, { persons: 13419, unions: 4649, sources: 455, citations: 11405 });
      assert.equal(await db.event.count() - before, 29388);
      const { gedcom } = await service.exportTree(original);
      assert.deepEqual(await service.importTree(restored, gedcom), counts);
      assert.equal(await db.event.count() - before, 29388 * 2);
      const ref = { select: { gedcomId: true } };
      const evidence = treeId => db.citation.findMany({
        where: { source: { treeId } }, orderBy: { page: 'asc' },
        select: { page: true, quality: true, source: ref,
          event: { select: { type: true, dateValue: true, person: ref, union: ref } } },
      });
      assert.deepEqual(await evidence(original), await evidence(restored));
    });
  }
});
