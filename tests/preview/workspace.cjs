// Use only the practice tree. Nothing from a browser request selects a file,
// opens another workspace or changes a record.
const { isDeepStrictEqual } = require('node:util');
const { openWorkspace, practiceSeeds } = require('../../mcp/storage.mjs');
const seeds = practiceSeeds();
const [seed] = seeds;
const { makeTree, blankPerson, blankEvent } = require('./meadow.cjs');
const { previewData } = require('./records.cjs');
const index = rows => new Map(rows.map(row => [row.id, row]));

// Match the MCP's treatment of competing dates. Keep every event on the
// timeline. A recorded marriage and engagement are different milestones.
function distinctDate(events, ...types) {
  for (const type of types) {
    const dates = new Set(events.filter(e => e.type === type && e.dateValue).map(e => e.dateValue));
    if (dates.size) return dates.size === 1 ? dates.values().next().value : null;
  }
  return null;
}

function renderNote(note, events) {
  const lines = [note.kind === 'biography' ? 'Biography' : 'Research note', '', note.text];
  // Keep the supporting pages next to the text. A citation can support more
  // than one event. The full list stays available on the events themselves.
  const pages = new Set();
  const limit = 12;
  eventsForNote: for (const id of note.eventIds) {
    for (const { source, page } of events.get(id).citations) {
      pages.add([source.title, page].filter(Boolean).join(' · '));
      if (pages.size > limit) break eventsForNote;
    }
  }
  for (const page of [...pages].slice(0, limit)) lines.push('• ' + page);
  if (pages.size > limit) lines.push('', 'See Life events for more citations.');
  return lines.join('\n');
}

// Start from the fictional media, notes and metadata each time. Replace the
// lists with the current revision so an undo cannot leave an old card behind.
function project({ data, revision }) {
  const tree = makeTree(false);
  tree.description = 'Fictional research workspace · Revision ' + revision + '. Refresh to see saved changes.';
  const originalPeople = index(tree.persons), originalUnions = index(tree.unions);
  const originalEvents = index([...tree.persons, ...tree.unions].flatMap(row => row.events));
  const originalSources = index(tree.sources);
  tree.persons = data.persons.map(({ id, firstName, lastName, birthName, nickname }) => ({
    // The research format does not collect sex. Never infer it from a name.
    ...(originalPeople.get(id) ?? blankPerson(id, null, null, null)),
    firstName: firstName ?? null, lastName: lastName ?? null, birthName: birthName ?? null,
    nickname: nickname ?? null, events: [],
  }));
  tree.unions = data.unions.map(({ id, partnerIds, children }) => ({
    __typename: 'Union', id, type: 'UNKNOWN', notes: null, partners: partnerIds, events: [],
    children: children.map(({ personId, pedigree }) => ({ __typename: 'ChildInUnion', personId, pedigree })),
  }));
  tree.sources = data.sources.map(({ id, title }) => ({
    __typename: 'Source', author: null, notes: null, publication: null, repository: null,
    ...originalSources.get(id), id, title,
  }));
  const people = index(tree.persons), unions = index(tree.unions), sources = index(tree.sources);
  const events = new Map();
  for (const row of data.events) {
    const event = blankEvent(row.id, row.type, row.dateValue, row.place);
    const previous = originalEvents.get(row.id);
    const matching = previous?.type === row.type;
    event.description = row.description ?? (matching ? previous.description : null);
    if (matching && previous.description === event.description) event.notes = previous.notes;
    event.citations = row.citations.map(({ sourceId, page, quality }, i) => ({
      __typename: 'Citation', id: row.id + '-' + i, page: page ?? null,
      quality: quality ?? null, source: sources.get(sourceId),
    }));
    const owner = row.personId ? people.get(row.personId) : unions.get(row.unionId);
    owner.events.push(event);
    if (row.type === 'MARRIAGE') {
      owner.type = 'MARRIAGE';
      const original = originalUnions.get(row.unionId);
      if (matching && original && isDeepStrictEqual(original.partners, owner.partners)) owner.notes = original.notes;
    }
    events.set(row.id, event);
  }
  const additions = new Map();
  for (const note of data.notes) {
    if (!additions.has(note.personId)) additions.set(note.personId, []);
    additions.get(note.personId).push(renderNote(note, events));
  }
  for (const [id, blocks] of additions) {
    const person = people.get(id);
    person.notes = [person.notes, 'What the research found', ...blocks].filter(Boolean).join('\n\n');
  }
  return tree;
}

function openReview(directory) {
  const origin = 'fictional-demo';
  let store, records, revision;
  function current() {
    if (store.head() === revision) return records;
    const snapshot = store.read();
    if (snapshot.origin !== origin || snapshot.data.tree.id !== seed.tree.id || snapshot.data.tree.name !== seed.tree.name)
      throw Error('Expected the fictional Meadow Family.');
    records = previewData(true, [project(snapshot)], distinctDate);
    revision = snapshot.revision;
    return records;
  }
  try {
    store = openWorkspace(directory, { readOnly: true, origin });
    const initial = store.read(0).data;
    if (!seeds.some(example => isDeepStrictEqual(initial, example))) throw Error('Unexpected initial family.');
    current();
  } catch {
    store?.close();
    throw Error('Open a fictional Meadow Family workspace created with --demo. Offline snapshots cannot be previewed.');
  }
  return {
    hasTree: id => id === seed.tree.id,
    usage(treeId, query, id) {
      try { return current().usage(treeId, query, id); }
      catch { return null; }
    },
    sheet(treeId, id) {
      try { return current().sheet(treeId, id); }
      catch { return null; }
    },
    request(input) {
      let view;
      try { view = current(); }
      catch { return { status: 503, message: 'The fictional workspace is unavailable. Try refreshing.' }; }
      return view.request(input);
    },
    close: () => store.close(),
  };
}
module.exports = { openReview };
