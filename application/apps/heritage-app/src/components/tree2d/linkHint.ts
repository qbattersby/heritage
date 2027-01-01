/* Heirloom Family, 2026-12-28. AGPL-3.0-only. */
import type { ApolloClient } from '@apollo/client';
import type { PersonDetailQuery } from '../../generated/graphql';
import { CREATE_CITATION, PERSON_DETAIL, TREE_CANVAS, TREE_SOURCES } from '../tree-edit/operations';
import { findHints, type Hint } from './hints';
import type { TreePerson } from './layout';
import { readResearch } from './research';

type Source = {
  id: string;
  title: string;
  author?: string | null;
  notes?: string | null;
  publication?: string | null;
  repository?: string | null;
};

export async function linkHint(client: ApolloClient, treeId: string, person: TreePerson,
  hint: Hint, source: Source, page: string, signal: AbortSignal, active: () => boolean
): Promise<'linked' | 'changed' | 'unknown' | 'unavailable'> {
  if (signal.aborted || !active()) return 'unavailable';
  if (!treeId || person.id !== hint.personId || source.id !== hint.sourceId || hint.event.citations.length)
    return 'changed';

  // A no-cache query can still share an in-flight request started before
  // confirmation. Every comparison must reflect the freshly read records.
  const fresh = {
    fetchPolicy: 'no-cache', errorPolicy: 'none',
    context: { queryDeduplication: false, fetchOptions: { cache: 'no-store', signal } },
  } as const;
  const read = () => client.query({ ...fresh, query: PERSON_DETAIL, variables: { id: person.id } });
  function sameEvent(record: PersonDetailQuery['person']) {
    if (record.id !== person.id || record.treeId !== treeId ||
        record.firstName !== person.firstName || record.lastName !== person.lastName) return;
    const births = record.events.filter(e => e.type === 'BIRTH');
    if (births.length > 1 || (births[0]?.dateValue ?? null) !== (person.birthDate ?? null)) return;
    const event = record.events.find(e => e.id === hint.event.id);
    if (event && event.type === hint.event.type && event.dateValue === hint.event.dateValue &&
        event.place === hint.event.place) return event;
  }

  try {
    const [detail, catalogue, canvas, research] = await Promise.all([
      read(), client.query({ ...fresh, query: TREE_SOURCES, variables: { id: treeId } }),
      client.query({ ...fresh, query: TREE_CANVAS, variables: { id: treeId } }),
      readResearch(treeId, signal),
    ]);
    const record = detail.data?.person, tree = catalogue.data?.tree, roster = canvas.data?.tree;
    if (!record || !tree || !roster || roster.id !== treeId) return 'unavailable';
    const book = tree.sources.find(item => item.id === source.id);
    const fields = ['title', 'author', 'notes', 'publication', 'repository'] as const;
    if (tree.id !== treeId || !book || fields.some(key => book[key] !== (source[key] ?? null)) ||
        sameEvent(record)?.citations.length !== 0) return 'changed';
    // Check the same match against the entire current tree. A newly added
    // namesake or competing event can invalidate an otherwise unchanged line.
    const people = new Map(roster.persons.map(row => [row.id, row]));
    const card = people.get(person.id);
    if (people.size !== roster.persons.length || research.people.size !== people.size ||
        roster.persons.some(row => !research.people.has(row.id))) return 'unavailable';
    if (!card || card.firstName !== person.firstName || card.lastName !== person.lastName ||
        card.birthDate !== (person.birthDate ?? null)) return 'changed';
    const matches = findHints(people, research, [book]);
    if (!matches.some(item => item.key === hint.key && item.excerpt === hint.excerpt &&
        item.sharedName === hint.sharedName && item.event.type === hint.event.type &&
        item.event.dateValue === hint.event.dateValue && item.event.place === hint.event.place)) return 'changed';
  } catch {
    return 'unavailable';
  }

  if (signal.aborted || !active()) return 'unavailable';
  const locator = page.trim();
  try {
    const input = { sourceId: source.id, eventId: hint.event.id, ...(locator && { page: locator }) };
    const result = await client.mutate({ ...fresh, mutation: CREATE_CITATION, variables: { input } });
    const id = result.data?.createCitation?.id;
    if (!id || !active()) return 'unknown';
    const saved = (await read()).data?.person;
    const event = saved && sameEvent(saved);
    const citation = event?.citations.find(c => c.id === id);
    if (citation?.source.id === source.id && citation.source.title === source.title &&
        citation.page === (locator || null)) return 'linked';
  } catch {
    // The server may already have committed. Never repeat the write here.
  }
  return 'unknown';
}
