/* Heritage. AGPL-3.0-only. */
import type { TreePerson, TreeUnion } from './layout';
import type { ResearchData, ResearchEvent } from './research';
import type { exactYear } from './timeline/years';

export type RecordLink = { id: string; name: string; union?: boolean; event: ResearchEvent };
export type Finding = { kind: 'chronology' | 'namesakes' | 'uncited'; links: RecordLink[] };

// Compare one unambiguous birth per person. Group matching records once,
// avoiding a pairwise comparison on trees with many identical names.
export function review(people: Map<string, TreePerson>, unions: TreeUnion[], data: ResearchData,
  year: typeof exactYear, unnamed: string) {
  const counted = new Set<string>();
  const conflicts: Finding[] = [], gaps: Finding[] = [];
  const matches = new Map<string, RecordLink[]>();
  const name = (p?: TreePerson) => [p?.firstName, p?.lastName].filter(Boolean).join(' ').trim() || unnamed;
  const fold = (s: string) => s.normalize('NFC').toLowerCase().trim().replace(/\s+/g, ' ');
  function citations(id: string, title: string, events: ResearchEvent[], union = false) {
    // One shared event contributes once, however many partners or citations it has.
    for (const event of events) {
      if (counted.has(event.id)) continue;
      counted.add(event.id);
      if (!event.citations.length) gaps.push({ kind: 'uncited', links: [{ id, name: title, event, union }] });
    }
  }
  for (const [id, person] of people) {
    const events = data.people.get(id)?.events ?? [];
    const title = name(person);
    citations(id, title, events);
    const births = events.filter(e => e.type === 'BIRTH');
    if (births.length !== 1) continue;
    const born = year(births[0].dateValue);
    if (!born) continue;
    const birth = { id, name: title, event: births[0] };
    for (const event of events) {
      if (event.type !== 'DEATH') continue;
      const died = year(event.dateValue);
      if (died && died < born) conflicts.push({ kind: 'chronology', links: [birth, { id, name: title, event }] });
    }
    const first = fold(person.firstName ?? ''), last = fold(person.lastName ?? '');
    if (!/\p{L}/u.test(first) || !/\p{L}/u.test(last)) continue;
    const key = JSON.stringify([first, last, born]);
    const group = matches.get(key);
    if (group) group.push(birth);
    else matches.set(key, [birth]);
  }
  for (const { id, partnerIds } of unions) {
    const partners = partnerIds.map(pid => name(people.get(pid))).join(' & ');
    citations(id, partners || unnamed, data.unions.get(id)?.events ?? [], true);
  }
  for (const links of matches.values()) if (links.length > 1) conflicts.push({ kind: 'namesakes', links });
  return { findings: conflicts.concat(gaps), total: counted.size, cited: counted.size - gaps.length };
}
