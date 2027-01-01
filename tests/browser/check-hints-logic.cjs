// Node 22.23+. Optional argument points to a candidate hints.ts module.
const assert = require('node:assert/strict');
const { test } = require('node:test');
const { resolve } = require('node:path');
const { findHints } = require(resolve(process.argv[2] ||
  __dirname + '/../../application/apps/heritage-app/src/components/tree2d/hints.ts'));
const { makeTree } = require('../preview/meadow.cjs');

const august = 'August Reed · Death notice, 2006 · Kingston · Page 8';
const arlo = 'Arlo Reed · Bookbinding class, 2001 · Ottawa · Page 24';
const emilie = 'Émilie Porter · Staff roll, 1954 · Montréal · Page 7';
const source = (notes, title = 'Local register') => ({ id: 's1', title, notes });
function fixture() {
  const people = new Map(makeTree(false).persons.map(p => [p.id, p]));
  const data = { people, unions: new Map() };
  return { people, match: (...sources) => findHints(people, data, sources) };
}

test('verbatim evidence, shared names and event identity survive deduplication', () => {
  const { match, people } = fixture();
  const register = source([august, arlo, emilie, august].join('\r\n'), august);
  const before = structuredClone({ people, register });
  const result = match(register);
  assert.deepEqual(result.map(h => [h.personId, h.event.id, h.sourceId, h.excerpt, h.sharedName]), [
    ['h', 'death-h', 's1', august, true],
    ['a', 'college-a', 's1', arlo, false],
    ['i', 'school-i', 's1', emilie, false],
  ]);
  assert.equal(new Set(result.map(h => h.key)).size, 3);
  assert.deepEqual({ people, register }, before);
  assert.deepEqual(match(register), result);
  const other = match(source(arlo), { ...source(arlo), id: 's2' });
  assert.equal(other.length, 2);
  assert.notEqual(other[0].key, other[1].key);
});

test('accents, punctuation and exact GEDCOM dates are compatible', () => {
  const { match, people } = fixture();
  people.get('i').events.find(e => e.id === 'school-i').dateValue = '7 JUN 1954';
  const text = 'EMILIE PORTER, Montreal (1954)';
  assert.equal(match(source(null, text))[0].excerpt, text);
  people.get('i').lastName = 'Le-Duc';
  assert.equal(match(source('Émilie Le Duc · 1954 · Montréal'))[0].personId, 'i');
});

test('partial, uncertain, oversized and combined records are ignored', () => {
  const { match } = fixture();
  for (const text of [
    'Arlo Reed · 2001\nOttawa', 'Arlo Reed\r2001 Ottawa', 'Arlo Reed 2001',
    'Arlo Reed Ottawa', 'Arlo Reedson Ottawa 2001', 'MArlo Reed Ottawa 2001',
    'Arlo Reed Ottawaville 2001', 'Arlo Reed 12001 Ottawa', 'Arlo Reed 2001A Ottawa',
    'Arlo Reed · 2001–02 · Ottawa', 'Arlo Reed 2001–2003 Ottawa', 'Arlo Reed · Ottawa 2001?',
    'Arlo Reed · Ottawa, ca. 2001', 'Arlo Reed · Ottawa, vers 2001', 'Arlo Reed -2001 Ottawa',
    'Arlo Reed · Ottawa · page 2001', 'Arlo Reed and August Reed 2001 Ottawa',
    'Émilie Porter Ottawa 2001', 'August Reed Montréal 1930', 'Arlo Reed 2001 Ottawa' + ' long'.repeat(55),
    'August Reed · naissance, 2006 · Kingston', 'Arlo Reed · Death notice, 2001 · Ottawa',
  ]) assert.deepEqual(match(source(text)), [], text);
  assert.deepEqual(match(source('Ottawa', 'Arlo Reed 2001')), []);
  assert.deepEqual(match(source('Arlo Reed in Ottawa')), []);
  assert.deepEqual(match(), []);
});

test('multiple competing records, missing values and uncertain dates block hints', () => {
  const { match, people } = fixture();
  const event = people.get('h').events.find(e => e.id === 'death-h');
  for (const dateValue of ['ABT 2006', 'BEF 2006', 'BET 2006 AND 2007', '-2006', null]) {
    event.dateValue = dateValue;
    assert.deepEqual(match(source(august)), [], String(dateValue));
  }
  event.dateValue = '2006';
  event.place = null;
  assert.deepEqual(match(source(august)), []);
  event.place = 'Kingston, Ontario';
  people.get('f').events.push({ ...event, id: 'other-august' });
  assert.deepEqual(match(source(august)), []);
  people.get('f').events.at(-1).citations = [{ id: 'previous' }];
  assert.deepEqual(match(source(august)), []);
  people.get('f').events.pop();
  people.get('h').events.push({ ...event, id: 'another-event' });
  assert.deepEqual(match(source(august)), []);
  people.get('h').events.pop();
  event.citations = [{ id: 'known' }];
  assert.deepEqual(match(source(august)), []);
});
