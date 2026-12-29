// Heritage Family. AGPL-3.0-only. These records are fictional.
import assert from 'node:assert/strict';
import test from 'node:test';
import { applyChanges, changesSchema } from './changes.mjs';
import { QueryError, research } from './research.mjs';
import { load, validateWorking } from './schema.mjs';

const { mode, ...demo } = load(['--demo']);
const original = validateWorking(demo);
const byId = (rows, key) => rows.find(row => row.id === key);
const person = { op: 'create_person', id: 'lucie', firstName: 'Lucie', lastName: 'Porter' };
const source = { op: 'create_source', id: 'cards', title: 'The postcard box' };
const family = { op: 'create_union', id: 'links', partnerIds: ['lucie'],
  children: [{ personId: 'n', pedigree: 'UNKNOWN' }] };
const event = { op: 'create_event', id: 'arrival', type: 'IMMIGRATION', dateValue: 'ABT 1961',
  personId: 'lucie', place: 'Halifax', citations: [{ sourceId: 'cards', page: 'Card 2', quality: 0 }] };
const note = { op: 'create_note', id: 'story', personId: 'lucie', kind: 'biography',
  text: 'Lucie arrived in Halifax around 1961.', eventIds: ['arrival'] };
const batch = [person, source, family, event, note];

function rejects(changes, pattern, data = original) {
  assert.throws(() => applyChanges(data, changes), error => {
    assert.ok(error instanceof QueryError, error);
    assert.doesNotMatch(error.message, /PRIVATE_PAYLOAD/);
    if (pattern) assert.match(error.message, pattern);
    return true;
  });
}

test('A single preview can add a person, relatives, evidence and a sourced story without touching its inputs', () => {
  const before = structuredClone([original, batch]);
  const { data, diff } = applyChanges(original, batch);
  assert.deepEqual([original, batch], before);
  assert.deepEqual(diff.map(row => row.op), batch.map(row => row.op));
  assert.ok(diff.every(row => row.before === null));
  const reader = research(data);
  assert.equal(reader.search_people({ query: 'Lucie Porter' }).items[0].id, 'lucie');
  const link = reader.get_family({ personId: 'n' }).items[0];
  assert.deepEqual([link.via, link.person.id, link.pedigree], ['parent', 'lucie', 'UNKNOWN']);
  const result = reader.get_event({ eventId: 'arrival' });
  assert.equal(result.event.dateValue, 'ABT 1961');
  assert.equal(result.items[0].source.title, 'The postcard box');
  assert.equal(result.items[0].quality, 0);
  assert.equal(data.notes[0].text, note.text);
  diff[3].after.citations[0].page = 'Independent copy';
  assert.equal(byId(data.events, 'arrival').citations[0].page, 'Card 2');
  assert.deepEqual([original, batch], before);
});

test('Corrections change only named fields and report original values, indexes and relationship roles', () => {
  const first = applyChanges(original, batch).data;
  const { data, diff } = applyChanges(first, [
    { op: 'update_person', id: 'lucie', nickname: ' Lou ' },
    { op: 'update_source', id: 'cards', title: 'The Halifax postcard box' },
    { op: 'update_event', id: 'arrival', dateValue: '1961', description: 'Departure and arrival' },
    { op: 'add_citation', eventId: 'arrival', sourceId: 'album', page: 'Leaf 2' },
    { op: 'update_citation', eventId: 'arrival', index: 0, quality: 2 },
    { op: 'update_note', id: 'story', text: 'Lucie arrived in Halifax in 1961.' },
    { op: 'set_pedigree', unionId: 'links', personId: 'n', pedigree: 'ADOPTED' },
    { op: 'add_partner', unionId: 'links', personId: 'z1' },
    { op: 'add_child', unionId: 'links', personId: 'z2', pedigree: 'FOSTER' },
    { op: 'correct_member', unionId: 'links', role: 'child', fromId: 'n', toId: 'm' },
    { op: 'correct_member', unionId: 'links', role: 'partner', fromId: 'z1', toId: 'n' },
  ]);
  assert.deepEqual(diff[0], { op: 'update_person', id: 'lucie', before: { nickname: null }, after: { nickname: 'Lou' } });
  assert.equal(byId(data.persons, 'lucie').lastName, 'Porter');
  assert.equal(byId(data.sources, 'cards').title, 'The Halifax postcard box');
  assert.equal(diff[2].before.dateValue, 'ABT 1961');
  assert.equal(diff[3].index, 1);
  assert.equal(diff[4].index, 0);
  assert.equal(diff[4].before.quality, 0);
  assert.deepEqual(byId(data.events, 'arrival').citations, [
    { sourceId: 'cards', page: 'Card 2', quality: 2 }, { sourceId: 'album', page: 'Leaf 2' },
  ]);
  assert.deepEqual(data.notes[0].eventIds, ['arrival']);
  assert.equal(diff[9].role, 'child');
  assert.equal(diff[9].before.personId, 'n');
  assert.equal(diff[10].role, 'partner');
  assert.deepEqual(diff[10].effect, { children: 2, otherPartners: 1, sharedEvents: 0 });
  assert.deepEqual(byId(data.unions, 'links'), { id: 'links', partnerIds: ['lucie', 'n'],
    children: [{ personId: 'm', pedigree: 'ADOPTED' }, { personId: 'z2', pedigree: 'FOSTER' }] });
  assert.deepEqual(byId(first.unions, 'links').children, family.children);
});

test('A partner correction shows its effect on the whole group and leaves both person records intact', () => {
  const { data, diff } = applyChanges(original, [
    { op: 'correct_member', role: 'partner', unionId: 'ancestors', fromId: 'i', toId: 'n' },
  ]);
  assert.deepEqual(diff[0].effect, { children: 2, otherPartners: 1, sharedEvents: 1 });
  assert.deepEqual(data.persons, original.persons);
  assert.deepEqual(data.events, original.events);
  const view = research(data);
  assert.equal(view.find_events({ personId: 'n', type: 'MARRIAGE' }).items[0].id, 'marriage-ancestors');
  assert.equal(view.find_events({ personId: 'i', type: 'MARRIAGE' }).items.length, 0);
});

test('Closed operations cannot delete, change ownership or silently reset a group, its pedigree or evidence', () => {
  for (const bad of [
    { op: 'delete_person', id: 'h' }, { ...person, path: 'PRIVATE_PAYLOAD' },
    { op: 'update_person', id: 'h', lastName: null }, { op: 'update_person', id: 'h', notes: 'PRIVATE_PAYLOAD' },
    { op: 'update_union', id: 'children', children: [] },
    { op: 'add_child', unionId: 'children', personId: 'n' },
    { op: 'update_note', id: 'story', personId: 'h' }, { op: 'update_event', id: 'birth-h', personId: 'a' },
    { op: 'update_event', id: 'birth-h', citations: [] }, { op: 'add_citation', eventId: 'birth-h', sourceId: 's', quality: 4 },
    { op: 'update_citation', eventId: 'birth-h', index: -1, page: 'B' },
    { op: 'create_source', id: '../file', title: 'PRIVATE_PAYLOAD' }, { ...person, firstName: 'x\nPRIVATE_PAYLOAD' },
  ]) {
    assert.equal(changesSchema.safeParse([bad]).success, false);
    rejects([bad]);
  }
  rejects([]);
  rejects(Array(21).fill(person));
  rejects([{ ...person, id: 'ref-person' }], /reserved/);
  rejects([{ op: 'create_person', id: 'name', nickname: 'Nickname' }], /name/);
  rejects([{ op: 'create_person', id: 'h', firstName: 'Another' }], /already exists/);
  rejects([{ op: 'update_person', id: 'PRIVATE_PAYLOAD', firstName: 'Another' }], /Unknown/);
});

test('No partial changes on a bad final link, duplicate member, duplicate family, unknown role or ancestor cycle', () => {
  const before = structuredClone(original);
  const cycle = { op: 'create_union', id: 'cycle', partnerIds: ['n'], children: [{ personId: 'lucie', pedigree: 'BIRTH' }] };
  rejects([...batch, cycle], /Change 6 .*own ancestor/);
  rejects([{ op: 'add_partner', unionId: 'reed', personId: 'c' }], /own ancestor/);
  rejects([{ op: 'add_child', unionId: 'children', personId: 'h', pedigree: 'ADOPTED' }], /own ancestor/);
  rejects([{ op: 'correct_member', unionId: 'parents', role: 'partner', fromId: 'f', toId: 'd' }], /own ancestor/);
  rejects([{ op: 'correct_member', unionId: 'parents', role: 'child', fromId: 'f', toId: 'n' }], /role/);
  rejects([{ op: 'add_partner', unionId: 'parents', personId: 'a' }], /Repeated/);
  rejects([{ ...family, partnerIds: ['PRIVATE_PAYLOAD'] }], /Unknown/);
  rejects([{ ...family, partnerIds: [], children: [] }], /member/);
  const children = byId(original.unions, 'children');
  rejects([{ op: 'create_union', id: 'another', children: [...children.children].reverse(), partnerIds: ['b', 'a'] }], /already/);
  assert.deepEqual(original, before);
});

test('Repeated events and source pages are distinguished from conflicting evidence and namesakes', () => {
  const birth = byId(original.events, 'birth-h');
  rejects([{ op: 'create_event', ...birth, id: 'another-birth', citations: [] }], /already exists/);
  rejects([{ op: 'add_citation', eventId: 'birth-h', sourceId: 's', page: 'Page 12, line 9', quality: 0 }], /already cited/);
  rejects([{ op: 'update_citation', eventId: 'birth-h', index: 1, page: 'Line 10' }], /index/);
  rejects([{ op: 'update_citation', eventId: 'birth-h', index: 0, sourceId: 'PRIVATE_PAYLOAD' }], /Unknown/);
  rejects([{ op: 'update_event', id: 'birth-h', type: 'MARRIAGE' }], /event type/);
  rejects([{ op: 'create_event', id: 'dual', type: 'OTHER', personId: 'h', unionId: 'reed' }], /either/);
  rejects([{ op: 'create_event', id: 'story', type: 'OTHER', personId: 'h' }], /Describe/);
  const { data } = applyChanges(original, [
    { op: 'create_person', id: 'namesake', firstName: 'August', lastName: 'Reed' },
    { op: 'create_event', ...birth, id: 'conflict', dateValue: '15 MAR 1930' },
    { op: 'add_citation', eventId: 'birth-h', sourceId: 's', page: 'Page 12, line 10' },
  ]);
  assert.equal(research(data).get_person({ personId: 'h' }).person.birthDateConflict, true);
  assert.equal(research(data).search_people({ query: 'August Reed' }).items.length, 3);
});

test('Biographies require cited events related to the person. Unproven research stays separate.', () => {
  const story = { ...note, personId: 'h', text: 'August married in Montréal.', eventIds: ['marriage-ancestors'] };
  for (const eventIds of [[], ['death-h'], ['birth-i'], ['birth-h', 'birth-h'], ['PRIVATE_PAYLOAD']])
    rejects([{ ...story, eventIds }]);
  const { data } = applyChanges(original, [story, { ...story, id: 'research', kind: 'research', eventIds: [],
    text: 'Which archive?\nLook for a register.' }]);
  assert.equal(data.notes.length, 2);
  rejects([{ op: 'correct_member', unionId: 'ancestors', role: 'partner', fromId: 'h', toId: 'n' }], /personal event/, data);
  rejects([{ op: 'update_note', id: 'research', kind: 'biography' }], /citation|cited/, data);
});

test('No-op batches and previews too large to show in full do not silently pass', () => {
  rejects([{ op: 'update_person', id: 'h', firstName: 'August' }], /changed field/);
  rejects([{ op: 'update_person', id: 'h', nickname: 'Augie' }, { op: 'update_person', id: 'h', nickname: 'Gus' }], /cancel/);
  rejects(Array.from({ length: 13 }, (_, index) => ({
    ...note, id: 'test' + index, personId: 'h', eventIds: ['birth-h'], text: 'a'.repeat(4000),
  })), /smaller batches/);
});

test('A long ancestry chain cannot loop back. A separate edit still works with a legacy cycle.', () => {
  const count = 13419;
  const persons = Array.from({ length: count }, (_, i) => ({ id: 'p' + i, lastName: 'Example' }));
  const edge = (id, parent, child) => ({
    id, partnerIds: [parent], children: [{ personId: child, pedigree: 'UNKNOWN' }],
  });
  const last = persons[count - 1].id;
  const unions = persons.slice(1).map(({ id }, i) => edge('u' + i, 'p' + i, id));
  const tree = validateWorking({ ...original, persons, unions, events: [], sources: [] });
  const loop = edge('loop', last, 'p0');
  rejects([{ op: 'create_union', ...loop }], /own ancestor/, tree);
  const imported = { ...tree, unions: [...tree.unions, loop] };
  const { data } = applyChanges(imported, [person, { op: 'create_union', ...edge('branch', last, 'lucie') }]);
  assert.equal(data.persons.length, count + 1);
  assert.equal(data.unions.at(-1).id, 'branch');
});
