// Heritage Family. AGPL-3.0-only.
import { indexPlaces } from './place-index.mjs';

const fold = value => value.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().trim();
const foldPlace = value => fold(value).replace(/[.’']/g, '').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
const byId = rows => new Map(rows.map(row => [row.id, row]));
const years = date => date?.match(/\b\d{4}\b/g) ?? [];

export class QueryError extends Error {}

function page(rows, { offset = 0, limit = 5 }) {
  if (Array.isArray(rows)) {
    const end = offset + limit;
    return { items: rows.slice(offset, end), nextOffset: end < rows.length ? end : null };
  }
  const items = [];
  let index = 0;
  for (const row of rows) {
    if (index++ < offset) continue;
    if (items.length === limit) return { items, nextOffset: offset + limit };
    items.push(row);
  }
  return { items, nextOffset: null };
}

export function research(data) {
  const people = byId(data.persons);
  const unions = byId(data.unions);
  const events = byId(data.events);
  const sources = byId(data.sources);
  const members = new Map(data.persons.map(({ id }) => [id, { origin: [], own: [], facts: [] }]));
  for (const group of data.unions) {
    for (const id of group.partnerIds) members.get(id).own.push(group);
    for (const { personId, pedigree } of group.children) members.get(personId).origin.push({ group, pedigree });
  }
  for (const event of data.events) {
    if (event.personId) members.get(event.personId).facts.push(event);
  }

  const requirePerson = key => {
    if (!people.has(key)) throw new QueryError('Unknown person ID. Search this tree with search_people first.');
    return members.get(key);
  };
  const cards = new Map();
  const search = new Map();
  for (const { id, firstName, lastName, nickname, birthName } of data.persons) {
    const { facts } = members.get(id);
    const name = [firstName, lastName].filter(Boolean).join(' ') || null;
    const card = { id, name };
    for (const type of ['BIRTH', 'DEATH']) {
      const dates = new Set(facts.filter(e => e.type === type && e.dateValue).map(e => e.dateValue));
      // Do not silently settle conflicting dates. The caller can inspect each record.
      if (dates.size === 1) card[type.toLowerCase()] = dates.values().next().value;
      if (dates.size > 1) card[type.toLowerCase() + 'DateConflict'] = true;
    }
    cards.set(id, card);
    search.set(id, fold([name, nickname, birthName, ...facts.filter(e => e.type === 'BIRTH')
      .flatMap(e => years(e.dateValue))].join(' ')));
  }

  function* matches(query) {
    const words = fold(query).split(/\s+/);
    if (!words[0]) throw new QueryError('Provide a name or a birth year.');
    for (const [id, label] of search) {
      if (!words.every(word => label.includes(word))) continue;
      const { own, origin } = members.get(id);
      const partner = own[0]?.partnerIds.find(other => other !== id);
      const parent = origin[0]?.group.partnerIds[0];
      yield { ...cards.get(id), partnerExample: cards.get(partner), parentExample: cards.get(parent) };
    }
  }

  // Keep each recorded family group separate. Never infer a biological link.
  function* links(key) {
    const { origin, own } = members.get(key);
    for (const { group, pedigree } of origin) {
      for (const id of group.partnerIds) yield { id, via: 'parent', unionId: group.id, pedigree };
    }
    for (const { id: unionId, partnerIds, children } of own) {
      for (const { personId: id, pedigree } of children) yield { id, via: 'child', unionId, pedigree };
      for (const id of partnerIds) {
        if (id !== key) yield { id, via: 'partner', unionId };
      }
    }
  }

  function* family(key) {
    for (const { id, ...link } of links(key)) yield { ...link, person: cards.get(id) };
    const origin = members.get(key).origin;
    const related = new Set(origin.map(({ group }) => group));
    const parents = new Set(origin.flatMap(({ group }) => group.partnerIds));
    for (const id of parents) {
      for (const group of members.get(id).own) related.add(group);
    }
    for (const group of related) {
      const sharedParentIds = group.partnerIds.filter(id => parents.has(id));
      for (const { personId, pedigree } of group.children) {
        if (personId !== key) yield {
          via: 'sibling', sharedParentIds, unionId: group.id, pedigree, person: cards.get(personId),
        };
      }
    }
  }

  function trace({ fromId, toId, ...paging }) {
    requirePerson(fromId);
    requirePerson(toId);
    // Breadth first, with one predecessor per person, including cyclic imports.
    const seen = new Map([[fromId, { id: fromId }]]);
    const queue = [fromId];
    for (let i = 0; i < queue.length && !seen.has(toId); i++) {
      const previous = queue[i];
      for (const link of links(previous)) {
        if (seen.has(link.id)) continue;
        seen.set(link.id, { ...link, previous });
        queue.push(link.id);
      }
    }
    if (!seen.has(toId)) return { connected: false, items: [], nextOffset: null };
    const path = [];
    for (let step = seen.get(toId); step; step = seen.get(step.previous)) path.push(step);
    return { connected: true, steps: path.length - 1, ...page(path.reverse().map(({ id, ...link }) =>
      ({ ...link, person: cards.get(id) })), paging) };
  }

  function brief({ id, type, dateValue, place, description, personId, unionId, citations }) {
    return { id, type, dateValue, place, description, person: cards.get(personId), unionId,
      partnerIds: unions.get(unionId)?.partnerIds, citationCount: citations.length };
  }

  // A server refresh replaces this closure on every save or undo.
  let places;
  function placeScope(placeId) {
    try {
      places ??= indexPlaces(data.events);
    } catch {
      throw new QueryError('The local place index is unavailable. Check the packaged geography files. You can still use find_events with the original place text.');
    }
    if (!placeId) return places;
    const group = places.groups.get(placeId);
    if (!group) throw new QueryError('Unknown place ID. Use list_places in this tree first.');
    return group;
  }

  function listPlaces({ query, kind, placeId, ...paging }) {
    const text = query && foldPlace(query);
    if (query && !text) throw new QueryError('Provide a recorded place or a display name.');
    const rows = placeScope(placeId).items;
    const selected = kind || text ? rows.filter(row =>
      (!kind || row.kind === kind) && (!text || foldPlace(row.place).includes(text) ||
        foldPlace(row.label).includes(text))) : rows;
    return { totals: places.totals, ...page(selected, paging) };
  }

  function* find({ personId, unionId, type, year, place, placeId, sourceId, sourceTitle }) {
    const groups = personId && new Set(requirePerson(personId).own.map(group => group.id));
    if (unionId && !unions.has(unionId)) throw new QueryError('Unknown family group ID.');
    if (sourceId && !sources.has(sourceId)) throw new QueryError('Unknown source ID.');
    const where = place && fold(place);
    if (place && !where) throw new QueryError('Provide part of the recorded place.');
    const title = sourceTitle && fold(sourceTitle);
    if (!(personId || unionId || type || year || where || placeId || sourceId || title))
      throw new QueryError('Choose at least one person, family group, event type, year, place or source.');
    const rows = placeId ? placeScope(placeId).events : data.events;
    for (const row of rows) {
      if (personId && row.personId !== personId && !groups.has(row.unionId)) continue;
      if (unionId && row.unionId !== unionId) continue;
      if (type && row.type !== type) continue;
      if (year && !years(row.dateValue).includes(year)) continue;
      if (where && !fold(row.place ?? '').includes(where)) continue;
      if ((sourceId || title) && !row.citations.some(citation =>
        (!sourceId || citation.sourceId === sourceId) &&
        (!title || fold(sources.get(citation.sourceId).title).includes(title)))) continue;
      yield brief(row);
    }
  }

  function* gaps({ personId, generations = 0, kind = 'uncited' }) {
    // Iterating this Map visits each ancestor once, at the nearest recorded level.
    const branch = new Map([[personId, 0]]);
    const groups = new Set();
    for (const [id, depth] of branch) {
      const { origin, own, facts } = requirePerson(id);
      if (depth < generations) {
        for (const { group } of origin)
          for (const parent of group.partnerIds)
            if (!branch.has(parent)) branch.set(parent, depth + 1);
      }
      if (kind === 'uncited') {
        for (const group of own) groups.add(group.id);
        for (const event of facts) {
          if (!event.citations.length) yield { depth, event: brief(event) };
        }
      } else if (kind === 'no_events' ? !facts.length :
        !facts.some(row => row.type === 'BIRTH' && years(row.dateValue).length)) {
        yield { depth, person: cards.get(id) };
      }
    }
    if (kind === 'uncited') {
      for (const event of data.events) {
        if (groups.has(event.unionId) && !event.citations.length) yield { event: brief(event) };
      }
    }
  }

  return {
    tree_summary: () => ({
      people: people.size, familyGroups: unions.size, sources: sources.size, events: events.size,
      notes: data.notes?.length,
      uncitedEvents: data.events.filter(row => !row.citations.length).length,
    }),
    search_people: args => page(matches(args.query), args),
    get_person: ({ personId }) => {
      const { origin, own, facts } = requirePerson(personId);
      const { firstName, lastName, birthName, nickname } = people.get(personId);
      return { person: { ...cards.get(personId), birthName, nickname, ...(data.notes && { firstName, lastName }) },
        noteCount: data.notes?.filter(row => row.personId === personId).length, parentGroups: origin.length,
        partnerGroups: own.length, personalEvents: facts.length,
        uncitedPersonalEvents: facts.filter(row => !row.citations.length).length };
    },
    get_family: args => {
      requirePerson(args.personId);
      return { subject: cards.get(args.personId), ...page(family(args.personId), args) };
    },
    trace_connection: trace,
    list_places: listPlaces,
    find_events: args => page(find(args), args),
    get_event: args => {
      const event = events.get(args.eventId);
      if (!event) throw new QueryError('Unknown event ID. Use find_events first.');
      const citations = event.citations.map(({ sourceId, page, quality }, index) =>
        ({ source: sources.get(sourceId), page, quality, ...(data.notes && { index }) }));
      return { event: brief(event), ...page(citations, args) };
    },
    research_gaps: args => ({ kind: args.kind ?? 'uncited', ...page(gaps(args), args) }),
    get_notes: args => {
      requirePerson(args.personId);
      const rows = data.notes.filter(row => row.personId === args.personId && (!args.kind || args.kind === row.kind));
      return { person: cards.get(args.personId), ...page(rows, args) };
    },
    find_sources: args => {
      const title = args.title && fold(args.title);
      return page(data.sources.filter(row => !title || fold(row.title).includes(title)), args);
    },
    get_group: args => {
      const group = unions.get(args.unionId);
      if (!group) throw new QueryError('Unknown family group ID.');
      return { unionId: group.id, partners: group.partnerIds.map(id => cards.get(id)),
        childCount: group.children.length, ...page(group.children.map(({ personId, pedigree }) =>
          ({ person: cards.get(personId), pedigree })), args) };
    },
  };
}
