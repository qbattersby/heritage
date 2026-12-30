// Isolated controller tests. The installation check additionally exercises PostgreSQL and nginx.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const api = require('node:module').createRequire(require('node:path').resolve('package.json'));
api('reflect-metadata');
const { ResearchTasksController } = api('./dist/research/tasks.controller.js');
const { TreeAccessService } = api('./dist/auth/tree-access.service.js');

const user = { role: 'MEMBER', id: 'researcher' };
const task = { actor: user.id, id: 'task1', personId: 'a', eventId: 'event1', question: 'Where was the wedding?',
  collection: 'St. Mary', reference: '1871, page 32', notes: 'Checked May to June.', status: 'ACTIVE',
  priority: 'HIGH', outcome: 'NEGATIVE', assignment: 'mine', version: 0 };

function setup() {
  const saved = new Map();
  const searches = [];
  const roles = { shared: 'CONTRIBUTOR', viewing: 'VIEWER' };
  const db = {
    treeMembership: { findUnique: async ({ where }) => ({ role: roles[where.userId_treeId.treeId] }) },
    person: { findFirst: async ({ where }) => where.id === 'a' && where.treeId === 'shared' },
    event: { findFirst: async ({ where }) => {
      assert.deepEqual(where.OR, [{ personId: 'a', unionId: null },
        { personId: null, union: { treeId: 'shared', partners: { some: { personId: 'a' } } } }]);
      return where.id === 'event1';
    } },
    $transaction: fn => fn(db),
    researchTask: {
      count: async ({ where }) => [...saved.values()].filter(row => row.status !== where.status.not).length,
      create: async ({ data }) => saved.set(data.id, { ...data, version: 1 }),
      updateMany: async ({ where, data }) => {
        const row = saved.get(where.id);
        assert.deepEqual(Object.keys(where).sort(), ['id', 'personId', 'treeId', 'version']);
        if (!row || Object.entries(where).some(([key, value]) => row[key] !== value)) return { count: 0 };
        Object.assign(row, data, { version: row.version + data.version.increment });
        return { count: 1 };
      },
      findMany: async ({ where, skip, take, include }) => {
        assert.equal(where.treeId, 'shared');
        assert.deepEqual(include.assignee, { select: { displayName: true } });
        const { AND, ...fields } = where;
        if (AND) searches.push(AND);
        return [...saved.values()].filter(row => Object.entries(fields).every(([key, value]) =>
          value === undefined || (value?.not ? row[key] !== value.not : value?.lt ? !!row[key] && row[key] < value.lt : row[key] === value))).slice(skip, skip + take);
      },
    },
  };
  return { controller: new ResearchTasksController(db, new TreeAccessService(db)), roles, saved, searches };
}

test('Tasks recheck editor membership and reject foreign entities, invalid data and attribution', async () => {
  const { controller, roles, saved } = setup();
  for (const tree of ['viewing', 'private']) {
    await assert.rejects(controller.list(user, tree, {}), { status: 403 });
    await assert.rejects(controller.save(user, tree, task), { status: 403 });
  }
  for (const input of [{ personId: 'foreign' }, { eventId: 'foreign' }, { notes: 'a'.repeat(5001) },
    { assignment: 'other' }, { question: ' ' }, { status: 'toString' }, { version: -1 }, { personId: null }]) {
    await assert.rejects(controller.save(user, 'shared', { ...task, ...input }), { status: 400 });
  }
  await assert.rejects(controller.save(user, 'shared', { ...task, actor: 'other' }), { status: 403 });
  roles.shared = 'VIEWER';
  await assert.rejects(controller.save(user, 'shared', task), { status: 403 });
  assert.equal(saved.size, 0);
});

test('Tasks preserve negative findings, prevent stale saves and restrict list results', async () => {
  const { controller } = setup();
  await controller.save(user, 'shared', task);
  const first = await controller.list(user, 'shared', { mine: '1', status: 'ACTIVE', person: 'a' });
  assert.equal(first.tasks[0].outcome, 'NEGATIVE');
  assert.equal(first.tasks[0].mine, true);
  assert.equal(first.tasks[0].assigneeId, undefined);
  assert.equal(first.tasks[0].editorId, undefined);
  const edit = { ...task, version: 1, status: 'DONE', assignment: 'none' };
  assert.deepEqual(await controller.save(user, 'shared', edit), { id: 'task1', version: 2 });
  await assert.rejects(controller.save(user, 'shared', edit), { status: 409 });
  await assert.rejects(controller.save({ ...user, role: 'ADMIN' }, 'other',
    { ...edit, version: 2, personId: null, eventId: null }), { status: 409 });
  assert.equal((await controller.list(user, 'shared', { mine: '1' })).tasks.length, 0);
  assert.equal((await controller.list(user, 'shared', { priority: 'HIGH' })).tasks[0].status, 'DONE');
  for (let i=0; i<25; i++) await controller.save(user, 'shared', { ...task, id: 'new'+i });
  assert.equal((await controller.list(user, 'shared', {})).more, true);
  assert.equal((await controller.list(user, 'shared', { page: '1' })).tasks.length, 1);
});

test('Outcome filter and oldest outstanding order span completed-task page boundaries', async () => {
  const { controller } = setup();
  for (const [status, count] of [['DONE', 26], ['BLOCKED', 2]]) {
    for (let i = 0; i < count; i++) await controller.save(user, 'shared', { ...task, id: status + i, status });
  }
  const list = query => controller.list(user, 'shared', { order: 'oldest', ...query });
  assert.equal((await list({})).tasks[0].status, 'BLOCKED');
  assert.equal((await list({ page: '1' })).tasks[0].id, 'DONE23');
  assert.equal((await list({ status: 'BLOCKED', outcome: 'NEGATIVE' })).tasks.length, 2);
  assert.equal((await list({ outcome: 'CONFLICT' })).tasks.length, 0);
  await assert.rejects(list({ outcome: 'unknown' }), { status: 400 });
  await assert.rejects(list({ order: 'random' }), { status: 400 });
});

test('Task due dates are optional calendar days and overdue excludes completed work', async () => {
  const { controller } = setup();
  for (const dueDate of ['2027-02-29', '2025-04-31', '12-01-2026', '2028-01-01T12:00Z', '2026-13-01', 42, '']) {
    await assert.rejects(controller.save(user, 'shared', { ...task, dueDate }), { status: 400 });
  }
  await controller.save(user, 'shared', { ...task, dueDate: '2028-02-29' });
  await controller.save(user, 'shared', { ...task, id: 'done', status: 'DONE', dueDate: '2028-01-01' });
  await controller.save(user, 'shared', { ...task, id: 'undated' });
  const list = overdueBefore => controller.list(user, 'shared', { order: 'due', overdueBefore });
  assert.equal((await list('2028-02-29')).tasks.length, 0);
  assert.deepEqual((await list('2028-03-01')).tasks.map(t => t.dueDate), ['2028-02-29']);
  await controller.save(user, 'shared', { ...task, version: 1 });
  assert.equal((await list('2028-03-01')).tasks[0].dueDate, '2028-02-29');
  await controller.save(user, 'shared', { ...task, version: 2, dueDate: null });
  assert.equal((await list('2028-03-01')).tasks.length, 0);
  await assert.rejects(list('2028-02-31'), { status: 400 });
});

test('Shared search scopes every word, treats wildcard text literally and rejects unauthorized access', async () => {
  const { controller, searches } = setup();
  for (const tree of ['viewing', 'private'])
    await assert.rejects(controller.search(user, tree, {}, { term: 'Register' }), { status: 403 });
  for (const body of [{term: ' '}, {term: {}}, null, {term: 'a'.repeat(161)}])
    await assert.rejects(controller.search(user, 'shared', {}, body), { status: 400 });
  await controller.search(user, 'shared', {}, { term: '  Reed   90%_\\  ' });
  const [[name, token]] = searches;
  assert.equal(name.OR[0].question.contains, 'Reed');
  assert.equal(name.OR.at(-1).person.is.treeId, 'shared');
  assert.deepEqual(token.OR[3].notes, { contains: '90\\%\\_\\\\', mode: 'insensitive' });
});
