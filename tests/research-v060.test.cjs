// Offline unit tests for v0.6.0 full-record search, EvidenceClaim, SearchLog, and Citation.personId.
'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');

const apiDist = path.resolve(__dirname, '../application/apps/heritage-api/dist');
const { TreeSearchService } = require(path.join(apiDist, 'research/search.service'));
const { EvidenceClaimsController } = require(path.join(apiDist, 'research/claims.controller'));
const { SearchLogsController } = require(path.join(apiDist, 'research/search-logs.controller'));
const { SourcesService } = require(path.join(apiDist, 'sources/sources.service'));

function makeAccess({ view = true, contribute = true, write = true } = {}) {
  return {
    async assertView() {
      if (!view) throw Object.assign(new Error('Forbidden'), { status: 403 });
    },
    async canContribute() {
      return contribute;
    },
    canWrite() {
      return write;
    },
  };
}

function makeSearchDb() {
  const called = [];
  const db = {
    person: {
      async findMany(args) {
        called.push({ model: 'person', args });
        return [{ id: 'p1', firstName: 'Arthur', lastName: 'Battersby', birthName: null, nickname: null, notes: 'Emigrated from Cork in 1825.' }];
      },
    },
    event: {
      async findMany(args) {
        called.push({ model: 'event', args });
        return [{
          id: 'e1', type: 'BAPTISM', description: null, dateValue: '1825', place: 'Cork, Ireland',
          notes: 'Parish register', personId: 'p1', unionId: null,
          person: { firstName: 'Arthur', lastName: 'Battersby' }, union: null,
        }];
      },
    },
    source: {
      async findMany(args) {
        called.push({ model: 'source', args });
        return [{ id: 's1', title: 'Cork Parish Register', author: 'Church of Ireland', publication: '1825', repository: 'PRONI', notes: null }];
      },
    },
    citation: {
      async findMany(args) {
        called.push({ model: 'citation', args });
        return [{
          id: 'c1', page: 'p. 42, entry 7', quality: 3, sourceId: 's1', eventId: 'e1', personId: null,
          source: { title: 'Cork Parish Register', notes: null },
          person: null,
          event: { id: 'e1', type: 'BAPTISM', dateValue: '1825', personId: 'p1', unionId: null, person: { firstName: 'Arthur', lastName: 'Battersby' } },
        }];
      },
    },
    evidenceClaim: {
      async findMany(args) {
        called.push({ model: 'evidenceClaim', args });
        return [{
          id: 'cl1', personId: 'p1', eventId: 'e1', unionId: null,
          claim: 'Arthur was baptized in Cork', grade: 'PROVEN',
          reviewState: args.where.reviewState ?? 'QUARANTINED',
          evidenceSummary: 'Direct parish record', conflicts: '', reasoning: 'Matches age',
          person: { firstName: 'Arthur', lastName: 'Battersby' },
        }];
      },
    },
    researchTask: {
      async findMany(args) {
        called.push({ model: 'researchTask', args });
        return [{
          id: 't1', personId: 'p1', eventId: null, question: 'Check Cork microfilm',
          collection: 'PRONI', reference: 'MIC 1', notes: 'Owner only', status: 'OPEN', priority: 'HIGH', outcome: 'PENDING',
          person: { firstName: 'Arthur', lastName: 'Battersby' },
        }];
      },
    },
    transcription: {
      async findMany(args) {
        called.push({ model: 'transcription', args });
        return [{
          mediaId: 'm1', text: 'Cork baptism entry for Arthur', language: 'eng',
          media: { title: 'Scan 1', links: [{ personId: 'p1', eventId: 'e1', sourceId: null }] },
        }];
      },
    },
    searchLog: {
      async findMany(args) {
        called.push({ model: 'searchLog', args });
        return [{
          id: 'l1', personId: 'p1', repository: 'PRONI', collection: 'Cork Baptisms',
          queryTerms: 'Battersby 1825', dateRange: '1820-1830', outcome: 'FOUND', notes: 'Found page 42',
          searchedAt: new Date('2026-12-30T00:00:00Z'),
          person: { firstName: 'Arthur', lastName: 'Battersby' },
        }];
      },
    },
  };
  return { db, called };
}

test('TreeSearchService strictly hides tasks, transcriptions, searchLogs, and quarantined claims from viewers/guests', async () => {
  const { db, called } = makeSearchDb();
  const service = new TreeSearchService(db, makeAccess({ view: true, contribute: false }));
  const res = await service.search({ id: 'u-guest' }, 'tree-1', { query: 'Cork' });

  assert.equal(res.canContribute, false);
  const queriedModels = new Set(called.map(c => c.model));
  assert.ok(queriedModels.has('person'));
  assert.ok(queriedModels.has('event'));
  assert.ok(queriedModels.has('source'));
  assert.ok(queriedModels.has('citation'));
  assert.ok(queriedModels.has('evidenceClaim'));
  // Editor-only tables MUST NEVER be queried or counted for guests!
  assert.equal(queriedModels.has('researchTask'), false);
  assert.equal(queriedModels.has('transcription'), false);
  assert.equal(queriedModels.has('searchLog'), false);
  assert.equal('task' in res.counts, false);
  assert.equal('transcription' in res.counts, false);
  assert.equal('searchLog' in res.counts, false);

  // EvidenceClaim query for guests MUST enforce reviewState = ACCEPTED
  const claimCall = called.find(c => c.model === 'evidenceClaim');
  assert.equal(claimCall.args.where.reviewState, 'ACCEPTED');

  // Even if a guest explicitly asks for types: ['task', 'transcription'], zero queries run
  called.length = 0;
  const probe = await service.search({ id: 'u-guest' }, 'tree-1', { query: 'Cork', types: ['task', 'transcription', 'searchLog'] });
  assert.equal(called.length, 0);
  assert.equal(probe.total, 0);
  assert.deepEqual(probe.counts, {});
});

test('TreeSearchService searches all 8 categories for editors/owners', async () => {
  const { db, called } = makeSearchDb();
  const service = new TreeSearchService(db, makeAccess({ view: true, contribute: true }));
  const res = await service.search({ id: 'u-owner' }, 'tree-1', { query: 'Cork' });

  assert.equal(res.canContribute, true);
  const queriedModels = new Set(called.map(c => c.model));
  assert.ok(queriedModels.has('researchTask'));
  assert.ok(queriedModels.has('transcription'));
  assert.ok(queriedModels.has('searchLog'));
  assert.equal(res.counts.task, 1);
  assert.equal(res.counts.transcription, 1);
  assert.equal(res.counts.searchLog, 1);
  assert.equal(res.total, 8);
});

test('EvidenceClaimsController forces ACCEPTED filter for guests and enforces optimistic concurrency for editors', async () => {
  let capturedWhere = null;
  let updateCount = 1;
  const db = {
    evidenceClaim: {
      async findMany(args) {
        capturedWhere = args.where;
        return [];
      },
    },
    async $transaction(fn) {
      return fn({
        person: { async findFirst() { return { id: 'p1' }; } },
        event: { async findFirst() { return { id: 'e1' }; } },
        union: { async findFirst() { return { id: 'u1' }; } },
        citation: { async count() { return 1; } },
        evidenceClaim: {
          async create({ data }) { return { id: data.id || 'cl-new', version: 1 }; },
          async updateMany() { return { count: updateCount }; },
        },
        evidenceClaimCitation: {
          async deleteMany() {},
          async createMany() {},
        },
      });
    },
  };

  // Guest requesting reviewState=QUARANTINED still gets forced to ACCEPTED
  const guestCtrl = new EvidenceClaimsController(db, makeAccess({ view: true, contribute: false }));
  await guestCtrl.list({ id: 'u-guest' }, 'tree-1', { reviewState: 'QUARANTINED' });
  assert.equal(capturedWhere.reviewState, 'ACCEPTED');

  // Guest cannot save
  await assert.rejects(() => guestCtrl.save({ id: 'u-guest' }, 'tree-1', { personId: 'p1', claim: 'Test' }));

  // Editor can create quarantined claim with citation links
  const editorCtrl = new EvidenceClaimsController(db, makeAccess({ view: true, contribute: true }));
  const created = await editorCtrl.save({ id: 'u-ed' }, 'tree-1', {
    actor: 'u-ed', version: 0, personId: 'p1', eventId: 'e1',
    claim: 'Born in Cork', grade: 'PROBABLE', reviewState: 'QUARANTINED',
    evidenceSummary: '1881 census', conflicts: '1891 says Dublin', reasoning: 'Earlier source preferred',
    citationIds: ['cit-1'],
  });
  assert.equal(created.version, 1);

  // Stale version update throws ConflictException (409)
  updateCount = 0;
  await assert.rejects(
    () => editorCtrl.save({ id: 'u-ed' }, 'tree-1', {
      actor: 'u-ed', id: 'cl-1', version: 1, personId: 'p1', claim: 'Stale edit',
    }),
    err => err.status === 409,
  );
});

test('SearchLogsController requires editor access and persists negative/found search logs', async () => {
  const createdRows = [];
  const db = {
    person: { async findFirst() { return { id: 'p1' }; } },
    searchLog: {
      async findMany() { return []; },
      async findFirst() { return null; },
      async create({ data }) {
        createdRows.push(data);
        return { id: 'log-1', searchedAt: data.searchedAt };
      },
    },
  };

  const guestCtrl = new SearchLogsController(db, makeAccess({ view: true, contribute: false }));
  await assert.rejects(() => guestCtrl.list({ id: 'u-guest' }, 'tree-1', {}), err => err.status === 403);

  const editorCtrl = new SearchLogsController(db, makeAccess({ view: true, contribute: true }));
  const saved = await editorCtrl.save({ id: 'u-ed' }, 'tree-1', {
    actor: 'u-ed', personId: 'p1', repository: 'LAC', collection: '1881 Census of Canada',
    queryTerms: 'Battersby, Ontario', dateRange: '1881', outcome: 'NEGATIVE',
    notes: 'Checked soundex variants; absent from district 142.',
  });
  assert.equal(saved.id, 'log-1');
  assert.equal(createdRows[0].outcome, 'NEGATIVE');
  assert.equal(createdRows[0].repository, 'LAC');
});

test('SourcesService.createCitation enforces eventId XOR personId and supports direct person citations', async () => {
  const created = [];
  const db = {
    source: { async findUnique({ where }) { return { id: where.id, treeId: 'tree-1' }; } },
    person: { async findUnique({ where }) { return { id: where.id, treeId: 'tree-1' }; } },
    event: { async findUnique({ where }) { return { id: where.id, person: { treeId: 'tree-1' }, union: null }; } },
    citation: {
      async create({ data }) {
        created.push(data);
        return { id: 'cit-new', ...data };
      },
    },
  };
  const service = new SourcesService(db);

  // Neither eventId nor personId -> 400
  await assert.rejects(
    () => service.createCitation({ sourceId: 's1', page: 'p. 1' }),
    err => err.status === 400,
  );
  // Both eventId and personId -> 400
  await assert.rejects(
    () => service.createCitation({ eventId: 'e1', personId: 'p1', sourceId: 's1' }),
    err => err.status === 400,
  );
  // Direct personId citation with page + quality -> succeeds!
  const direct = await service.createCitation({
    personId: 'p1', sourceId: 's1', page: 'Folio 12r', quality: 3,
  });
  assert.equal(direct.personId, 'p1');
  assert.equal(direct.eventId, undefined);
  assert.equal(direct.quality, 3);
  assert.equal(created.length, 1);
});
