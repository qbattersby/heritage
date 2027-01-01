// Heirloom 167eeaea. Modified 2026-12-29 for standalone. AGPL-3.0-only.
// Run next to dist/main.js. Original Nest modules and guards, with a batched
// read for exact tree selections and same-origin sessions.
'use strict';

const CANVAS = 'query TreeCanvas($id:ID!){tree(id:$id){id name mySelfPersonId persons{id firstName lastName sex photoMediaId birthDate deceased __typename}unions{id type dissolved date partners{id __typename}children{person{id __typename}__typename}__typename}__typename}}';
const LIST = 'query Trees{trees{id name description icon color createdAt persons{id __typename}__typename}}';
const RESEARCH = 'query TreeResearch($id:ID!){tree(id:$id){id persons{id birthName nickname events{id type dateValue place citations{id}}}unions{id events{id type dateValue place citations{id}}}}}';
const ready = Symbol('projected tree field');

function group(rows, key) {
  const groups = new Map();
  for (const row of rows) {
    const list = groups.get(row[key]);
    if (list) list.push(row);
    else groups.set(row[key], [row]);
  }
  return groups;
}

// The list loader orders all of the authenticated user's trees together,
// then groups the result. Individual sorts change the order of name ties.
async function listByTree(db, treeIds) {
  if (treeIds.length === 1) {
    const id = treeIds[0];
    const people = await db.$queryRaw`
      WITH ordered AS MATERIALIZED (
        SELECT * FROM "Person" WHERE "treeId" = ${id}
        ORDER BY "lastName" ASC, "firstName" ASC
      )
      SELECT id FROM ordered`;
    return new Map([[id, people]]);
  }
  const people = await db.$queryRaw`
    WITH ordered AS MATERIALIZED (
      SELECT * FROM "Person" WHERE "treeId" = ANY(${treeIds}::text[])
      ORDER BY "lastName" ASC, "firstName" ASC
    )
    SELECT id, "treeId" FROM ordered`;
  return group(people, 'treeId');
}

// Match EntityLoaders, including event chronology and the database's link
// order. Selecting a date uses the first matching event even if its date is null.
async function persons(db, treeId) {
  // Keep the loader's full sort before projecting the permitted columns.
  // Narrowing it first changes the tie order and moves branches between visits.
  const [rows, lifeEvents] = await Promise.all([
    db.$queryRaw`
    WITH ordered AS MATERIALIZED (
      SELECT * FROM "Person" WHERE "treeId" = ${treeId}
      ORDER BY "lastName" ASC, "firstName" ASC
    )
    SELECT id, "firstName", "lastName", sex::text, "photoMediaId" FROM ordered`,
    db.$queryRaw`
    SELECT e."personId", e.type::text, e."dateValue"
    FROM "Event" e JOIN "Person" p ON p.id = e."personId"
    WHERE p."treeId" = ${treeId} AND e.type IN ('BIRTH','DEATH','BURIAL','CREMATION')
    ORDER BY e."dateSort" ASC, e."createdAt" ASC`,
  ]);
  const events = group(lifeEvents, 'personId');
  return rows.map(({id, firstName, lastName, sex, photoMediaId}) => {
    const list = events.get(id) || [];
    return {
      id, firstName, lastName, sex, photoMediaId, [ready]:true,
      birthDate:list.find(e => e.type === 'BIRTH')?.dateValue ?? null,
      deceased:list.some(e => e.type !== 'BIRTH'),
    };
  });
}

async function unions(db, treeId) {
  const rows = await db.$queryRaw`
    SELECT id, type::text FROM "Union" WHERE "treeId" = ${treeId} ORDER BY "createdAt" ASC`;
  if (!rows.length) return rows;
  const ids = rows.map(row => row.id);
  const [events, partners, children] = await Promise.all([
    db.$queryRaw`SELECT "unionId", type::text, "dateValue" FROM "Event"
      WHERE "unionId" = ANY(${ids}::text[]) AND type IN ('MARRIAGE','ENGAGEMENT','DIVORCE','ANNULMENT')
      ORDER BY "dateSort" ASC, "createdAt" ASC`,
    db.$queryRaw`SELECT "unionId", "personId" FROM "UnionPartner" WHERE "unionId" = ANY(${ids}::text[])`,
    // The original link selection includes pedigree. Selecting only the two
    // IDs can force an index-only scan that reorders siblings by UUID.
    db.$queryRaw`SELECT "unionId", "personId", pedigree::text FROM "ChildInUnion" WHERE "unionId" = ANY(${ids}::text[])`,
  ]);
  const byUnion = group(events, 'unionId');
  const mates = group(partners, 'unionId');
  const kids = group(children, 'unionId');
  for (const row of rows) {
    const list = byUnion.get(row.id) || [];
    row.date = list.find(e => e.type === 'MARRIAGE' || e.type === 'ENGAGEMENT')?.dateValue ?? null;
    row.dissolved = list.some(e => e.type === 'DIVORCE' || e.type === 'ANNULMENT');
    row.partners = (mates.get(row.id) || []).map(link => ({id:link.personId}));
    row.children = (kids.get(row.id) || []).map(link => ({person:{id:link.personId}, [ready]:true}));
    row[ready] = true;
  }
  return rows;
}

// A fixed projection avoids running GraphQL field resolution on every node.
// Copy only the fields in the public TreeCanvas contract, even if the readers
// gain extra columns later. Never share rows or session state across requests.
async function canvas(db, treeId) {
  const [people, families] = await Promise.all([persons(db, treeId), unions(db, treeId)]);
  const ref = ({id}) => ({id, __typename:'Person'});
  return {
    persons: people.map(({id, firstName, lastName, sex, photoMediaId, birthDate, deceased}) =>
      ({id, firstName, lastName, sex, photoMediaId, birthDate, deceased, __typename:'Person'})),
    unions: families.map(({id, type, dissolved, date, partners, children}) => ({
      id, type, dissolved, date, partners:partners.map(ref),
      children:children.map(({person}) => ({person:ref(person), __typename:'UnionChild'})),
      __typename:'Union',
    })),
  };
}

// One optional read for Places, advanced search and the fan evidence lens.
// Never load contact addresses, notes, source text or photographs here.
// Keep union events separate so a marriage counts once, even with two partners.
async function research(db, treeId, context, forUnions) {
  const req = context?.req;
  if (req?.user?.role !== 'ADMIN' &&
      !(req?.user?.role === 'MEMBER' && req.researchTreeId === treeId)) throw Error('Forbidden');
  const [owners, events] = await Promise.all(forUnions ? [
    db.$queryRaw`SELECT id FROM "Union" WHERE "treeId" = ${treeId} ORDER BY "createdAt" ASC`,
    db.$queryRaw`
      SELECT e."unionId" AS owner, e.id, e.type::text, e."dateValue", e.place,
        CASE WHEN s."treeId" = u."treeId" THEN c.id END AS citation
      FROM "Event" e JOIN "Union" u ON u.id = e."unionId"
      LEFT JOIN "Citation" c ON c."eventId" = e.id
      LEFT JOIN "Source" s ON s.id = c."sourceId"
      WHERE u."treeId" = ${treeId} AND e."personId" IS NULL
      ORDER BY e."dateSort", e."createdAt", e.id, c.id`,
  ] : [
    db.$queryRaw`
      WITH ordered AS MATERIALIZED (
        SELECT * FROM "Person" WHERE "treeId" = ${treeId}
        ORDER BY "lastName" ASC, "firstName" ASC
      )
      SELECT id, "birthName", nickname FROM ordered`,
    db.$queryRaw`
      SELECT e."personId" AS owner, e.id, e.type::text, e."dateValue", e.place,
        CASE WHEN s."treeId" = p."treeId" THEN c.id END AS citation
      FROM "Event" e JOIN "Person" p ON p.id = e."personId"
      LEFT JOIN "Citation" c ON c."eventId" = e.id
      LEFT JOIN "Source" s ON s.id = c."sourceId"
      WHERE p."treeId" = ${treeId} AND e."unionId" IS NULL
      ORDER BY e."dateSort", e."createdAt", e.id, c.id`,
  ]);
  const index = new Map();
  for (const item of owners) {
    item[ready] = true;
    item.events = [];
    index.set(item.id, item.events);
  }
  // Adjacent citation rows describe a single event. Retain uncited events.
  for (const {owner, id, type, dateValue, place, citation} of events) {
    const list = index.get(owner);
    if (!list) continue;
    if (list.at(-1)?.id !== id) list.push({id, type, dateValue, place, citations:[], [ready]:true});
    if (citation) list.at(-1).citations.push({id:citation});
  }
  return owners;
}

function install(schema, db, {print, stripIgnoredCharacters}) {
  // Only nested fields of trees returned by the authenticated root resolvers.
  // Use the parent ID instead of request variables. No changes to sign-in,
  // assertView, accessibleTreeIds, mySelfPersonId, or any write operation.
  function wrap(type, name, resolve) {
    const field = schema.getType(type).getFields()[name];
    const original = field.resolve;
    if (typeof original !== 'function') throw Error('Unexpected Heritage schema at '+type+'.'+name);
    field.resolve = function(parent, args, context, info) {
      const result = resolve(parent, info, context);
      return result === undefined ? original.call(this, parent, args, context, info) : result;
    };
  }
  const shapes = new WeakMap();
  function shape(info) {
    const op = info.operation;
    if (op.operation !== 'query' || !['Trees','TreeCanvas','TreeResearch'].includes(op.name?.value)) return null;
    if (!shapes.has(op)) {
      const text = stripIgnoredCharacters(print(op));
      shapes.set(op, [LIST, CANVAS, RESEARCH].includes(text) ? text : null);
    }
    return shapes.get(op);
  }
  const batches = new WeakMap();
  wrap('Tree', 'persons', (tree, info, context) => {
    const selected = shape(info);
    if (selected === CANVAS) return persons(db, tree.id);
    if (selected === RESEARCH) return research(db, tree.id, context, false);
    if (selected !== LIST || !context) return;
    // Collect only siblings from this request's authorized result. Never
    // share list results via the operation document or a user-supplied key.
    let batch = batches.get(context);
    if (!batch) {
      const ids = [];
      const result = Promise.resolve().then(() => {
        batches.delete(context);
        return listByTree(db, ids);
      });
      batch = {ids, result};
      batches.set(context, batch);
    }
    batch.ids.push(tree.id);
    return batch.result.then(index => index.get(tree.id) ?? []);
  });
  wrap('Tree', 'unions', (tree, info, context) => {
    if (shape(info) === CANVAS) return unions(db, tree.id);
    if (shape(info) === RESEARCH) return research(db, tree.id, context, true);
  });
  for (const [type, fields] of [
    ['Person', ['birthDate','deceased','events']],
    ['Union', ['date','dissolved','partners','children','events']],
    ['Event', ['citations']],
    ['UnionChild', ['person']],
  ]) for (const field of fields) wrap(type, field, parent => parent[ready] ? parent[field] : undefined);
}

// Prefer HERITAGE_*; legacy HEIRLOOM_* names apply only when the new variable
// is absent, so an invalid new value cannot fall through.
function standaloneOrigin(env = process.env) {
  const origin = new URL(env.FRONTEND_URL);
  if ((env.HERITAGE_MODE ?? env.HEIRLOOM_MODE) !== 'standalone' ||
      origin.origin !== env.FRONTEND_URL ||
      !(origin.protocol === 'https:' || (origin.protocol === 'http:' && origin.hostname === 'localhost')) ||
      ((env.HERITAGE_SETUP_CODE ?? env.HEIRLOOM_SETUP_CODE) || '').length < 24)
    throw Error('Configure a private origin and setup code with ./heritage start');
  return origin;
}

// The standalone process has no trusted headers, gateway or account files.
async function bootstrap() {
  const {ValidationPipe} = require('@nestjs/common');
  const {NestFactory} = require('@nestjs/core');
  const {GraphQLSchemaHost} = require('@nestjs/graphql');
  const {AppModule} = require('./app.module');
  const {PrismaService} = require('./prisma/prisma.service');
  const origin = standaloneOrigin();
  const app = await NestFactory.create(AppModule, {logger:['error','warn']});
  const db = app.get(PrismaService);
  app.use((req, res, next) => {
    res.setHeader('Cache-Control', 'private, no-store');
    // Host checking also protects localhost from DNS rebinding. Refuse writes
    // without a matching Origin, including plain text and multipart uploads.
    if (req.headers.host !== origin.host ||
        (req.headers.origin && req.headers.origin !== origin.origin) ||
        (!['GET', 'HEAD'].includes(req.method) && req.headers.origin !== origin.origin) ||
        req.headers['sec-fetch-site'] === 'cross-site') return res.status(403).end();
    next();
  });
  app.use(require('cookie-parser')());
  app.useBodyParser('text', {type:'text/plain', limit:'25mb'});
  app.useGlobalPipes(new ValidationPipe({whitelist:true, transform:true}));
  await app.init();
  install(app.get(GraphQLSchemaHost).schema, db, require('graphql'));
  await app.listen(process.env.BACKEND_PORT ?? 3000);
}
module.exports = { canvas, CANVAS, LIST, RESEARCH, persons, unions, listByTree, install, standaloneOrigin, bootstrap };
if (require.main === module) void bootstrap();
