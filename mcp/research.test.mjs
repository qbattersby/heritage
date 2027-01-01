// Heritage Family. AGPL-3.0-only. All records in this suite are fictional.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { copyFileSync, existsSync, mkdtempSync, readFileSync, rmSync, symlinkSync, truncateSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { pathToFileURL } from 'node:url';
import { Client } from '@modelcontextprotocol/client';
import { StdioClientTransport } from '@modelcontextprotocol/client/stdio';
import { load, validate, validateWorking } from './schema.mjs';
import { research } from './research.mjs';
import { projectedDemo } from './refresh-demo.mjs';
import { practiceSeeds } from './storage.mjs';

const server = join(import.meta.dirname, 'server.mjs');
const example = () => JSON.parse(readFileSync(new URL('./meadow-family.json', import.meta.url)));
const checkout = existsSync(new URL('../tests/preview/meadow.cjs', import.meta.url)) ||
  existsSync(new URL('../application/apps/heritage-app/package.json', import.meta.url));
if (checkout) {
  test('Fictional records match the working browser tree and include only approved fields', async () => {
    const projected = await projectedDemo();
    assert.equal(projected.persons.length, 28);
    assert.deepEqual(example(), JSON.parse(JSON.stringify(projected)));
  });

  test('The standalone resolver and public gazetteer match the browser byte for byte', () => {
    for (const file of ['geography.ts', 'gazetteer.bin', 'README.md']) {
      const original = new URL('../application/apps/heritage-app/src/components/tree2d/places/' + file, import.meta.url);
      assert(readFileSync(new URL('./places/' + file, import.meta.url)).equals(readFileSync(original)), file);
    }
  });
}

function scratch(t) {
  const folder = mkdtempSync(join(import.meta.dirname, 'test.private.'));
  t.after(() => rmSync(folder, { force: true, recursive: true }));
  return join(folder, 'fictional.json');
}

async function connect(t, args = ['--demo'], mode = 'legacy') {
  const client = new Client({ name: 'heritage-test', version: '1' }, { versionNegotiation: { mode } });
  const transport = new StdioClientTransport({ command: process.execPath, args: [server, ...args], stderr: 'pipe' });
  let log = '';
  transport.stderr.on('data', chunk => { log += chunk; });
  t.after(async () => {
    await client.close();
    assert.equal(log, '', 'Server must keep stderr free of request data.');
  });
  await client.connect(transport);
  const call = (name, args = {}) => client.callTool({ name, arguments: args });
  async function ask(name, args) {
    const reply = await call(name, args);
    assert(!reply.isError, reply.content[0].text);
    assert.deepEqual(JSON.parse(reply.content[0].text), reply.structuredContent);
    return reply.structuredContent;
  }
  return { client, call, ask };
}

const toolNames = ['find_events', 'get_event', 'get_family', 'get_person', 'list_places', 'research_gaps', 'search_people',
  'trace_connection', 'tree_summary'];

for (const mode of ['legacy', { pin: '2026-07-28' }]) {
  test('Read-only discovery and evidence over stdio, ' + (mode.pin ?? mode), async t => {
    const { client, ask } = await connect(t, ['--demo'], mode);
    assert.deepEqual(Object.keys(client.getServerCapabilities()), ['tools']);
    const { tools } = await client.listTools();
    assert.deepEqual(tools.map(tool => tool.name).sort(), toolNames);
    for (const tool of tools) {
      assert.deepEqual(tool.annotations, {
        readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false,
      });
      assert.equal(tool.inputSchema.additionalProperties, false);
    }
    const summary = await ask('tree_summary');
    assert.equal(summary.tree.mode, 'fictional-demo');
    assert.equal(summary.tree.name, 'Meadow Family');
    assert.equal(summary.people, 28);
    assert.equal(summary.familyGroups, 11);
    assert.equal(summary.sources, 5);
    assert.equal(summary.events, 56);
    assert.equal(summary.uncitedEvents, 49);
    const catalogue = await ask('list_places', { query: 'Montreal' });
    assert.equal(catalogue.totals.events, summary.events);
    assert.equal(catalogue.totals.eventsWithoutPlace, 0);
    assert.equal(catalogue.items.length, 1);
    assert.equal(catalogue.items[0].place, 'Montréal, Québec, Canada');
    assert.equal(catalogue.items[0].eventCount, 8);
    const inTown = await ask('find_events', { placeId: catalogue.items[0].placeId, sourceId: 's' });
    assert.deepEqual(inTown.items.map(row => row.id), ['birth-h', 'marriage-ancestors']);

    const first = await ask('search_people', { query: 'Reed august', limit: 1 });
    assert.equal(first.items[0].partnerExample.name, 'Diana Willow');
    assert.equal(first.nextOffset, 1);
    const second = await ask('search_people', { query: 'Reed august', offset: first.nextOffset, limit: 1 });
    assert.equal(second.nextOffset, null);
    const elder = second.items[0];
    assert.equal(elder.partnerExample.name, 'Émilie Porter');
    assert.equal(elder.birth, '14 MAR 1930');
    assert.equal((await ask('search_people', { query: 'emilie' })).items[0].id, 'i');
    assert.equal((await ask('search_people', { query: 'Gus 1930' })).items[0].id, elder.id);
    assert.deepEqual((await ask('search_people', { query: 'NoSuchFamily' })).items, []);
    assert.equal((await ask('get_person', { personId: elder.id })).uncitedPersonalEvents, 1);
    const family = await ask('get_family', { personId: 'a', limit: 10 });
    assert.deepEqual(family.items.map(row => row.person.id), ['f', 'g', 'c', 'd', 'e', 'b', 'j']);
    assert.equal(family.items.find(row => row.person.id === 'e').pedigree, 'BIRTH');
    const path = await ask('trace_connection', { fromId: 'a', toId: elder.id });
    assert.deepEqual(path.items.map(step => step.person.id), ['a', 'f', 'h']);
    assert.deepEqual(path.items.slice(1).map(step => step.via), ['parent', 'parent']);
    assert.equal(path.steps, 2);
    assert.equal((await ask('trace_connection', { fromId: 'a', toId: 'n' })).connected, false);
    assert.equal((await ask('trace_connection', { fromId: 'a', toId: 'a' })).steps, 0);

    const births = await ask('find_events', { personId: elder.id, place: 'Montreal', type: 'BIRTH', year: '1930' });
    assert.equal(births.items.length, 1);
    const proof = await ask('get_event', { eventId: births.items[0].id });
    assert.equal(proof.event.dateValue, '14 MAR 1930');
    assert.deepEqual(proof.items, [{ source: { id: 's', title: 'Meadow register' }, page: 'Page 12, line 9', quality: 3 }]);
    const citation = await ask('get_event', { eventId: 'marriage-ancestors', limit: 1, offset: 1 });
    assert.deepEqual(citation.items, [{ source: { id: 'album', title: 'Reed family album' }, page: 'Leaf 1', quality: 2 }]);
    assert.equal((await ask('get_event', { eventId: 'birth-u' })).event.dateValue, 'ABT 1899');
    assert.equal((await ask('find_events', { sourceId: 'letters' })).items[0].id, 'lake-h');
    const listed = await ask('find_events', { sourceTitle: 'MEADOW reg', place: 'Montréal' });
    assert.deepEqual(listed.items.map(row => row.id), ['birth-h', 'marriage-ancestors']);
    const mixed = await ask('find_events', { sourceId: 'album', sourceTitle: 'Meadow register' });
    assert.equal(mixed.items.length, 0, 'Both source filters must match the same citation.');
    const marriage = await ask('find_events', { unionId: 'ancestors', personId: 'i' });
    assert.equal(marriage.items[0].id, 'marriage-ancestors');
    assert.equal(marriage.items[0].person, undefined);
    assert.equal((await ask('find_events', { unionId: 'ancestors', personId: 'f' })).items.length, 0);
    const uncited = [];
    let offset = 0;
    do {
      const gaps = await ask('research_gaps', { personId: 'a', generations: 2, offset });
      uncited.push(...gaps.items.map(row => row.event.id));
      offset = gaps.nextOffset;
    } while (offset !== null);
    assert.equal(uncited.length, 13);
    assert.deepEqual(uncited.filter(id => id.startsWith('birth-')), ['birth-f', 'birth-g', 'birth-k', 'birth-l']);
    assert.equal((await ask('research_gaps', { personId: 'n', kind: 'missing_birth_year' })).items.length, 0);
    assert.equal((await ask('research_gaps', { personId: 'n', kind: 'no_events' })).items.length, 0);
  });
}

test('Reject mutations, out-of-scope IDs, arbitrary locations and invalid ranges on the wire', async t => {
  const { call, ask } = await connect(t);
  await assert.rejects(call('update_person', { personId: 'a' }), /not found/i);
  for (const [tool, args] of [
    ['tree_summary', { treeId: 'elsewhere' }], ['find_events', {}], ['find_events', { year: '190' }],
    ['get_person', { personId: 'a', file: 'PRIVATE_PAYLOAD' }], ['get_event', { eventId: 'missing' }],
    ['get_family', { personId: 'PRIVATE_PAYLOAD' }], ['search_people', { query: '  ' }],
    ['search_people', { query: 'Émilie', limit: 11 }], ['find_events', { sourceId: 's', offset: -1 }],
    ['get_person', { personId: 'a', graphql: 'PRIVATE_PAYLOAD' }], ['tree_summary', { url: 'PRIVATE_PAYLOAD' }],
    ['research_gaps', { personId: 'h', generations: 9 }], ['get_person', { personId: '../outside' }],
    ['trace_connection', { fromId: 'a', toId: 'elsewhere' }], ['search_people', { query: 'a'.repeat(101) }],
    ['find_events', { place: '\u0300' }], ['find_events', { personId: 'a', place: '\u0300' }],
    ['search_people', { query: '\u0300' }],
    ['list_places', { query: '\u0300' }], ['list_places', { query: ', , ' }],
    ['list_places', { kind: 'guess' }], ['list_places', { placeId: 'PRIVATE_PAYLOAD' }],
    ['list_places', { offset: -1 }], ['list_places', { limit: 11 }],
    ['list_places', { treeId: 'PRIVATE_PAYLOAD' }], ['find_events', { placeId: 'PRIVATE_PAYLOAD' }],
  ]) {
    const response = await call(tool, args);
    assert.equal(response.isError, true, tool);
    assert.doesNotMatch(JSON.stringify(response), /PRIVATE_PAYLOAD|Meadow Family/);
  }
  assert.equal((await ask('get_person', { personId: 'a' })).person.name, 'Arlo Reed');
});

test('The index folds punctuation in searches and groups named areas without claiming a town', async t => {
  const file = scratch(t);
  const places = ['St. John’s, Newfoundland and Labrador, Canada', 'Northumberland East, Ontario',
    'Northumberland East, Ontario, Canada', 'Indian Island, Newfoundland and Labrador, Canada'];
  const events = places.map((place, i) => ({ id: 'loc' + i, personId: 'h', type: 'RESIDENCE', place, citations: [] }));
  writeFileSync(file, JSON.stringify({ ...example(), events }));
  const { ask } = await connect(t, ['--snapshot', file]);
  const search = await ask('list_places', { query: 'st johns' });
  assert.deepEqual(search.items.map(r => r.place), [places[0]]);
  const areas = await ask('list_places', { kind: 'area' });
  assert.equal(areas.items.length, 2);
  assert(areas.items.every(r => r.basis === 'named-area' && r.groupEventCount === 2));
  const area = await ask('find_events', { placeId: areas.items[0].placeId });
  assert.deepEqual(area.items.map(r => r.place), places.slice(1, 3));
  const unclear = await ask('list_places', { kind: 'unresolved' });
  assert.deepEqual(unclear.items.map(r => r.place), places.slice(3));
});

test('Place variants share an ID while the original text, citations and mixed event filters stay exact', async t => {
  const file = scratch(t);
  const town = 'Cobourg, Ontario, Canada';
  const county = 'Cobourg, Northumberland County, Ontario, Canada';
  const district = 'Cobourg, Northumberland, Ontario, Canada';
  const recorded = [town, county, district, town, 'London, Ontario, Canada', 'London, England',
    'Ontario, Canada', '12 Example Street, Kingston, Ontario, Canada', 'Old mill?', undefined,
    'Kingston, Ontario, Canada'];
  const events = recorded.map((place, i) => ({
    id: 'event' + i, place, dateValue: String(1900 + i),
    ...(i === 1 ? { unionId: 'ancestors', type: 'MARRIAGE' } : { personId: 'h', type: 'RESIDENCE' }),
    citations: i === 1 ? [{ sourceId: 's', page: 'Original page 4' }] : [],
  }));
  const bytes = JSON.stringify({ ...example(), events });
  writeFileSync(file, bytes);
  const { ask } = await connect(t, ['--snapshot', file]);
  const first = await ask('list_places');
  assert.deepEqual(first.totals, { events: 11, eventsWithoutPlace: 1, recordedLabels: 9, placeGroups: 6 });
  assert.equal(first.nextOffset, 5);
  const second = await ask('list_places', { offset: first.nextOffset });
  assert.equal(second.nextOffset, null);
  const all = [...first.items, ...second.items];
  assert.equal(new Set(all.map(row => row.place)).size, 9);
  assert.equal(all.reduce((sum, row) => sum + row.eventCount, 0), 10);
  assert.equal(new Set(all.filter(row => row.place.startsWith('London')).map(row => row.placeId)).size, 2);
  for (const [kind, place] of [['area', recorded[6]], ['address', recorded[7]], ['unresolved', recorded[8]]]) {
    const selected = await ask('list_places', { kind });
    assert(selected.items.some(row => row.place === place && row.basis));
    assert(selected.items.every(row => row.kind === kind));
    assert.deepEqual(selected.totals, first.totals);
  }
  const address = (await ask('list_places', { query: 'Example Street' })).items;
  assert.equal(address.length, 1);
  assert.equal(address[0].label, recorded[10]);
  assert.equal(address[0].groupEventCount, 2);
  const atTown = await ask('find_events', { placeId: address[0].placeId });
  assert.deepEqual(atTown.items.map(row => row.place), [recorded[7], recorded[10]]);
  const byCounty = await ask('list_places', { query: 'NORTHUMBERLAND' });
  assert.deepEqual(byCounty.items.map(row => row.place).sort(), [county, district].sort());
  const { placeId } = byCounty.items[0];
  const canonical = await ask('list_places', { query: 'cobourg ontario', kind: 'locality' });
  assert.equal(canonical.items.length, 3);
  for (const row of canonical.items) {
    assert.equal(row.placeId, placeId);
    assert.equal(row.label, town);
    assert.equal(row.groupEventCount, 4);
    assert.equal(row.groupLabelCount, 3);
    assert.equal(row.eventCount, row.place === town ? 2 : 1);
    assert(row.basis);
  }
  assert.deepEqual((await ask('list_places', { placeId })).items, canonical.items);
  assert.deepEqual((await ask('find_events', { placeId })).items.map(row => row.place), recorded.slice(0, 4));
  const marriage = await ask('find_events', { placeId, place: 'County', personId: 'i', sourceId: 's', year: '1901' });
  assert.deepEqual(marriage.items.map(row => row.id), ['event1']);
  const proof = await ask('get_event', { eventId: 'event1' });
  assert.equal(proof.event.place, county);
  assert.equal(proof.items[0].page, 'Original page 4');
  assert.equal((await ask('find_events', { placeId, place: 'London' })).items.length, 0);
  assert.equal(readFileSync(file, 'utf8'), bytes);
});

test('One locality with more than ten spellings never returns an unbounded list', async t => {
  const file = scratch(t);
  const variants = Array.from({ length: 17 }, (_, mask) =>
    [...'Toronto'].map((c, i) => mask & (1 << i) ? c.toUpperCase() : c.toLowerCase()).join('') + ', Ontario, Canada');
  const events = variants.map((place, i) => ({
    id: 'r' + i, place, personId: 'a', type: 'RESIDENCE', citations: [],
  }));
  writeFileSync(file, JSON.stringify({ ...example(), events }));
  const { ask } = await connect(t, ['--snapshot', file]);
  const first = await ask('list_places', { limit: 1 });
  assert.equal(first.items[0].groupLabelCount, 17);
  const placeId = first.items[0].placeId;
  for (const name of ['list_places', 'find_events']) {
    const a = await ask(name, { placeId, limit: 10 });
    assert.equal(a.items.length, 10);
    assert.equal(a.nextOffset, 10);
    const b = await ask(name, { placeId, limit: 10, offset: a.nextOffset });
    assert.equal(b.nextOffset, null);
    assert.deepEqual([...a.items, ...b.items].map(row => row.place).sort(), variants.slice().sort());
  }
});

test('A missing public index refuses place IDs without disabling original-text searches', async t => {
  const folder = dirname(scratch(t));
  for (const name of ['research.mjs', 'place-index.mjs']) {
    copyFileSync(join(import.meta.dirname, name), join(folder, name));
  }
  const copy = await import(pathToFileURL(join(folder, 'research.mjs')));
  const view = copy.research(validate(example()));
  for (const lookup of [() => view.list_places({}), () => view.find_events({ placeId: 'PRIVATE_PAYLOAD' })]) {
    assert.throws(lookup, error => {
      assert(error instanceof copy.QueryError);
      assert.match(error.message, /local place index is unavailable/);
      assert.doesNotMatch(error.message, /PRIVATE_PAYLOAD|test\.private|Montréal/);
      return true;
    });
  }
  assert.equal(view.find_events({ place: 'Montreal', limit: 10 }).items.length, 8);
});

test('Only the explicitly supplied snapshot is available and the server never rereads or edits it', async t => {
  const file = scratch(t);
  const data = {
    format: 'heritage-research/v1', tree: { id: 'second', name: 'Fictional copy', asOf: '2026-08-01' },
    persons: [{ id: 'a', firstName: 'Another' }], unions: [], events: [], sources: [],
  };
  const bytes = JSON.stringify(data);
  writeFileSync(file, bytes);
  const { call, ask } = await connect(t, ['--snapshot', file]);
  assert.equal((await ask('tree_summary')).tree.mode, 'offline-snapshot');
  const places = await ask('list_places');
  assert.deepEqual(places.totals, { events: 0, eventsWithoutPlace: 0, recordedLabels: 0, placeGroups: 0 });
  assert.deepEqual(places.items, []);
  assert.equal(places.nextOffset, null);
  assert.equal((await ask('search_people', { query: 'August' })).items.length, 0);
  assert.equal((await call('get_person', { personId: 'h' })).isError, true);
  assert.equal(readFileSync(file, 'utf8'), bytes);
  writeFileSync(file, '{}');
  const result = await ask('get_person', { personId: 'a' });
  assert.equal(result.person.name, 'Another');
  assert.equal(result.tree.id, 'second');
  assert.equal(readFileSync(file, 'utf8'), '{}');
});

test('Invalid inputs fail closed, without names or paths in startup diagnostics', t => {
  const file = scratch(t);
  writeFileSync(file, '{"secret":"PRIVATE_PAYLOAD"}');
  for (const args of [[], ['--demo', '--snapshot', file], ['--snapshot', file], ['--snapshot', 'relative.json']]) {
    const result = spawnSync(process.execPath, [server, ...args], { encoding: 'utf8', timeout: 5000 });
    assert.equal(result.status, 1);
    assert.equal(result.stdout, '');
    assert.match(result.stderr, /could not open/);
    assert.doesNotMatch(result.stderr, /PRIVATE_PAYLOAD|fictional\.json|\.private\.|secret|\/Users/);
  }
  symlinkSync(file, file + '.json');
  assert.throws(() => load(['--snapshot', file + '.json']), { code: 'ELOOP' });
  truncateSync(file, 32 * 1024 * 1024 + 1);
  assert.throws(() => load(['--snapshot', file]), /Invalid file/);
});

test('Both snapshot formats validate and keep their stored format', t => {
  const file = scratch(t);
  for (const format of ['heritage-research/v1', 'heirloom-research/v1']) {
    const data = { ...example(), format };
    writeFileSync(file, JSON.stringify(data));
    const loaded = load(['--snapshot', file]);
    assert.equal(loaded.format, format);
    assert.equal(validate(data).format, format);
    assert.equal(validateWorking(data).format, format);
  }
  const data = { ...example(), format: 'heritage-research/v2' };
  assert.throws(() => validate(data), /format/);
});

test('Legacy practice seeds stay reproducible beside the new format', () => {
  const { mode, ...fixture } = load(['--demo']);
  assert.equal(mode, 'fictional-demo');
  const current = validateWorking(fixture);
  assert.equal(current.format, 'heritage-research/v1');
  const newEarlier = { ...current, sources: current.sources.filter(source => source.id !== 'index') };
  const legacy = validateWorking({ ...current, format: 'heirloom-research/v1' });
  const beforeHints = { ...legacy, sources: legacy.sources.filter(source => source.id !== 'index') };
  const digest = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');
  assert.equal(digest(beforeHints), 'f686b2efa12a8afc83664fbf94313328ccaffd9ac45b838ceb899f1e70eb0d4e');
  const seeds = practiceSeeds().map(digest).sort();
  assert.deepEqual(seeds, [digest(current), digest(legacy), digest(beforeHints)].sort());
  assert(!seeds.includes(digest(newEarlier)), 'New-format pre-Hints tree is not an issued practice seed.');
});

test('Schema rejects extra metadata, inconsistent ownership and broken references', () => {
  for (const corrupt of [
    x => x.persons.push(x.persons[0]),
    x => { x.persons[0].notes = 'Not part of this projection'; },
    x => { x.tree.asOf = '2026-02-31'; },
    x => { x.unions[0].children[0].personId = 'a'; },
    x => { x.unions[0].partnerIds.push('missing'); },
    x => { x.events[0].citations[0].sourceId = 'missing'; },
    x => { x.events[0].personId = 'missing'; },
    x => { x.events[0].unionId = 'parents'; },
    x => { x.events[0].citations[0].quality = 4; },
    x => { x.sources[0].url = 'https://example.invalid/'; },
  ]) {
    const sample = example();
    corrupt(sample);
    assert.throws(() => validate(sample));
  }
});

test('Alternate families, shared ancestors, cycles, uncertain dates and shared events stay distinct', () => {
  const sample = example();
  sample.unions.push(
    { id: 'second', partnerIds: ['m'], children: [{ personId: 'a', pedigree: 'FOSTER' }] },
    { id: 'related', partnerIds: ['f'], children: [{ personId: 'b', pedigree: 'UNKNOWN' }] },
    { id: 'loop', partnerIds: ['a'], children: [{ personId: 'o', pedigree: 'UNKNOWN' }] },
  );
  sample.events.push({ id: 'conflict', personId: 'a', type: 'BIRTH', dateValue: 'BET 1981 AND 1983', citations: [] });
  sample.events.find(event => event.id === 'marriage-ancestors').citations = [];
  const tools = research(validate(sample));
  const family = tools.get_family({ personId: 'a', limit: 10 }).items;
  assert(family.some(link => link.person.id === 'm' && link.pedigree === 'FOSTER'));
  assert(family.some(link => link.via === 'sibling' && link.person.id === 'b' && link.sharedParentIds.join() === 'f'));
  const person = tools.get_person({ personId: 'a' }).person;
  assert.equal(person.birthDateConflict, true);
  assert.equal(person.birth, undefined);
  assert.equal(tools.find_events({ year: '1983', personId: 'a' }).items[0].dateValue, 'BET 1981 AND 1983');
  assert.equal(tools.trace_connection({ fromId: 'a', toId: 'n' }).connected, false);
  const found = [];
  let offset = 0;
  do {
    const gaps = tools.research_gaps({ personId: 'a', generations: 8, offset, limit: 10 });
    found.push(...gaps.items.map(row => row.event.id));
    offset = gaps.nextOffset;
  } while (offset !== null);
  assert.equal(found.filter(id => id === 'marriage-ancestors').length, 1);
  assert.equal(found.filter(id => id === 'conflict').length, 1);
});

test('A 13,419-person graph returns bounded pages and a continuous path over stdio', async t => {
  const file = scratch(t);
  const persons = Array.from({ length: 13419 }, (_, n) => ({ id: 'p' + n, lastName: 'Example' }));
  const unions = persons.slice(1).map(({ id }, n) => ({
    id: 'u' + n, partnerIds: ['p' + Math.floor(n / 2)], children: [{ personId: id, pedigree: 'UNKNOWN' }],
  }));
  const events = Array.from({ length: 29388 }, (_, n) => ({
    id: 'e' + n, type: 'BIRTH', personId: persons[n % persons.length].id, dateValue: 'ABT 1900', citations: [],
    place: n % 9 ? 'Example settlement ' + (n % 4096) + '?' : undefined,
  }));
  writeFileSync(file, JSON.stringify({ ...example(), persons, unions, events, sources: [] }));
  const { ask } = await connect(t, ['--snapshot', file]);
  const info = await ask('tree_summary');
  assert.equal(info.people, 13419);
  assert.equal(info.uncitedEvents, 29388);
  const index = await ask('list_places', { limit: 10 });
  assert.equal(index.totals.events, events.length);
  assert.equal(index.totals.eventsWithoutPlace, events.filter(row => !row.place).length);
  assert.equal(index.totals.recordedLabels, 4096);
  assert.equal(index.nextOffset, 10);
  const end = await ask('list_places', { offset: 4090, limit: 10 });
  assert.equal(end.items.length, 6);
  assert.equal(end.nextOffset, null);
  const exact = await ask('find_events', { placeId: end.items[0].placeId, limit: 10 });
  assert.equal(exact.items.length, end.items[0].eventCount);
  assert(exact.items.every(row => row.place === end.items[0].place));
  const search = await ask('search_people', { query: 'example', limit: 10 });
  assert.equal(search.items.length, 10);
  assert.equal(search.nextOffset, 10);
  const path = [];
  let offset = 0;
  do {
    const result = await ask('trace_connection', { fromId: 'p0', toId: 'p13418', offset });
    assert(result.items.length <= 5);
    path.push(...result.items);
    offset = result.nextOffset;
  } while (offset !== null);
  assert.equal(path[0].person.id, 'p0');
  assert.equal(path.at(-1).person.id, 'p13418');
  assert.equal(path.length, 14);
  for (let i = 1; i < path.length; i++) assert.equal(path[i].previous, path[i - 1].person.id);
});

test('Offline validation prints only counts or a safe structural diagnostic', t => {
  const file = scratch(t);
  const run = args => spawnSync(process.execPath, [join(import.meta.dirname, 'validate.mjs'), ...args],
    { encoding: 'utf8', timeout: 5000 });
  const data = example();
  data.tree.name = 'Hidden tree label';
  data.persons[0].lastName = 'Hidden surname';
  const bytes = JSON.stringify(data);
  writeFileSync(file, bytes);
  const counts = { valid: true, people: 28, familyGroups: 11, events: 56, sources: 5, citations: 8 };
  for (const args of [['--demo'], ['--snapshot', file]]) {
    const result = run(args);
    assert.equal(result.status, 0);
    assert.equal(result.stderr, '');
    assert.deepEqual(JSON.parse(result.stdout), counts);
  }
  assert.equal(readFileSync(file, 'utf8'), bytes);

  for (const [change, diagnostic] of [
    [x => { x.persons[0].PRIVATE_COLUMN = 'Hidden text'; }, 'persons[0] — Unexpected fields. Check the schema.'],
    [x => { x.events[0].citations[0].PRIVATE_COLUMN = 'Hidden text'; }, 'events[0].citations[0] — Unexpected fields. Check the schema.'],
    [x => { x.events[0].citations[0].sourceId = 'PRIVATE_VALUE'; }, 'events[0].citations[0].sourceId — Unknown source ID.'],
    [x => { x.events[0].type = 'PRIVATE_VALUE'; }, 'events[0].type — Invalid event type for this owner.'],
    [x => { x.persons[1].id = x.persons[0].id; }, 'persons[1].id — Duplicate ID.'],
    [x => { x.unions[1].children[0].personId = 'PRIVATE_VALUE'; }, 'unions[1].children[0].personId — Unknown person ID.'],
  ]) {
    const copy = structuredClone(data);
    change(copy);
    writeFileSync(file, JSON.stringify(copy));
    const result = run(['--snapshot', file]);
    assert.equal(result.status, 1);
    assert.equal(result.stdout, '');
    assert.equal(result.stderr.trim(), diagnostic);
  }
  writeFileSync(file, '{"PRIVATE_VALUE": Invalid');
  assert.equal(run(['--snapshot', file]).stderr.trim(), 'Malformed JSON.');
  const missing = run(['--snapshot', file + '.missing.json']);
  assert.equal(missing.status, 1);
  assert.equal(missing.stdout, '');
  assert.doesNotMatch(missing.stderr, /\.private\.|fictional\.json|missing\.json|\/Users/);
});

test('Personal and union event types are separate, with OTHER available to either', () => {
  const sample = example();
  const personal = sample.events.find(row => row.personId);
  const shared = sample.events.find(row => row.unionId);
  personal.type = 'OTHER';
  shared.type = 'OTHER';
  validate(sample);
  for (const type of ['MARRIAGE', 'MARRIAGE_BANNS', 'ENGAGEMENT', 'DIVORCE', 'ANNULMENT']) {
    personal.type = type;
    assert.throws(() => validate(sample), /Invalid event type for this owner/);
  }
  personal.type = 'BIRTH';
  for (const type of ['BIRTH', 'DEATH', 'OCCUPATION', 'IMMIGRATION']) {
    shared.type = type;
    assert.throws(() => validate(sample), /Invalid event type for this owner/);
  }
});

test('Child-only groups, zero ratings and missing personal facts are explicit over stdio', async t => {
  const data = example();
  data.unions.push({ id: 'siblings', partnerIds: [], children: [
    { personId: 'n', pedigree: 'UNKNOWN' }, { personId: 'y', pedigree: 'UNKNOWN' },
  ] });
  data.events = data.events.filter(row => row.personId !== 'n');
  data.events[0].citations[0].quality = 0;
  const file = scratch(t);
  writeFileSync(file, JSON.stringify(data));
  const { ask } = await connect(t, ['--snapshot', file]);
  const { items } = await ask('get_family', { personId: 'n' });
  assert.equal(items[0].via, 'sibling');
  assert.equal(items[0].person.id, 'y');
  assert.deepEqual(items[0].sharedParentIds, []);
  assert.equal((await ask('trace_connection', { fromId: 'n', toId: 'y' })).connected, false);
  assert.equal((await ask('get_event', { eventId: 'birth-a' })).items[0].quality, 0);
  for (const kind of ['missing_birth_year', 'no_events']) {
    assert.equal((await ask('research_gaps', { personId: 'n', kind })).items[0].person.id, 'n');
  }
});
