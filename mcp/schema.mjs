// Heritage Family. AGPL-3.0-only.
import { constants, closeSync, fstatSync, openSync, readSync } from 'node:fs';
import { isAbsolute } from 'node:path';
import { z } from 'zod';

export const id = z.string().regex(/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,63}$/);
export const text = max => z.string().trim().min(1).max(max).regex(/^[^\u0000-\u001f\u007f-\u009f]+$/);
// Keep owner eligibility aligned with EventsService.checkTypeMatchesOwner.
const personTypes = [
  'BIRTH', 'BAPTISM', 'DEATH', 'BURIAL', 'CREMATION', 'OCCUPATION', 'RESIDENCE',
  'EDUCATION', 'EMIGRATION', 'IMMIGRATION', 'NATURALIZATION',
];
const unionTypes = ['MARRIAGE', 'MARRIAGE_BANNS', 'ENGAGEMENT', 'DIVORCE', 'ANNULMENT'];
export const eventType = z.enum([...personTypes, ...unionTypes, 'OTHER']);
const name = text(100).optional();
const event = {
  id, dateValue: text(60).optional(), place: text(180).optional(),
  citations: z.array(z.strictObject({
    sourceId: id, page: text(512).optional(), quality: z.int().min(0).max(3).optional(),
  })).max(1024),
};

// A working copy may contain new prose. Keep the original snapshot format
// narrow so existing exports never start sharing free text by accident.
export const noteSchema = z.strictObject({
  id, personId: id, kind: z.enum(['biography', 'research']),
  text: z.string().trim().min(1).max(4000).regex(/^[^\u0000-\u0009\u000b-\u001f\u007f-\u009f]+$/),
  eventIds: z.array(id).max(20),
});

const events = fields => z.array(z.union([
  z.strictObject({ ...fields, type: z.enum([...personTypes, 'OTHER']), personId: id }),
  z.strictObject({ ...fields, type: z.enum([...unionTypes, 'OTHER']), unionId: id }),
])).max(150000);

// Every object is closed. The adapter never accepts a full profile or an API response.
// Keep accepting the original format name so stored revisions and older files
// retain their exact tree shape and seed fingerprints.
export const snapshot = z.strictObject({
  format: z.enum(['heritage-research/v1', 'heirloom-research/v1']),
  tree: z.strictObject({ id, name: text(100), asOf: z.iso.date() }),
  persons: z.array(z.strictObject({ id, firstName: name, lastName: name, birthName: name, nickname: name }))
    .min(1).max(50000),
  unions: z.array(z.strictObject({
    id, partnerIds: z.array(id).max(8),
    children: z.array(z.strictObject({
      personId: id, pedigree: z.enum(['BIRTH', 'ADOPTED', 'FOSTER', 'UNKNOWN']),
    })).max(512),
  })).max(50000),
  events: events(event),
  sources: z.array(z.strictObject({ id, title: text(512) })).max(50000),
});

const working = snapshot.extend({
  events: events({ ...event, description: text(500).optional() }),
  notes: z.array(noteSchema).max(50000).default([]),
});

// Validation messages may leave the protected environment. Only report known
// field names, zero-based positions and our own fixed messages. Never format
// raw Zod issues, which can include record values and unrecognized field names.
const fields = new Set([
  'format', 'tree', 'id', 'name', 'asOf', 'persons', 'firstName', 'lastName', 'birthName', 'nickname',
  'unions', 'partnerIds', 'children', 'personId', 'pedigree', 'events', 'type', 'unionId',
  'dateValue', 'place', 'citations', 'sourceId', 'page', 'quality', 'sources', 'title',
  'description', 'notes', 'kind', 'text', 'eventIds',
]);

export class SnapshotError extends Error {
  constructor(path, reason) {
    let label = '';
    for (const key of path) {
      if (Number.isSafeInteger(key) && key >= 0) label += '[' + key + ']';
      else if (fields.has(key)) label += (label ? '.' : '') + key;
      else break;
    }
    super((label || 'snapshot') + ' — ' + reason);
  }
}

function schemaProblem(raw, issue) {
  let path = issue.path;
  if (issue.code === 'invalid_union' && path[0] === 'events') {
    const row = raw.events[path[1]];
    if (!row || Object.hasOwn(row, 'personId') === Object.hasOwn(row, 'unionId'))
      return new SnapshotError(path, 'Supply exactly one personId or unionId.');
    issue = issue.errors[Object.hasOwn(row, 'personId') ? 0 : 1][0];
    path = [...path, ...issue.path];
  }
  if (issue.code === 'unrecognized_keys') return new SnapshotError(path, 'Unexpected fields. Check the schema.');
  if (path.at(-1) === 'type') return new SnapshotError(path, 'Invalid event type for this owner.');
  return new SnapshotError(path, 'Missing or invalid value. Check the schema.');
}

export function validate(raw) {
  return validateRecords(raw, snapshot);
}

export function validateWorking(raw) {
  return validateRecords(raw, working);
}

function validateRecords(raw, schema) {
  const parsed = schema.safeParse(raw);
  if (!parsed.success) throw schemaProblem(raw, parsed.error.issues[0]);
  const tree = parsed.data;
  const ids = field => {
    const unique = new Set();
    for (const [index, row] of tree[field].entries()) {
      if (unique.has(row.id)) throw new SnapshotError([field, index, 'id'], 'Duplicate ID.');
      unique.add(row.id);
    }
    return unique;
  };
  const people = ids('persons');
  const groups = ids('unions');
  const sources = ids('sources');
  ids('events');
  for (const [i, group] of tree.unions.entries()) {
    const seen = new Set();
    const check = (key, path) => {
      if (!people.has(key)) throw new SnapshotError(path, 'Unknown person ID.');
      if (seen.has(key)) throw new SnapshotError(path, 'Repeated family member.');
      seen.add(key);
    };
    group.partnerIds.forEach((key, j) => check(key, ['unions', i, 'partnerIds', j]));
    group.children.forEach((child, j) => check(child.personId, ['unions', i, 'children', j, 'personId']));
    if (!seen.size) throw new SnapshotError(['unions', i], 'Empty family group.');
  }
  for (const [i, row] of tree.events.entries()) {
    if (row.personId && !people.has(row.personId))
      throw new SnapshotError(['events', i, 'personId'], 'Unknown person ID.');
    if (row.unionId && !groups.has(row.unionId))
      throw new SnapshotError(['events', i, 'unionId'], 'Unknown family group ID.');
    for (const [j, citation] of row.citations.entries()) {
      if (!sources.has(citation.sourceId))
        throw new SnapshotError(['events', i, 'citations', j, 'sourceId'], 'Unknown source ID.');
    }
  }
  if (tree.notes?.length) {
    ids('notes');
    const byEvent = new Map(tree.events.map(row => [row.id, row]));
    const partners = new Map(tree.unions.map(row => [row.id, row.partnerIds]));
    for (const [i, note] of tree.notes.entries()) {
      const refs = ['notes', i, 'eventIds'];
      if (!people.has(note.personId)) throw new SnapshotError(['notes', i, 'personId'], 'Unknown person ID.');
      if (new Set(note.eventIds).size !== note.eventIds.length)
        throw new SnapshotError(refs, 'Repeated event.');
      if (note.kind === 'biography' && !note.eventIds.length)
        throw new SnapshotError(refs, 'Link a biography to at least one cited event.');
      for (const [j, key] of note.eventIds.entries()) {
        const row = byEvent.get(key);
        if (!row || (row.personId !== note.personId && !partners.get(row.unionId)?.includes(note.personId)))
          throw new SnapshotError([...refs, j], 'Choose a personal event or an event shared with a partner.');
        if (note.kind === 'biography' && !row.citations.length)
          throw new SnapshotError([...refs, j], 'A biography requires a citation for each linked event.');
      }
    }
  }
  return tree;
}

export function load(args) {
  const demo = args.length === 1 && args[0] === '--demo';
  if (!demo && !(args.length === 2 && args[0] === '--snapshot' && isAbsolute(args[1]) && args[1].endsWith('.json')))
    throw Error('Invalid arguments');
  const file = demo ? new URL('./meadow-family.json', import.meta.url) : args[1];
  const fd = openSync(file, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const stat = fstatSync(fd);
    if (!stat.isFile() || stat.size === 0 || stat.size > 32 * 1024 * 1024) throw Error('Invalid file');
    // Bound the actual read even if another process replaces or grows the input.
    const bytes = Buffer.alloc(stat.size + 1);
    let count = 0;
    while (count < bytes.length) {
      const read = readSync(fd, bytes, count, bytes.length - count, null);
      if (!read) break;
      count += read;
    }
    if (count !== stat.size) throw Error('Input changed');
    const json = new TextDecoder('utf-8', { fatal: true }).decode(bytes.subarray(0, count));
    return { ...validate(JSON.parse(json)), mode: demo ? 'fictional-demo' : 'offline-snapshot' };
  } finally {
    closeSync(fd);
  }
}

if (import.meta.main) console.log(JSON.stringify(z.toJSONSchema(snapshot, { io: 'input' }), null, 2));
