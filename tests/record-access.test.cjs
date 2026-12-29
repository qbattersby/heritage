// Run next to the compiled application with node --test <path-to-this-file>.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { createRequire } = require('node:module');
const api = createRequire(require('node:path').resolve('package.json'));
api('reflect-metadata');
const { AuthGuard } = api('./dist/auth/auth.guard.js');
const { MutationScopeService } = api('./dist/auth/mutation-scope.service.js');
const { TreeAccessService } = api('./dist/auth/tree-access.service.js');
const { Reflector } = api('@nestjs/core');
const { parse } = api('graphql');

const fields = ['person','union'];
const reads = api('./dist/auth/viewer-queries.json');
const name = 'heritage_' + require('node:crypto').createHash('sha256').update(process.env.FRONTEND_URL || '').digest('hex').slice(0,12);
for (const field of fields) {
  test('checks current tree membership for each ' + field + ' read', async () => {
    let allowed = new Set(['shared']);
    const mock = {
      session: { findUnique: async () => ({ user: { id: 'demo', role: 'MEMBER', suspendedAt:null } }) },
      treeMembership: { findUnique: async ({ where }) =>
        allowed.has(where.userId_treeId.treeId) ? {} : null },
    };
    const table = field === 'mediaItem' ? 'media' : field;
    mock[table] = { findUnique: async ({ where }) => {
      if (where.id === 'absent') return null;
      const parent = { treeId: where.id };
      return field === 'event' ? { person: null, union: parent } : parent;
    } };
    const guard = new AuthGuard(new Reflector(),
      mock, new MutationScopeService(mock), new TreeAccessService(mock));
    const call = (id) => {
      const info = { fieldName:field, operation:parse(field === 'person' ? reads.PersonDetail : reads.UnionDetail).definitions[0] };
      const req = {cookies:{[name]:'x'.repeat(43)},headers:{}};
      return guard.canActivate({
        getType: () => 'graphql', getClass: () => AuthGuard, getHandler: () => AuthGuard.prototype.canActivate,
        getArgs: () => [null, {id}, {req}, info],
      });
    };
    assert.equal(await call('shared'), true);
    await assert.rejects(call('private'), { status: 403 });
    await assert.rejects(call('absent'), { status: 403 });
    allowed.clear();
    await assert.rejects(call('shared'), { status: 403 });
  });
}
