// Heritage Family. AGPL-3.0-only.
import { isDeepStrictEqual } from 'node:util';
import { QueryError } from './research.mjs';

const collections = {
  person: 'persons', union: 'unions', partner: 'unions', child: 'unions', member: 'unions', pedigree: 'unions',
  event: 'events', citation: 'events', source: 'sources', note: 'notes',
};
const byId = rows => new Map(rows.map(row => [row.id, row]));

function index(tree) {
  const vitals = new Map();
  const shared = new Map();
  const biographies = tree.notes.filter(row => row.kind === 'biography');
  for (const event of tree.events) {
    if ((event.type === 'BIRTH' || event.type === 'DEATH') && event.dateValue) {
      const key = event.type + '/' + event.personId;
      if (!vitals.has(key)) vitals.set(key, []);
      vitals.get(key).push(event);
    }
    if (event.unionId) {
      if (!shared.has(event.unionId)) shared.set(event.unionId, []);
      shared.get(event.unionId).push(event);
    }
  }
  // Existing marriages must stay visible even if many OTHER events came first.
  for (const rows of shared.values()) {
    rows.sort((a, b) => Number(b.type === 'MARRIAGE') - Number(a.type === 'MARRIAGE'));
  }
  return {
    persons: byId(tree.persons), unions: byId(tree.unions), events: byId(tree.events),
    sources: byId(tree.sources), notes: byId(tree.notes), biographies, shared, vitals,
    person(id) {
      const row = this.persons.get(id);
      const dates = [...new Set((vitals.get('BIRTH/' + id) ?? []).map(event => event.dateValue))];
      return {
        id, name: [row.firstName, row.lastName].filter(Boolean).join(' ') || row.birthName || row.nickname || null,
        ...(dates.length && { birthDates: dates.slice(0, 3) }),
        ...(dates.length > 1 && { birthDateConflict: true, birthDateCount: dates.length }),
      };
    },
    dependents(events) {
      const ids = new Set(events.map(event => event.id));
      return biographies.filter(note => note.eventIds.some(key => ids.has(key))).length;
    },
  };
}

// Include the affected person even if their position is past the list sample.
// Corrections and undo use the same stable group positions.
function memberChanges(before, after, left, right) {
  const changes = [];
  for (const field of ['partnerIds', 'children']) {
    const child = field === 'children';
    const describe = (tree, member) => !member ? null : child
      ? { ...tree.person(member.personId), pedigree: member.pedigree } : tree.person(member);
    for (let i = 0; i < Math.max(left[field].length, right[field].length); i++) {
      const a = left[field][i], b = right[field][i];
      if (!isDeepStrictEqual(a, b)) changes.push({
        role: child ? 'child' : 'partner', before: describe(before, a), after: describe(after, b),
      });
    }
  }
  return changes;
}

function details(before, after, { collection, id }, limit) {
  const prior = before[collection].get(id);
  const next = after[collection].get(id);
  const tree = prior ? before : after;
  const row = prior ?? next;
  const result = { collection, id, ...(!prior && { proposed: true }), ...(!next && { removedByUndo: true }) };
  const list = (rows, describe) => ({ count: rows.length, items: rows.slice(0, limit).map(describe) });
  const partners = (view, group) => list(group.partnerIds, key => view.person(key));
  const owner = (view, event) => event.personId ? { person: view.person(event.personId) }
    : { unionId: event.unionId, partners: partners(view, view.unions.get(event.unionId)) };
  const fact = ({ id, type, dateValue }) => ({ id, type, dateValue });
  const citations = (view, event, other) => {
    // Show the edited citation first, even if it was the last page in a long list.
    const rows = event.citations.map((item, index) => ({ ...item, index }));
    if (other) {
      const changed = index => Number(!isDeepStrictEqual(event.citations[index], other.citations[index]));
      rows.sort((a, b) => changed(b.index) - changed(a.index));
    }
    return list(rows, item => ({ ...item, title: view.sources.get(item.sourceId).title }));
  };
  if (collection === 'persons') return { ...result, ...tree.person(id),
    biographies: tree.biographies.filter(note => note.personId === id).length };
  if (collection === 'unions') {
    const shared = tree.shared.get(id) ?? [];
    return { ...result, partners: partners(tree, row),
      children: list(row.children, child => ({ ...tree.person(child.personId), pedigree: child.pedigree })),
      sharedEvents: list(shared, event => ({ ...fact(event), citations: citations(tree, event) })),
      dependentBiographies: tree.dependents(shared),
      ...(prior && next && { memberChanges: memberChanges(before, after, prior, next) }) };
  }
  if (collection === 'events') {
    const changed = prior && next && !isDeepStrictEqual(prior.citations, next.citations);
    const subject = next ?? prior;
    const target = next ? after : before;
    const alternatives = target.vitals.get(subject.type + '/' + subject.personId) ?? [];
    const conflicts = alternatives.filter(event => subject.dateValue && event.id !== id && event.dateValue !== subject.dateValue);
    return { ...result, ...fact(row), ...owner(tree, row), citations: citations(tree, row, changed && next),
      ...(conflicts.length && { conflictingEvents: list(conflicts, event =>
        ({ ...fact(event), citations: citations(target, event) })) }),
      ...(changed && { proposedCitations: citations(after, next, prior) }), dependentBiographies: tree.dependents([row]) };
  }
  if (collection === 'sources') {
    const attached = [];
    for (const event of tree.events.values()) {
      for (const citation of event.citations) if (citation.sourceId === id) attached.push({ event, citation });
    }
    return { ...result, title: row.title, citations: list(attached, ({ event, citation }) => ({
      ...fact(event), ...owner(tree, event), page: citation.page, quality: citation.quality,
    })), dependentBiographies: tree.dependents(attached.map(link => link.event)) };
  }
  const links = (view, note) => list(note.eventIds, key => {
    const event = view.events.get(key);
    return { ...fact(event), ...owner(view, event), citations: citations(view, event) };
  });
  return { ...result, kind: row.kind, person: tree.person(row.personId), events: links(tree, row),
    ...(prior && next && !isDeepStrictEqual(prior.eventIds, next.eventIds) && { proposedEvents: links(after, next) }) };
}

// Trust only the diff's record keys. Resolve identifiers and evidence from
// the actual snapshots. Never copy an agent's summary or unrelated note text.
export function reviewContext(before, after, diff) {
  const touched = new Map();
  for (const change of diff) {
    const collection = change.collection ?? collections[change.op.split('_')[1]];
    touched.set(collection + '/' + change.id, { collection, id: change.id });
  }
  const left = index(before), right = index(after);
  for (const limit of [4, 2, 1]) {
    const context = [...touched.values()].map(item => details(left, right, item, limit));
    if (Buffer.byteLength(JSON.stringify(context)) <= 12 * 1024) return context;
  }
  throw new QueryError('The identities and evidence exceed the 12 KiB review limit. Review a smaller batch.');
}
