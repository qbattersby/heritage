// Heritage Family. AGPL-3.0-only. Fictional records only.
import assert from 'node:assert/strict';
import test from 'node:test';
import { applyChanges } from './changes.mjs';
import { reviewContext } from './context.mjs';
import { QueryError } from './research.mjs';
import { load, validateWorking } from './schema.mjs';

function family() {
  const { mode, ...demo } = load(['--demo']);
  const story = { id: 'life', kind: 'biography', personId: 'h', text: 'Unrelated prose stays private.',
    eventIds: ['birth-h', 'marriage-ancestors'] };
  return validateWorking({ ...demo, notes: [story, { ...story, id: 'draft', kind: 'research' }] });
}

function review(before, changes) {
  const { data, diff } = applyChanges(before, changes);
  return reviewContext(before, data, diff);
}

test('Use recorded names, conflicting birth dates and source details instead of claims from a proposal', () => {
  const before = family();
  before.events.push({ id: 'other-birth', personId: 'h', dateValue: 'ABT 1931', type: 'BIRTH', citations: [] });
  const { data, diff } = applyChanges(before, [
    { op: 'update_event', id: 'birth-h', place: 'Montréal' },
    { op: 'update_citation', eventId: 'birth-h', index: 0, sourceId: 'letters', page: 'Card 3', quality: 0 },
  ]);
  diff[0].before = { name: 'False identity' };
  const context = reviewContext(before, data, diff);
  assert.equal(context.length, 1, 'An event and its citation share an owner and context.');
  const [event] = context;
  assert.deepEqual(event.person, { id: 'h', name: 'August Reed', birthDates: ['14 MAR 1930', 'ABT 1931'],
    birthDateConflict: true, birthDateCount: 2 });
  assert.equal(event.type, 'BIRTH');
  assert.equal(event.dateValue, '14 MAR 1930');
  assert.equal(event.citations.count, 1);
  assert.equal(event.citations.items[0].title, 'Meadow register');
  assert.equal(event.citations.items[0].page, 'Page 12, line 9');
  assert.equal(event.proposedCitations.items[0].title, 'Letters from the lake');
  assert.equal(event.proposedCitations.items[0].page, 'Card 3');
  assert.equal(event.proposedCitations.items[0].quality, 0);
  assert.equal(event.dependentBiographies, 1);
  assert.doesNotMatch(JSON.stringify(context), /False identity|Unrelated prose/);
});

test('A new partner is shown alongside all affected family groups, children, shared marriage and evidence', () => {
  const [group] = review(family(), [{ op: 'add_partner', unionId: 'ancestors', personId: 'n' }]);
  assert.equal(group.collection, 'unions');
  assert.equal(group.partners.count, 2);
  assert.deepEqual(group.partners.items.map(row => row.name), ['August Reed', 'Émilie Porter']);
  assert.deepEqual(group.partners.items[0].birthDates, ['14 MAR 1930']);
  assert.equal(group.children.count, 2);
  assert.deepEqual(group.children.items.map(row => row.name), ['August Reed', 'Mina Reed']);
  assert.deepEqual(group.children.items[0].birthDates, ['1960']);
  assert.equal(group.sharedEvents.count, 1);
  const marriage = group.sharedEvents.items[0];
  assert.equal(marriage.type, 'MARRIAGE');
  assert.equal(marriage.dateValue, '1956');
  assert.equal(marriage.citations.count, 2);
  assert.equal(marriage.citations.items[1].title, 'Reed family album');
  assert.equal(group.dependentBiographies, 1);
  assert.deepEqual(group.memberChanges, [{ role: 'partner', before: null,
    after: { id: 'n', name: 'Emery Alone', birthDates: ['2001'] } }]);
});

test('Corrections at the end of long lists show both affected identities and the corrected source page', () => {
  const before = family();
  const children = before.unions.find(row => row.id === 'ancestors').children;
  const citations = before.events.find(row => row.id === 'birth-h').citations;
  for (let index = 1; index <= 100; index++) {
    const id = 'member' + index;
    before.persons.push({ id, firstName: 'Child ' + index });
    children.push({ personId: id, pedigree: 'FOSTER' });
    citations.push({ sourceId: 's', page: 'Card ' + index });
  }
  const [newPerson, group, event] = review(before, [
    { op: 'create_person', id: 'lucie', firstName: 'Lucie', lastName: 'Reed' },
    { op: 'correct_member', unionId: 'ancestors', role: 'child', fromId: 'member100', toId: 'lucie' },
    { op: 'update_citation', eventId: 'birth-h', index: 100, page: 'Page 302' },
  ]);
  assert.equal(newPerson.proposed, true);
  assert.equal(group.children.count, 102);
  assert.ok(group.children.items.length <= 4);
  assert.equal(group.memberChanges[0].before.name, 'Child 100');
  assert.equal(group.memberChanges[0].after.name, 'Lucie Reed');
  assert.equal(group.memberChanges[0].after.pedigree, 'FOSTER');
  assert.equal(event.citations.count, 101);
  assert.equal(event.citations.items[0].page, 'Card 100');
  assert.equal(event.proposedCitations.items[0].page, 'Page 302');
});

test('Count distinct dependent biographies and show evidence for a new note link and a shared event', () => {
  const [source, story, marriage, person] = review(family(), [
    { op: 'update_source', id: 's', title: 'The Meadow register' },
    { op: 'update_note', id: 'life', eventIds: ['lake-h'] },
    { op: 'update_event', id: 'marriage-ancestors', dateValue: 'ABT 1956' },
    { op: 'update_person', id: 'h', nickname: 'Augie' },
  ]);
  assert.equal(source.citations.count, 3);
  assert.equal(source.dependentBiographies, 1, 'One biography links to two cited events.');
  assert.equal(source.citations.items[0].person.name, 'August Reed');
  assert.equal(story.person.name, 'August Reed');
  assert.equal(story.events.count, 2);
  assert.equal(story.proposedEvents.items[0].citations.items[0].title, 'Letters from the lake');
  assert.equal(marriage.unionId, 'ancestors');
  assert.equal(marriage.partners.items[1].name, 'Émilie Porter');
  assert.equal(person.biographies, 1);
  assert.deepEqual(person.birthDates, ['14 MAR 1930']);
});

test('Undo resolves current and restored identities in the correct direction', () => {
  const original = family();
  const { data } = applyChanges(original, [
    { op: 'create_person', id: 'new', lastName: 'Porter' },
    { op: 'add_partner', unionId: 'ancestors', personId: 'new' },
  ]);
  const [person, group] = reviewContext(data, original, [
    { collection: 'persons', id: 'new', before: { id: 'new', lastName: 'Porter' }, after: null },
    { collection: 'unions', id: 'ancestors', fields: [{ field: 'partnerIds', index: 2, before: 'new', after: null }] },
  ]);
  assert.equal(person.removedByUndo, true);
  assert.equal(person.name, 'Porter');
  assert.equal(group.partners.count, 3);
  assert.equal(group.memberChanges[0].before.name, 'Porter');
  assert.equal(group.memberChanges[0].after, null);
});

test('Reduce the sample before dropping context and refuse a batch too large for an informed review', () => {
  const before = family();
  const changes = before.events.slice(0, 20).map((event, i) => {
    event.citations = Array.from({ length: 8 }, (_, j) => ({ sourceId: 's', page: 'Card ' + j + 'a'.repeat(105) }));
    return { op: 'update_event', id: event.id, place: 'Example ' + i };
  });
  const context = review(before, changes);
  assert.equal(context.length, 20);
  assert.ok(Buffer.byteLength(JSON.stringify(context)) <= 12 * 1024);
  assert.ok(context.every(record => record.citations.count === 8 && record.citations.items.length < 4));
  before.sources[0].title = '湖'.repeat(240);
  assert.throws(() => review(before, changes), error => error instanceof QueryError && /smaller batch/.test(error.message));
});

test('A competing death date includes the original event, its date and evidence for comparison', () => {
  const before = family();
  before.events.find(row => row.id === 'death-h').citations.push({ sourceId: 'letters', page: 'Card 6' });
  const [event] = review(before, [{ op: 'create_event', id: 'new-death', type: 'DEATH',
    personId: 'h', dateValue: 'ABT 2007', citations: [{ sourceId: 'album', page: 'Leaf 2' }] }]);
  assert.equal(event.person.name, 'August Reed');
  assert.equal(event.dateValue, 'ABT 2007');
  assert.equal(event.citations.items[0].title, 'Reed family album');
  assert.equal(event.conflictingEvents.count, 1);
  const [existing] = event.conflictingEvents.items;
  assert.equal(existing.id, 'death-h');
  assert.equal(existing.dateValue, '2006');
  assert.equal(existing.citations.items[0].title, 'Letters from the lake');
  assert.equal(existing.citations.items[0].page, 'Card 6');
});

test('A shared marriage remains visible among a long list of other family events', () => {
  const before = family();
  for (let n = 0; n < 12; n++) {
    before.events.unshift({ id: 'event-' + n, type: 'OTHER', unionId: 'ancestors', description: 'Family outing',
      dateValue: String(1960 + n), citations: [] });
  }
  const original = structuredClone(before);
  const [group] = review(before, [{ op: 'add_partner', unionId: 'ancestors', personId: 'n' }]);
  assert.equal(group.sharedEvents.count, 13);
  assert.equal(group.sharedEvents.items[0].type, 'MARRIAGE');
  assert.deepEqual(before, original);
});
