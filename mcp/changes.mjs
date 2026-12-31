// Heritage Family. AGPL-3.0-only.
import { isDeepStrictEqual } from 'node:util';
import { z } from 'zod';
import { QueryError } from './research.mjs';
import { eventType, id, noteSchema, snapshot, SnapshotError, text, validateWorking } from './schema.mjs';

const operation = (op, fields) => z.strictObject({ op: z.literal(op), ...fields });
const person = snapshot.shape.persons.element.shape;
const family = snapshot.shape.unions.element.shape;
const child = family.children.element.shape;
const source = snapshot.shape.sources.element.shape;
const citation = snapshot.shape.events.element.options[0].shape.citations.element;
const event = { id, type: eventType, dateValue: text(60).optional(), place: text(180).optional(),
  description: text(500).optional() };
const note = noteSchema.shape;

// Only explicit, typed edits. IDs are stable, so a batch can reference its own
// new records. Updating a record never replaces its unmentioned fields or lists.
export const changesSchema = z.array(z.discriminatedUnion('op', [
  operation('create_person', person).describe('Supply at least a first or last name. Check for namesakes first.'),
  operation('update_person', person),
  operation('create_union', { ...family, children: family.children.max(20) })
    .describe('Use an empty list for unknown partners or children. At least one known member is required.'),
  operation('add_partner', { unionId: id, personId: id })
    .describe('Links this person to all children and shared events in the group.'),
  operation('add_child', { unionId: id, ...child }),
  operation('set_pedigree', { unionId: id, ...child }),
  operation('correct_member', { unionId: id, role: z.enum(['partner', 'child']), fromId: id, toId: id })
    .describe('Replace a misidentified member in the specified role. The child pedigree stays the same.'),
  operation('create_event', { ...event, personId: id.optional(), unionId: id.optional(),
    citations: z.array(citation).max(20).optional() })
    .describe('Supply exactly one owner. Marriage, engagement and divorce belong to a union. Describe OTHER events.'),
  operation('update_event', { ...event, type: eventType.optional() }),
  operation('add_citation', { eventId: id, ...citation.shape }),
  operation('update_citation', { eventId: id, index: z.int().min(0).max(1023)
    .describe('Zero-based position in all citations for the event.'), ...citation.partial().shape }),
  operation('create_source', source),
  operation('update_source', source),
  operation('create_note', note)
    .describe('Link a biography to cited personal or shared events. Use research for hypotheses, with eventIds [] if unknown.'),
  operation('update_note', { id, kind: note.kind.optional(), text: note.text.optional(), eventIds: note.eventIds.optional() }),
])).min(1).max(20).describe('Apply in order. Create with new IDs outside ref-. Update only changed fields. No deletes.');

function reject(message) {
  throw new QueryError(message);
}

function requireRow(rows, key) {
  const row = rows.get(key);
  if (!row) reject('Unknown record ID. Look it up before editing.');
  return row;
}

function patch(row, fields) {
  const before = {};
  const after = {};
  for (const [key, value] of Object.entries(fields)) {
    if (value === undefined || isDeepStrictEqual(row[key], value)) continue;
    before[key] = row[key] ?? null;
    after[key] = value;
  }
  if (!Object.keys(after).length) reject('Provide at least one changed field.');
  return { row: { ...row, ...after }, before, after };
}

function changeMember(group, op, { personId, pedigree, role, fromId, toId }) {
  const partner = op === 'add_partner' || role === 'partner';
  const ids = partner ? group.partnerIds : group.children.map(child => child.personId);
  const replacing = op === 'correct_member' || op === 'set_pedigree';
  const index = replacing ? ids.indexOf(fromId ?? personId) : ids.length;
  if (index < 0) reject('That member was not found in this role in the family group.');
  const before = !replacing ? null : partner ? { personId: fromId } : group.children[index];
  const after = partner ? { personId: toId ?? personId }
    : { personId: toId ?? personId, pedigree: pedigree ?? before.pedigree };
  if (isDeepStrictEqual(before, after)) reject('The family link already matches.');
  const row = { ...group };
  if (partner) {
    row.partnerIds = [...group.partnerIds];
    row.partnerIds[index] = after.personId;
  } else {
    row.children = [...group.children];
    row.children[index] = after;
  }
  return { row, before, after, role: partner ? 'partner' : 'child' };
}

function checkFamily(group, { persons, unions }) {
  const parents = new Set(group.partnerIds);
  const children = new Set(group.children.map(child => child.personId));
  if (!parents.size && !children.size) reject('A family group needs a member.');
  if (parents.size !== group.partnerIds.length || children.size !== group.children.length ||
      group.partnerIds.some(personId => children.has(personId))) reject('Repeated family member.');
  for (const key of [...parents, ...children]) requireRow(persons, key);

  // Walk upward from all partners. Encountering a child closes a loop, even
  // through earlier edits in this batch. An unrelated imported loop terminates.
  const ancestors = new Map();
  for (const other of unions.values()) {
    if (other.id === group.id) continue;
    if (parents.size === other.partnerIds.length && children.size === other.children.length &&
        other.partnerIds.every(key => parents.has(key)) && other.children.every(c => children.has(c.personId)))
      reject('A group with exactly these family members already exists.');
    if (!parents.size || !children.size) continue;
    for (const { personId } of other.children) {
      if (!ancestors.has(personId)) ancestors.set(personId, []);
      ancestors.get(personId).push(other.partnerIds);
    }
  }
  for (const key of parents) {
    for (const ids of ancestors.get(key) ?? []) {
      for (const parent of ids) {
        if (children.has(parent)) reject('This family link would make someone their own ancestor.');
        parents.add(parent);
      }
    }
  }
}

function changeCitation(event, { index = event.citations.length, ...fields }, adding) {
  const citations = [...event.citations];
  const before = adding ? null : citations[index];
  if (before === undefined) reject('Choose an existing zero-based citation index.');
  const after = adding ? fields : patch(before, fields).row;
  citations[index] = after;
  return { row: { ...event, citations }, before, after, index };
}

function checkEvent(event, { persons, unions, events, sources }, checkOccurrence) {
  if (!!event.personId === !!event.unionId) reject('Choose either a person or a family group for the event.');
  requireRow(event.personId ? persons : unions, event.personId ?? event.unionId);
  if (checkOccurrence) {
    if (event.type === 'OTHER' && !event.description) reject('Describe an OTHER event.');
    const identity = ['personId', 'unionId', 'type', 'dateValue', 'place', 'description'];
    for (const other of events.values()) {
      if (event.id !== other.id && identity.every(field => event[field] === other[field]))
        reject('The same event already exists. Add evidence to that event instead.');
    }
  }
  const pages = new Set();
  for (const { sourceId, page } of event.citations) {
    requireRow(sources, sourceId);
    const key = JSON.stringify([sourceId, page]);
    if (pages.has(key)) reject('That source and page are already cited on this event.');
    pages.add(key);
  }
}

const tables = { person: 'persons', union: 'unions', event: 'events', source: 'sources', note: 'notes' };

function stage(records, { op, ...input }) {
  const [verb, noun] = op.split('_');
  const table = tables[noun];
  if (verb === 'create') {
    if (input.id.startsWith('ref-')) reject('Choose a new ID outside the reserved ref- prefix.');
    if (records[table].has(input.id)) reject('That record ID already exists. Choose a new ID or make a correction.');
    if (noun === 'person' && !input.firstName && !input.lastName) reject('Supply a first or last name.');
    if (noun === 'event') input.citations ??= [];
    return { table, row: input, before: null, after: input };
  }
  if (noun === 'citation') {
    const { eventId, ...fields } = input;
    return { table: 'events', ...changeCitation(requireRow(records.events, eventId), fields, verb === 'add') };
  }
  if (verb === 'update') {
    const { id, ...fields } = input;
    return { table, ...patch(requireRow(records[table], id), fields) };
  }
  const edit = changeMember(requireRow(records.unions, input.unionId), op, input);
  // A single partner correction also changes how every child and shared
  // event in this group is related. Surface that scope in the preview.
  if (edit.role === 'partner') {
    let sharedEvents = 0;
    for (const row of records.events.values()) if (row.unionId === input.unionId) sharedEvents++;
    edit.effect = { children: edit.row.children.length, otherPartners: edit.row.partnerIds.length - 1, sharedEvents };
  }
  return { table: 'unions', ...edit };
}

export function applyChanges(data, changes) {
  const parsed = changesSchema.safeParse(changes);
  if (!parsed.success) reject('Supply 1–20 valid changes using only the listed fields.');
  // Replace touched rows in local indexes. Neither a successful preview nor a
  // failure midway through a batch can mutate a previously published revision.
  const records = {};
  for (const key of Object.values(tables)) records[key] = new Map((data[key] ?? []).map(row => [row.id, row]));
  const diff = [];
  const originals = new Map();
  for (const change of parsed.data) {
    try {
      const { table, row, ...detail } = stage(records, change);
      if (table === 'unions') checkFamily(row, records);
      if (table === 'events') checkEvent(row, records, !change.op.endsWith('_citation'));
      const key = table + '/' + row.id;
      if (!originals.has(key)) originals.set(key, { table, id: row.id, value: records[table].get(row.id) });
      records[table].set(row.id, row);
      diff.push({ op: change.op, id: row.id, ...detail });
    } catch (error) {
      if (error instanceof QueryError) reject('Change ' + (diff.length + 1) + ' — ' + error.message);
      throw error;
    }
  }
  if ([...originals.values()].every(({ table, id, value }) => isDeepStrictEqual(value, records[table].get(id))))
    reject('These changes cancel each other out.');
  if (Buffer.byteLength(JSON.stringify(diff)) > 48 * 1024)
    reject('The full preview exceeds 48 KiB. Split it into smaller batches.');
  const next = { ...data };
  for (const [key, rows] of Object.entries(records)) next[key] = [...rows.values()];
  try {
    return { data: validateWorking(next), diff: structuredClone(diff) };
  } catch (error) {
    if (error instanceof SnapshotError) reject(error.message);
    throw error;
  }
}
