// Offline. Use the same GraphQL package as the locked browser build.
'use strict';
const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const apps = path.resolve(__dirname, '../application/apps');
const gql = require('../.build/graphql');
const schemaText = fs.readFileSync(path.join(apps, 'heritage-api/schema.gql'), 'utf8');
const {TreeCanvas, Trees} = require('../application/apps/heritage-api/src/auth/viewer-queries.json');
const {install, RESEARCH, canvas, standaloneOrigin} = require('../application/apps/heritage-api/tree-read.cjs');

// Supply rows in storage order, deliberately different from ID order.
function rows(tree) {
  const id = n => tree + n;
  return {
    Person: ['3','2','1','4','5'].map(n => ({
      id:id(n), firstName:'Sample', lastName:null, sex:'NON_BINARY', photoMediaId:null,
    })),
    PersonEvent: [
      {personId:id(3),type:'BIRTH',dateValue:null},
      {personId:id(3),type:'BIRTH',dateValue:'1931'},
      {personId:id(2),type:'BIRTH',dateValue:'ABT 1911'},
      {personId:id(2),type:'BURIAL'},
      {personId:id(1),type:'CREMATION'},
      {personId:id(4),type:'DEATH'},
    ],
    Union: [{id:id('u2'),type:'MARRIAGE'},{id:id('u1'),type:'UNKNOWN'}],
    UnionEvent: [
      {unionId:id('u2'),type:'ENGAGEMENT',dateValue:'BEF 1940'},
      {unionId:id('u2'),type:'MARRIAGE',dateValue:'1940'},
      {unionId:id('u2'),type:'ANNULMENT'},
    ],
    UnionPartner: [1,3,2].map(n => ({unionId:id('u2'),personId:id(n)})),
    ChildInUnion: [5,4].map(n => ({unionId:id('u2'),personId:id(n)})),
  };
}

function setup({missingResolver = false} = {}) {
  const schema = gql.buildSchema(schemaText);
  const field = (type, name) => schema.getType(type).getFields()[name];
  const reads = [], original = [];
  function fetchRows(table, keys) {
    const ids = Array.isArray(keys) ? keys : [keys];
    const tree = ids[0][0];
    assert(['a','b'].includes(tree) && ids.every(id => id.startsWith(tree)), 'Unexpected parent tree scope');
    reads.push(tree);
    const result = rows(tree)[table];
    assert(result, 'Unhandled fixture table '+table);
    return result;
  }
  const db = {
    async $queryRaw(parts, ...values) {
      const sql = parts.join('?');
      assert.match(sql, /^\s*(?:SELECT\b|WITH ordered AS MATERIALIZED\s*\(\s*SELECT\b)/i);
      assert.doesNotMatch(sql, /\b(?:UPDATE|DELETE|INSERT|ALTER|DROP|TRUNCATE)\b/i);
      assert.equal(values.length,1,'Parameterize each query with the authorized tree or union IDs');
      const table = sql.match(/\bFROM\s+"(\w+)"/i)?.[1];
      if (sql.includes(' AS citation')) {
        const union = sql.includes('JOIN "Union"');
        const key = values[0];
        assert.match(sql, /WHERE [up]\."treeId" = \?/);
        assert.match(sql, /WHEN s\."treeId" = [up]\."treeId"/);
        assert.doesNotMatch(sql, /notes|address|phone|email|description|media|password/i);
        reads.push(key);
        const row = {owner:key + (union ? 'u1' : '1'), id:key+'e1', type:union ? 'MARRIAGE':'BIRTH',
          dateValue:'BET 1912 AND 1914',place:'York, England'};
        return [{...row, citation:key+'c'}, {...row,citation:key+'d'},
          {...row,id:key+'e2',type:'OTHER',dateValue:null,place:null,citation:null}];
      }
      if (table==='Person' && Array.isArray(values[0])) {
        reads.push(values[0]);
        return values[0].flatMap(treeId=>rows(treeId).Person.map(({id})=>({id,treeId})));
      }
      return fetchRows(table === 'Event'
        ? (sql.includes('"unionId"') ? 'UnionEvent' : 'PersonEvent') : table, values[0]);
    },
  };
  const tree = id => ({id, name:'Sample', createdAt:'2026-01-01'});
  const guarded = (_, {id}, {grants}) => {
    if (!grants.includes(id)) throw Error('Access denied');
    return tree(id);
  };
  const list = (_, args, {grants}) => grants.map(tree);
  const self = (parent, args, {identity}) => identity?.[parent.id] ?? null;
  field('Query','trees').resolve = list;
  field('Query','tree').resolve = guarded;
  field('Mutation','updateTree').resolve = guarded;
  field('Tree','mySelfPersonId').resolve = self;
  for (const [type, names] of [
    ['Tree',['persons','unions']], ['Person',['deceased','birthDate','events']], ['Event',['citations']],
    ['Union',['partners','date','dissolved','children','events']], ['UnionChild',['person']],
  ]) for (const name of names) {
    field(type, name).resolve = (parent, args, context, info) => {
      original.push(type+'.'+info.fieldName);
      if (name === 'persons') return [{id:'regular',sex:'MALE',notes:'Original'}];
      if (name === 'unions' || name === 'events') return [];
      if (name === 'deceased') return false;
      if (name === 'birthDate') return '1900';
      throw Error('Unexpected fallback');
    };
  }
  if (missingResolver) field('Person','birthDate').resolve = undefined;
  install(schema, db, gql);
  assert.equal(field('Query','trees').resolve, list);
  assert.equal(field('Query','tree').resolve, guarded);
  assert.equal(field('Mutation','updateTree').resolve, guarded);
  assert.equal(field('Tree','mySelfPersonId').resolve, self);
  const run = (source, grants=['a'], id='a', identity={}, role='ADMIN', researchTreeId) => {
    const document = typeof source === 'string' ? gql.parse(source) : source;
    assert.deepEqual(gql.validate(schema, document), []);
    return gql.execute({schema, document, contextValue:{grants, identity, req:{user:{role},researchTreeId}}, variableValues:{id}});
  };
  return {run, reads, original, db};
}

test('standalone startup prefers HERITAGE_* and falls back to HEIRLOOM_* only when absent', () => {
  const code = 's'.repeat(24);
  const url = 'https://family.example.test';
  const legacy = { FRONTEND_URL: url, HEIRLOOM_MODE: 'standalone', HEIRLOOM_SETUP_CODE: code };
  const current = { FRONTEND_URL: url, HERITAGE_MODE: 'standalone', HERITAGE_SETUP_CODE: code };
  assert.equal(standaloneOrigin(current).origin, url);
  assert.equal(standaloneOrigin(legacy).origin, url);
  assert.equal(standaloneOrigin({ ...legacy, ...current }).origin, url);
  assert.equal(standaloneOrigin({
    ...legacy, HERITAGE_MODE: 'standalone', HERITAGE_SETUP_CODE: 'n'.repeat(24),
  }).origin, url);
  for (const patch of [
    { HERITAGE_MODE: 'production' },
    { HERITAGE_MODE: '' },
    { HERITAGE_SETUP_CODE: 'short' },
    { HERITAGE_SETUP_CODE: '' },
    { HERITAGE_SETUP_CODE: 's'.repeat(23) },
  ]) {
    assert.throws(() => standaloneOrigin({ ...legacy, ...patch }),
      /Configure a private origin and setup code/);
  }
  for (const env of [
    { FRONTEND_URL: url, HERITAGE_SETUP_CODE: code },
    { FRONTEND_URL: url, HERITAGE_MODE: 'standalone' },
    { ...current, HERITAGE_MODE: undefined },
    { ...current, HERITAGE_SETUP_CODE: undefined },
    { ...current, HERITAGE_SETUP_CODE: code.slice(1) },
  ]) {
    assert.throws(() => standaloneOrigin(env), /Configure a private origin and setup code/);
  }
  for (const bad of [
    url + '/', url + '/path', 'http://family.example.test', 'http://127.0.0.1',
    'http://localhost.evil.test',
  ]) {
    assert.throws(() => standaloneOrigin({ ...current, FRONTEND_URL: bad }),
      /Configure a private origin and setup code/);
  }
  assert.throws(() => standaloneOrigin({ ...current, FRONTEND_URL: 'not a url' }), /Invalid URL/);
  assert.equal(standaloneOrigin({ ...current, FRONTEND_URL: 'https://localhost:8443' }).origin, 'https://localhost:8443');
  assert.equal(standaloneOrigin({ ...current, FRONTEND_URL: 'http://localhost' }).origin, 'http://localhost');
  assert.equal(standaloneOrigin({ ...current, FRONTEND_URL: 'http://localhost:5173' }).origin, 'http://localhost:5173');
});

test('the pinned canvas preserves first dates, relationship ordering and nested field types', async () => {
  const {run, original} = setup();
  const {errors, data} = await run(TreeCanvas);
  assert.ifError(errors?.[0]);
  assert.deepEqual(original, []);
  assert.deepEqual(data.tree.persons.map(p => [p.id,p.birthDate,p.deceased]), [
    ['a3',null,false], ['a2','ABT 1911',true], ['a1',null,true], ['a4',null,true], ['a5',null,false],
  ]);
  assert(data.tree.persons.every(p => p.sex === 'NON_BINARY' && p.photoMediaId === null && p.lastName === null));
  const [family, empty] = data.tree.unions;
  assert.deepEqual([family.id,family.date,family.dissolved], ['au2','BEF 1940',true]);
  assert.deepEqual(family.partners.map(p => p.id), ['a1','a3','a2']);
  assert.deepEqual(family.children.map(c => [c.__typename,c.person.id]), [['UnionChild','a5'],['UnionChild','a4']]);
  assert.deepEqual([empty.id,empty.date,empty.dissolved,empty.partners,empty.children], ['au1',null,false,[],[]]);
});

test('the fast path returns exactly the same fields, order and types as TreeCanvas', async () => {
  const {run, db} = setup();
  for (const id of ['a', 'b']) {
    const {data} = await run(TreeCanvas, [id], id);
    const {persons, unions} = data.tree;
    assert.deepEqual(await canvas(db, id), JSON.parse(JSON.stringify({persons, unions})));
  }
});

test('one reused document honors independent roots, identity, revocation and empty grants', async () => {
  const {run, reads} = setup();
  const doc = gql.parse(TreeCanvas);
  const results = await Promise.all([run(doc, ['a'], 'a', {a:'a3'}),run(doc, ['b'], 'b'),run(doc)]);
  for (const {errors} of results) assert.ifError(errors?.[0]);
  assert.deepEqual(results.map(r => [r.data.tree.persons[0].id,r.data.tree.mySelfPersonId]),
    [['a3','a3'],['b3',null],['a3',null]]);
  reads.length = 0;
  const denied = await run(doc, []);
  assert.match(denied.errors[0].message, /Access denied/);
  assert.equal(denied.data, null);
  assert.deepEqual((await run(Trees, [])).data.trees, []);
  assert.deepEqual(reads, []);
  const list = await run(Trees, ['b','a'], 'untrusted');
  assert.ifError(list.errors?.[0]);
  assert.deepEqual(list.data.trees.map(t => t.persons[0].id), ['b3','a3']);
  assert.deepEqual(reads, [['b','a']]);
  reads.length=0;
  const [left,right]=await Promise.all([run(Trees,['b']),run(Trees,['a'])]);
  assert.deepEqual(left.data.trees[0].persons.map(p=>p.id),['b3','b2','b1','b4','b5']);
  assert.deepEqual(right.data.trees[0].persons.map(p=>p.id),['a3','a2','a1','a4','a5']);
  assert.deepEqual(reads,['b','a']);
});

test('a renamed, wider, aliased or conditional request and a same-name mutation all fall back', async () => {
  const {run, reads, original} = setup();
  for (const query of [
    TreeCanvas.replace('TreeCanvas','Other'),
    TreeCanvas.replace('photoMediaId','photoMediaId notes'),
    TreeCanvas.replace('{tree(', '{alternate:tree('),
    TreeCanvas.replace('persons{','persons @include(if:true){'),
    'mutation TreeCanvas($id:ID!){updateTree(id:$id,input:{name:"Test"}){persons{id birthDate deceased}}}',
  ]) {
    original.length = 0;
    const result = await run(query);
    assert.ifError(result.errors?.[0]);
    assert(original.includes('Tree.persons') && original.includes('Person.birthDate') && original.includes('Person.deceased'));
    assert.deepEqual(reads, []);
  }
});

test('failed reads propagate without returning a partial graph', async () => {
  const {run, db} = setup();
  db.$queryRaw = async () => { throw Error('Read failed'); };
  const result = await run(TreeCanvas);
  assert.match(result.errors[0].message, /Read failed/);
  assert.equal(result.data, null);
});

test('an unexpected upstream field implementation stops installation', () => {
  assert.throws(() => setup({missingResolver:true}), /Person\.birthDate/);
});

test('the exact client research projection preserves event owners, citations, missing and fuzzy dates', async () => {
  const client = fs.readFileSync(path.join(apps, 'heritage-app/src/components/tree2d/research.ts'), 'utf8');
  assert.equal(gql.stripIgnoredCharacters(client.match(/TREE_RESEARCH = `([^`]+)`/)[1]), RESEARCH);
  const {run, reads, original} = setup();
  const document = gql.parse(RESEARCH);
  const results = await Promise.all([run(document),run(document,['b'],'b')]);
  assert.deepEqual(original, []);
  for (const [i, key] of ['a','b'].entries()) {
    const {errors, data} = results[i];
    assert.ifError(errors?.[0]);
    const {persons,unions} = data.tree;
    assert.equal(reads.filter(id => id === key).length,4);
    assert.equal(persons.length,5);
    assert.equal(unions.length,2);
    assert.equal(persons[0].events.length,0);
    assert.equal(unions[0].events.length,0);
    for (const item of [persons[2],unions[1]]) {
      assert.equal(item.events.length,2);
      assert.equal(item.events[0].type,item === persons[2] ? 'BIRTH' : 'MARRIAGE');
      assert.equal(item.events[0].dateValue,'BET 1912 AND 1914');
      assert.deepEqual(item.events[0].citations.map(c => c.id),[key+'c',key+'d']);
      assert.equal(item.events[1].place,null);
      assert.equal(item.events[1].dateValue,null);
      assert.deepEqual(item.events[1].citations,[]);
    }
  }
});

test('research requires an authorized tree and administrator or a request-scoped editor grant', async () => {
  const {run, reads, db} = setup();
  const doc = gql.parse(RESEARCH);
  assert.ifError((await run(doc)).errors?.[0]);
  reads.length = 0;
  assert.ifError((await run(doc,['a'],'a',{},'MEMBER','a')).errors?.[0]);
  reads.length = 0;
  for (const [grants,role] of [[[],'ADMIN'],[['a'],'MEMBER'],[['a'],null]]) {
    const {data,errors} = await run(doc,grants,'a',{},role,'b');
    assert.equal(data,null);
    assert.match(errors[0].message,/Forbidden|Access denied/);
  }
  assert.deepEqual(reads,[]);
  const wider = await run(RESEARCH.replace('birthName','notes birthName'));
  assert.ifError(wider.errors?.[0]);
  assert.equal(wider.data.tree.persons[0].notes,'Original');
  assert.deepEqual(reads,[]);
  db.$queryRaw = async () => { throw Error('Read failed'); };
  const failed = await run(doc);
  assert.equal(failed.data,null);
  assert.match(failed.errors[0].message,/Read failed/);
});
