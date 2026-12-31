// Heritage Family. AGPL-3.0-only.
// Zero-dependency converter from a Heritage DB JSON export or Postgres JSON dump
// into a privacy-filtered `heirloom-research/v1` MCP snapshot (mode 0600).
import { chmodSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';

export const CAPS = Object.freeze({
  treeName: 100,
  personName: 100,
  dateValue: 60,
  place: 180,
  citationPage: 512,
  sourceTitle: 512,
  eventCitations: 1024,
});

const DECEASED_TYPES = new Set(['DEATH', 'BURIAL', 'CREMATION']);

const PERSON_EVENT_TYPES = new Set([
  'BIRTH', 'BAPTISM', 'DEATH', 'BURIAL', 'CREMATION', 'OCCUPATION', 'RESIDENCE',
  'EDUCATION', 'EMIGRATION', 'IMMIGRATION', 'NATURALIZATION', 'OTHER',
]);

const UNION_EVENT_TYPES = new Set([
  'MARRIAGE', 'MARRIAGE_BANNS', 'ENGAGEMENT', 'DIVORCE', 'ANNULMENT', 'OTHER',
]);

const EVENT_TYPE_ALIASES = new Map([
  ['CHRISTENING', 'BAPTISM'],
  ['CENSUS', 'RESIDENCE'],
]);

const VALID_PEDIGREES = new Set(['BIRTH', 'ADOPTED', 'FOSTER', 'UNKNOWN']);
const CONTROL_CHARS = /[\u0000-\u001f\u007f-\u009f]+/g;

/**
 * Normalize a string for MCP schema compliance:
 * - replace control characters with spaces
 * - collapse runs of whitespace and trim
 * - return undefined for null/undefined/empty strings
 * - truncate and record a warning only if it exceeds `max`
 */
export function sanitizeText(value, max, warnings, label) {
  if (value === null || value === undefined) return undefined;
  const cleaned = String(value).replace(CONTROL_CHARS, ' ').replace(/\s+/g, ' ').trim();
  if (!cleaned) return undefined;
  if (cleaned.length <= max) return cleaned;
  warnings.push(`Truncated ${label} from ${cleaned.length} to ${max} chars.`);
  return cleaned.slice(0, max).trimEnd();
}

/**
 * Extract a 4-digit calendar year from an event's `dateSort` or `dateValue`.
 */
export function extractEventYear(event) {
  if (!event || typeof event !== 'object') return null;
  if (event.dateSort !== null && event.dateSort !== undefined) {
    const raw = String(event.dateSort).trim();
    const match = raw.match(/^-?(\d{4})/);
    if (match) {
      const year = Number.parseInt(match[1], 10);
      if (Number.isSafeInteger(year) && year > 0 && year <= 2999) return year;
    }
  }
  if (event.dateValue !== null && event.dateValue !== undefined) {
    const raw = String(event.dateValue);
    const match = raw.match(/\b(1\d{3}|20\d{2})\b/);
    if (match) {
      const year = Number.parseInt(match[1], 10);
      if (Number.isSafeInteger(year)) return year;
    }
  }
  return null;
}

/**
 * Determine whether a person should be treated as living.
 *
 * Rules (in priority order):
 * 1. Explicit boolean `person.isLiving` overrides heuristics.
 * 2. Any `DEATH`, `BURIAL`, or `CREMATION` event => deceased (false).
 * 3. Any `BIRTH` event with year >= cutoffYear (default currentYear - 100) => living (true).
 * 4. Any historical event (including `BIRTH`, `BAPTISM`, `CHRISTENING`, `MARRIAGE`,
 *    `RESIDENCE`, `CENSUS`, `OCCUPATION`, `IMMIGRATION`, `OTHER`, etc.) on the person or
 *    their unions with year < cutoffYear => historical/deceased (false).
 * 5. Otherwise (no death evidence and no pre-cutoff dated event) => conservative living (true).
 */
export function isLikelyLiving(person, personEvents, unionEvents, cutoffYear) {
  if (typeof person?.isLiving === 'boolean') return person.isLiving;
  const allEvents = [...(personEvents || []), ...(unionEvents || [])];

  if (allEvents.some(ev => DECEASED_TYPES.has(String(ev.type || '').toUpperCase()))) {
    return false;
  }

  for (const ev of personEvents || []) {
    if (String(ev.type || '').toUpperCase() === 'BIRTH') {
      const year = extractEventYear(ev);
      if (year !== null && year >= cutoffYear) return true;
    }
  }

  for (const ev of allEvents) {
    const year = extractEventYear(ev);
    if (year !== null && year < cutoffYear) return false;
  }

  return true;
}

function normalizeInput(raw, requestedTreeId) {
  if (!raw || typeof raw !== 'object') {
    throw new Error('Input JSON must be an object.');
  }

  // Format A: Postgres dump `{ tree_id, trees, tables: { Person, Union, UnionPartner, ChildInUnion, Event, Source, Citation } }`
  if (raw.tables && typeof raw.tables === 'object') {
    const tables = raw.tables;
    const trees = Array.isArray(raw.trees) ? raw.trees : [];
    const targetTreeId = requestedTreeId || raw.tree_id || trees[0]?.id;
    const treeRow = trees.find(t => t.id === targetTreeId) || { id: targetTreeId || 'tree-1', name: 'Family Tree' };

    const persons = (tables.Person || []).filter(p => !targetTreeId || !p.treeId || p.treeId === targetTreeId);
    const personIdSet = new Set(persons.map(p => p.id));

    const unionRows = (tables.Union || []).filter(u => !targetTreeId || !u.treeId || u.treeId === targetTreeId);
    const partnersByUnion = new Map();
    for (const row of tables.UnionPartner || []) {
      if (!personIdSet.has(row.personId)) continue;
      if (!partnersByUnion.has(row.unionId)) partnersByUnion.set(row.unionId, []);
      partnersByUnion.get(row.unionId).push(row.personId);
    }
    const childrenByUnion = new Map();
    for (const row of tables.ChildInUnion || []) {
      if (!personIdSet.has(row.personId)) continue;
      if (!childrenByUnion.has(row.unionId)) childrenByUnion.set(row.unionId, []);
      childrenByUnion.get(row.unionId).push({
        personId: row.personId,
        pedigree: VALID_PEDIGREES.has(row.pedigree) ? row.pedigree : 'UNKNOWN',
      });
    }

    const unions = unionRows.map(u => ({
      id: u.id,
      partnerIds: partnersByUnion.get(u.id) || [],
      children: childrenByUnion.get(u.id) || [],
    }));

    const citationsByEvent = new Map();
    for (const c of tables.Citation || []) {
      if (!c.eventId) continue;
      if (!citationsByEvent.has(c.eventId)) citationsByEvent.set(c.eventId, []);
      citationsByEvent.get(c.eventId).push(c);
    }

    const events = (tables.Event || []).map(ev => ({
      id: ev.id,
      type: ev.type,
      personId: ev.personId || undefined,
      unionId: ev.unionId || undefined,
      dateValue: ev.dateValue,
      dateSort: ev.dateSort,
      place: ev.place,
      citations: citationsByEvent.get(ev.id) || [],
    }));

    const sources = (tables.Source || []).filter(s => !targetTreeId || !s.treeId || s.treeId === targetTreeId);

    return {
      tree: { id: treeRow.id, name: treeRow.name || 'Family Tree' },
      persons,
      unions,
      events,
      sources,
    };
  }

  // Format B: Direct Heritage tree JSON `{ tree?: { id, name }, id?, name?, persons, unions, events, sources, citations? }`
  const treeMeta = raw.tree && typeof raw.tree === 'object'
    ? raw.tree
    : { id: raw.id || 'tree-1', name: raw.name || 'Family Tree' };

  const citationsByEvent = new Map();
  if (Array.isArray(raw.citations)) {
    for (const c of raw.citations) {
      if (!c.eventId) continue;
      if (!citationsByEvent.has(c.eventId)) citationsByEvent.set(c.eventId, []);
      citationsByEvent.get(c.eventId).push(c);
    }
  }

  const events = (raw.events || []).map(ev => ({
    ...ev,
    citations: Array.isArray(ev.citations) ? ev.citations : (citationsByEvent.get(ev.id) || []),
  }));

  return {
    tree: { id: treeMeta.id, name: treeMeta.name || 'Family Tree' },
    persons: Array.isArray(raw.persons) ? raw.persons : [],
    unions: Array.isArray(raw.unions) ? raw.unions : [],
    events,
    sources: Array.isArray(raw.sources) ? raw.sources : [],
  };
}

function normalizeEventType(rawType, ownerKind, warnings, eventId) {
  const upper = String(rawType || 'OTHER').toUpperCase();
  const mapped = EVENT_TYPE_ALIASES.get(upper) || upper;
  const allowed = ownerKind === 'person' ? PERSON_EVENT_TYPES : UNION_EVENT_TYPES;
  if (allowed.has(mapped)) return mapped;
  warnings.push(`Mapped event ${eventId} type "${upper}" to "OTHER" for ${ownerKind} owner.`);
  return 'OTHER';
}

/**
 * Convert raw Heritage DB/tree JSON into a validated-shape `heirloom-research/v1` snapshot.
 */
export function exportSnapshot(raw, options = {}) {
  const livingPolicy = options.livingPolicy || 'omit';
  if (livingPolicy !== 'omit' && livingPolicy !== 'pseudonymize') {
    throw new Error(`Invalid livingPolicy "${livingPolicy}". Expected "omit" or "pseudonymize".`);
  }

  const currentYear = Number.isInteger(options.currentYear)
    ? options.currentYear
    : new Date().getUTCFullYear();
  const cutoffYears = Number.isInteger(options.cutoffYears) ? options.cutoffYears : 100;
  const cutoffYear = currentYear - cutoffYears;
  const asOf = options.asOf || new Date().toISOString().slice(0, 10);

  const warnings = [];
  const normalized = normalizeInput(raw, options.treeId);

  // Index events and union memberships for accurate living-person detection
  const partnerUnionsByPerson = new Map();
  const originalPartnersByUnion = new Map();
  for (const union of normalized.unions) {
    const partnerIds = Array.isArray(union.partnerIds)
      ? union.partnerIds
      : (Array.isArray(union.partners) ? union.partners.map(p => p.personId || p.id) : []);
    originalPartnersByUnion.set(union.id, partnerIds);
    for (const pid of partnerIds) {
      if (!partnerUnionsByPerson.has(pid)) partnerUnionsByPerson.set(pid, []);
      partnerUnionsByPerson.get(pid).push(union.id);
    }
  }

  const eventsByPerson = new Map();
  const eventsByUnion = new Map();
  for (const ev of normalized.events) {
    if (ev.personId) {
      if (!eventsByPerson.has(ev.personId)) eventsByPerson.set(ev.personId, []);
      eventsByPerson.get(ev.personId).push(ev);
    } else if (ev.unionId) {
      if (!eventsByUnion.has(ev.unionId)) eventsByUnion.set(ev.unionId, []);
      eventsByUnion.get(ev.unionId).push(ev);
    }
  }

  const livingPersonIds = new Set();
  for (const person of normalized.persons) {
    const pEvents = eventsByPerson.get(person.id) || [];
    const uEvents = (partnerUnionsByPerson.get(person.id) || []).flatMap(uid => eventsByUnion.get(uid) || []);
    if (isLikelyLiving(person, pEvents, uEvents, cutoffYear)) {
      livingPersonIds.add(person.id);
    }
  }

  // Build persons output
  const persons = [];
  const retainedPersonIds = new Set();
  let pseudoIndex = 0;

  for (const person of normalized.persons) {
    const isLiving = livingPersonIds.has(person.id);
    if (isLiving && livingPolicy === 'omit') continue;

    retainedPersonIds.add(person.id);

    if (isLiving && livingPolicy === 'pseudonymize') {
      pseudoIndex += 1;
      persons.push({
        id: person.id,
        firstName: 'Living',
        lastName: `Person ${pseudoIndex}`,
      });
      continue;
    }

    const out = { id: person.id };
    const firstName = sanitizeText(person.firstName, CAPS.personName, warnings, `person ${person.id} firstName`);
    const lastName = sanitizeText(person.lastName, CAPS.personName, warnings, `person ${person.id} lastName`);
    const birthName = sanitizeText(person.birthName, CAPS.personName, warnings, `person ${person.id} birthName`);
    const nickname = sanitizeText(person.nickname, CAPS.personName, warnings, `person ${person.id} nickname`);
    if (firstName !== undefined) out.firstName = firstName;
    if (lastName !== undefined) out.lastName = lastName;
    if (birthName !== undefined) out.birthName = birthName;
    if (nickname !== undefined) out.nickname = nickname;
    persons.push(out);
  }

  // Build unions output (filter out omitted people, deduplicate, drop empty unions)
  const unions = [];
  const retainedUnionIds = new Set();
  const unionsWithLivingPartner = new Set();

  for (const union of normalized.unions) {
    const rawPartners = originalPartnersByUnion.get(union.id) || [];
    if (rawPartners.some(pid => livingPersonIds.has(pid))) {
      unionsWithLivingPartner.add(union.id);
    }

    const seen = new Set();
    const partnerIds = [];
    for (const pid of rawPartners) {
      if (!retainedPersonIds.has(pid) || seen.has(pid)) continue;
      seen.add(pid);
      partnerIds.push(pid);
    }

    const rawChildren = Array.isArray(union.children) ? union.children : [];
    const children = [];
    for (const child of rawChildren) {
      const cid = child.personId || child.id;
      if (!retainedPersonIds.has(cid) || seen.has(cid)) continue;
      seen.add(cid);
      const pedigree = VALID_PEDIGREES.has(child.pedigree) ? child.pedigree : 'UNKNOWN';
      children.push({ personId: cid, pedigree });
    }

    if (partnerIds.length === 0 && children.length === 0) continue;
    retainedUnionIds.add(union.id);
    unions.push({ id: union.id, partnerIds, children });
  }

  // Index known sources by ID
  const sourceById = new Map();
  for (const src of normalized.sources) {
    if (src && src.id) sourceById.set(src.id, src);
  }

  // Build events output (strip all events of living persons and unions involving any living partner)
  const events = [];
  const referencedSourceIds = new Set();
  let redactedEventsCount = 0;

  for (const ev of normalized.events) {
    const hasPerson = Boolean(ev.personId);
    const hasUnion = Boolean(ev.unionId);
    if (hasPerson === hasUnion) {
      warnings.push(`Skipped event ${ev.id}: must reference exactly one personId or unionId.`);
      continue;
    }

    if (hasPerson) {
      if (livingPersonIds.has(ev.personId) || !retainedPersonIds.has(ev.personId)) {
        redactedEventsCount += 1;
        continue;
      }
    } else {
      if (unionsWithLivingPartner.has(ev.unionId) || !retainedUnionIds.has(ev.unionId)) {
        redactedEventsCount += 1;
        continue;
      }
    }

    const ownerKind = hasPerson ? 'person' : 'union';
    const type = normalizeEventType(ev.type, ownerKind, warnings, ev.id);

    const out = {
      id: ev.id,
      type,
      ...(hasPerson ? { personId: ev.personId } : { unionId: ev.unionId }),
    };

    const dateValue = sanitizeText(ev.dateValue, CAPS.dateValue, warnings, `event ${ev.id} dateValue`);
    const place = sanitizeText(ev.place, CAPS.place, warnings, `event ${ev.id} place`);
    if (dateValue !== undefined) out.dateValue = dateValue;
    if (place !== undefined) out.place = place;

    const citations = [];
    const rawCitations = Array.isArray(ev.citations) ? ev.citations : [];
    for (const cit of rawCitations) {
      if (!cit || !cit.sourceId || !sourceById.has(cit.sourceId)) continue;
      if (citations.length >= CAPS.eventCitations) {
        warnings.push(`Truncated event ${ev.id} citations to ${CAPS.eventCitations} (had ${rawCitations.length}).`);
        break;
      }
      const citOut = { sourceId: cit.sourceId };
      const page = sanitizeText(cit.page, CAPS.citationPage, warnings, `citation on event ${ev.id} page`);
      if (page !== undefined) citOut.page = page;
      if (Number.isInteger(cit.quality) && cit.quality >= 0 && cit.quality <= 3) {
        citOut.quality = cit.quality;
      }
      citations.push(citOut);
      referencedSourceIds.add(cit.sourceId);
    }
    out.citations = citations;
    events.push(out);
  }

  // Only emit sources actually referenced by retained events (avoids leaking titles for omitted living people)
  const sources = [];
  for (const src of normalized.sources) {
    if (!referencedSourceIds.has(src.id)) continue;
    const title = sanitizeText(src.title, CAPS.sourceTitle, warnings, `source ${src.id} title`) || 'Untitled source';
    sources.push({ id: src.id, title });
  }

  const treeName = sanitizeText(normalized.tree.name, CAPS.treeName, warnings, 'tree.name') || 'Family Tree';
  const snapshot = {
    format: 'heirloom-research/v1',
    tree: { id: normalized.tree.id, name: treeName, asOf },
    persons,
    unions,
    events,
    sources,
  };

  return {
    snapshot,
    stats: {
      totalPersonsInput: normalized.persons.length,
      livingDetected: livingPersonIds.size,
      livingPolicy,
      cutoffYear,
      personsOutput: persons.length,
      unionsOutput: unions.length,
      eventsOutput: events.length,
      redactedEvents: redactedEventsCount,
      sourcesOutput: sources.length,
      citationsOutput: events.reduce((acc, ev) => acc + ev.citations.length, 0),
      warningsCount: warnings.length,
    },
    warnings,
    livingPersonIds: [...livingPersonIds],
  };
}

/**
 * Write a snapshot JSON file atomically with strict 0o600 permissions.
 */
export function writeSnapshotFile(outputPath, snapshot) {
  const absOut = resolve(outputPath);
  mkdirSync(dirname(absOut), { recursive: true });
  const tmpPath = `${absOut}.tmp.${process.pid}.${Date.now()}`;
  const json = JSON.stringify(snapshot, null, 2) + '\n';
  writeFileSync(tmpPath, json, { encoding: 'utf8', mode: 0o600 });
  chmodSync(tmpPath, 0o600);
  renameSync(tmpPath, absOut);
  chmodSync(absOut, 0o600);
  return absOut;
}

function parseArgs(argv) {
  const opts = {
    input: null,
    output: null,
    livingPolicy: 'omit',
    currentYear: undefined,
    cutoffYears: 100,
    asOf: undefined,
    treeId: undefined,
  };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--input' || arg === '-i') opts.input = argv[++i];
    else if (arg === '--output' || arg === '-o') opts.output = argv[++i];
    else if (arg === '--living-policy') opts.livingPolicy = argv[++i];
    else if (arg === '--current-year') opts.currentYear = Number.parseInt(argv[++i], 10);
    else if (arg === '--cutoff-years') opts.cutoffYears = Number.parseInt(argv[++i], 10);
    else if (arg === '--as-of') opts.asOf = argv[++i];
    else if (arg === '--tree-id') opts.treeId = argv[++i];
    else if (arg === '--help' || arg === '-h') {
      console.log(
        'Usage: node mcp/export-snapshot.mjs --input <export.json> --output <snapshot.json> ' +
        '[--living-policy omit|pseudonymize] [--current-year YYYY] [--as-of YYYY-MM-DD] [--tree-id ID]',
      );
      process.exit(0);
    } else if (!arg.startsWith('-') && !opts.input) {
      opts.input = arg;
    } else {
      throw new Error(`Unknown argument: ${arg}`);
    }
  }
  if (!opts.input || !opts.output) {
    throw new Error('Both --input and --output are required.');
  }
  return opts;
}

if (import.meta.main) {
  try {
    const opts = parseArgs(process.argv.slice(2));
    const raw = JSON.parse(readFileSync(resolve(opts.input), 'utf8'));
    const { snapshot, stats, warnings } = exportSnapshot(raw, opts);
    const outPath = writeSnapshotFile(opts.output, snapshot);
    for (const w of warnings) console.error(`[warn] ${w}`);
    console.log(JSON.stringify({ output: outPath, mode: '0600', ...stats }));
  } catch (err) {
    console.error(err instanceof Error ? err.message : String(err));
    process.exitCode = 1;
  }
}
