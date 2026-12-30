/* Heritage. AGPL-3.0-only. */
import type { TreePerson, TreeUnion } from './layout';
import type { ResearchData, ResearchEvent } from './research';
import type { exactDate } from './timeline/years';

export type RecordLink = { id: string; name: string; union?: boolean; event?: ResearchEvent };
export type Finding = {
  kind: 'chronology' | 'repeatedBirth' | 'repeatedDeath' | 'lifespan' | 'parentBornLater' |
    'parentAge' | 'posthumous' | 'marriageBefore' | 'marriageAfter' | 'marriageAge' |
    'namesakes' | 'duplicateLink' | 'isolated' | 'branch' | 'undated' | 'unplaced' | 'uncited';
  links: RecordLink[];
};

type DatePoint = NonNullable<ReturnType<typeof exactDate>>;
type Dated = { date: DatePoint; link: RecordLink };
type Life = { birth?: Dated; death?: Dated };

// Compare only the precision both records support. An undated month or
// day must never turn a same-year event into a definite contradiction.
function before(a: DatePoint, b: DatePoint) {
  if (a.year !== b.year) return a.year < b.year;
  if (!a.month || !b.month) return false;
  if (a.month !== b.month) return a.month < b.month;
  return !!a.day && !!b.day && a.day < b.day;
}

// Flag an age only when every possible birthday falls outside the bounds.
function outsideAge(start: DatePoint, end: DatePoint, minimum: number, maximum: number) {
  const years = end.year - start.year;
  const earliestBirthday = (start.month || 1) * 100 + (start.day || 1);
  const latestBirthday = (start.month || 12) * 100 + (start.day || 31);
  const earliestEvent = (end.month || 1) * 100 + (end.day || 1);
  const latestEvent = (end.month || 12) * 100 + (end.day || 31);
  return years - Number(latestEvent < earliestBirthday) < minimum ||
    years - Number(earliestEvent < latestBirthday) > maximum;
}

export function profileName(person: TreePerson | undefined, unnamed: string) {
  return [person?.firstName, person?.lastName].filter(Boolean).join(' ').trim() || unnamed;
}

// A family with many children needs only one edge per member to establish
// connectivity. Walk iteratively so deep or cyclic branches cannot recurse.
function separateGroups(people: Map<string, TreePerson>, families: TreeUnion[]) {
  const edges = new Map<string, string[]>();
  for (const id of people.keys()) edges.set(id, []);
  for (const family of families) {
    const [first, ...rest] = [...family.partnerIds, ...family.childIds].filter(id => people.has(id));
    for (const id of rest) {
      edges.get(first)!.push(id);
      edges.get(id)!.push(first);
    }
  }
  const groups: string[][] = [];
  const seen = new Set<string>();
  let largest = 0;
  for (const start of edges.keys()) {
    if (seen.has(start)) continue;
    const ids = [start];
    seen.add(start);
    for (let i = 0; i < ids.length; i++) {
      for (const id of edges.get(ids[i])!) if (!seen.has(id)) {
        seen.add(id);
        ids.push(id);
      }
    }
    if (groups.length && ids.length > groups[largest].length) largest = groups.length;
    groups.push(ids);
  }
  if (groups.length < 2) return [];
  if (groups[largest].length > 1) groups.splice(largest, 1);
  return groups;
}

export function review(people: Map<string, TreePerson>, unions: TreeUnion[], data: ResearchData,
  parse: typeof exactDate, unnamed: string) {
  const counted = new Set<string>();
  const conflicts: Finding[] = [], gaps: Finding[] = [];
  const matches = new Map<string, RecordLink[]>();
  const lives = new Map<string, Life>();
  const name = (id: string) => profileName(people.get(id), unnamed);
  const fold = (s: string) => s.normalize('NFC').toLowerCase().trim().replace(/\s+/g, ' ');
  let cited = 0;
  function inspect(record: RecordLink, events: ResearchEvent[]) {
    for (const event of events) {
      if (counted.has(event.id)) continue;
      counted.add(event.id);
      const links = [{ ...record, event }];
      if (event.citations.length) cited++;
      else gaps.push({ kind: 'uncited', links });
      if (!event.dateValue?.trim()) gaps.push({ kind: 'undated', links });
      if (!event.place?.trim()) gaps.push({ kind: 'unplaced', links });
    }
  }
  function vital(record: RecordLink, events: ResearchEvent[], type: 'BIRTH' | 'DEATH'): Dated | undefined {
    const all = events.filter(event => event.type === type);
    if (all.length > 1) {
      conflicts.push({ kind: type === 'BIRTH' ? 'repeatedBirth' : 'repeatedDeath',
        links: all.map(event => ({ ...record, event })) });
      return;
    }
    const date = all.length && parse(all[0].dateValue);
    if (date) return { date, link: { ...record, event: all[0] } };
  }
  function marriages(record: RecordLink, events: ResearchEvent[], participants: string[]) {
    for (const event of events) {
      if (event.type !== 'MARRIAGE') continue;
      const date = parse(event.dateValue);
      if (!date) continue;
      for (const pid of participants) {
        const { birth, death } = lives.get(pid) ?? {};
        const wedding = { ...record, event };
        if (birth && before(date, birth.date))
          conflicts.push({ kind: 'marriageBefore', links: [birth.link, wedding] });
        else if (death && before(death.date, date))
          conflicts.push({ kind: 'marriageAfter', links: [death.link, wedding] });
        else if (birth && outsideAge(birth.date, date, 12, 100))
          conflicts.push({ kind: 'marriageAge', links: [birth.link, wedding] });
      }
    }
  }
  for (const [id, person] of people) {
    const events = data.people.get(id)?.events ?? [];
    const record = { id, name: name(id) };
    inspect(record, events);
    const birth = vital(record, events, 'BIRTH'), death = vital(record, events, 'DEATH');
    lives.set(id, { birth, death });
    marriages(record, events, [id]);
    if (!birth) continue;
    if (death) {
      const links = [birth.link, death.link];
      if (before(death.date, birth.date)) conflicts.push({ kind: 'chronology', links });
      else if (outsideAge(birth.date, death.date, 0, 120)) conflicts.push({ kind: 'lifespan', links });
    }
    const first = fold(person.firstName ?? ''), last = fold(person.lastName ?? '');
    if (!/\p{L}/u.test(first) || !/\p{L}/u.test(last)) continue;
    const key = JSON.stringify([first, last, birth.date.year]);
    const group = matches.get(key);
    if (group) group.push(birth.link);
    else matches.set(key, [birth.link]);
  }
  const previous = new Map<string, RecordLink>();
  const compared = new Set<string>();
  for (const { id, partnerIds, childIds } of unions) {
    const parents = [...new Set(partnerIds)], children = [...new Set(childIds)];
    const members = parents.length ? parents : children;
    const record = { id, name: members.map(name).join(' & ') || unnamed, union: true };
    const events = data.unions.get(id)?.events ?? [];
    inspect(record, events);
    marriages(record, events, parents);
    const duplicates = new Set<RecordLink>();
    function track(key: string) {
      const first = previous.get(key);
      if (first && first.id !== id) duplicates.add(first);
      else previous.set(key, record);
    }
    if (parents.length > 1) track(JSON.stringify(['partners', ...parents.toSorted()]));
    if (!parents.length && children.length > 1) track(JSON.stringify(['children', ...children.toSorted()]));
    for (const parent of parents) for (const child of children) {
      const pair = JSON.stringify(['parent', parent, child]);
      track(pair);
      if (compared.has(pair)) continue;
      compared.add(pair);
      const born = lives.get(child)?.birth;
      if (!born) continue;
      const { birth, death } = lives.get(parent) ?? {};
      if (birth) {
        const links = [birth.link, born.link];
        if (before(born.date, birth.date)) conflicts.push({ kind: 'parentBornLater', links });
        else if (outsideAge(birth.date, born.date, 12, 90)) conflicts.push({ kind: 'parentAge', links });
      }
      if (death && people.get(parent)?.sex === 'FEMALE' && before(death.date, born.date))
        conflicts.push({ kind: 'posthumous', links: [death.link, born.link] });
    }
    if (duplicates.size || parents.length !== partnerIds.length || children.length !== childIds.length)
      conflicts.push({ kind: 'duplicateLink', links: [...duplicates, record] });
  }
  for (const links of matches.values()) if (links.length > 1) conflicts.push({ kind: 'namesakes', links });
  for (const group of separateGroups(people, unions))
    conflicts.push({ kind: group.length === 1 ? 'isolated' : 'branch', links: group.map(id => ({ id, name: name(id) })) });
  return { findings: conflicts.concat(gaps), total: counted.size, cited };
}
