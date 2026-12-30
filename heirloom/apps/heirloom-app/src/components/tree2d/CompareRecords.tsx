/* Heritage. AGPL-3.0-only. */
import { useMemo, useState } from 'react';
import { useI18n } from '../../lib/i18n';
import { Icon } from '../Header';
import { Portrait, shortDate, sidebarBirthDate } from './PersonCard';
import { exactYear } from './timeline/years';
import type { TreePerson, TreeUnion } from './layout';
import type { ResearchData, ResearchEvent } from './research';
import { profileName, type RecordLink } from './review';

type Props = {
  people: Map<string, TreePerson>; unions: TreeUnion[]; data: ResearchData;
  links: RecordLink[]; pair: [string, string]; choose(pair: [string, string]): void;
  open(link: RecordLink): void; selected?: string;
};

// Build only the two displayed profiles, and only after Compare is requested.
// Retain distinct individuals even if several relatives have the same name.
function details(id: string, people: Props['people'], unions: TreeUnion[], data: ResearchData, fr: boolean) {
  const own = data.people.get(id)?.events ?? [];
  const parents = new Set<string>(), partners = new Set<string>(), children = new Set<string>();
  const events = new Map(own.map(e => [e.id, e]));
  for (const group of unions) {
    if (group.childIds.includes(id)) group.partnerIds.forEach(p => parents.add(p));
    if (group.partnerIds.includes(id)) {
      group.partnerIds.forEach(p => { if (p !== id) partners.add(p); });
      group.childIds.forEach(p => children.add(p));
      for (const event of data.unions.get(group.id)?.events ?? []) events.set(event.id, event);
    }
  }
  const names = (ids: Set<string>) => Array.from(ids, pid => {
    const p = people.get(pid);
    return { main: profileName(p, fr ? 'Sans nom' : 'Unnamed'), year: shortDate(p?.birthDate, fr) };
  });
  const facts = Array.from(events.values());
  const vital = (list: ResearchEvent[], type: string) => list.filter(e => e.type === type)
    .map(event => ({ main: sidebarBirthDate(event.dateValue, fr), place: event.place }));
  return {
    birth: vital(own, 'BIRTH'), death: vital(own, 'DEATH'), parents: names(parents),
    partners: names(partners), marriage: vital(facts, 'MARRIAGE'), children: names(children),
    total: facts.length, cited: facts.filter(e => e.citations.length).length,
  };
}

type Value = { main: string; place?: string | null; year?: string };

export function CompareRecords({ people, unions, data, links, pair: initial, choose, open, selected }: Props) {
  const { lang } = useI18n();
  const fr = lang === 'fr';
  const [pair, setPair] = useState(initial);
  const columns = useMemo(() => pair.map(id => details(id, people, unions, data, fr)),
    [pair, people, unions, data, fr]);
  const fields = [
    ['birth', fr ? 'Naissance' : 'Birth'], ['death', fr ? 'Décès' : 'Death'],
    ['parents', 'Parents'], ['partners', fr ? 'Partenaires' : 'Partners'],
    ['marriage', fr ? 'Mariage' : 'Marriage'], ['children', fr ? 'Enfants' : 'Children'],
    ['citations', fr ? 'Événements avec citation' : 'Events with citations'],
  ] as const;
  const choices = links.map((link, i) => {
    const birth = link.event!;
    const place = birth.place?.split(',')[0].trim();
    const date = sidebarBirthDate(birth.dateValue, fr);
    return { ...link, place, date, number: (fr ? 'Fiche ' : 'Record ') + (i + 1) };
  });
  // Prefer a short, meaningful label for the picker. Keep identical births selectable.
  const towns = new Set(choices.map(link => link.place));
  const dates = new Set(choices.map(link => link.date));
  const records = pair.map((id, side) => {
    const link = choices.find(link => link.id === id)!;
    const death = columns[side].death;
    const end = death.length === 1 && exactYear(death[0].main);
    const start = exactYear(link.event!.dateValue);
    return { ...link, years: end ? start + ' – ' + end : String(start) };
  });
  const sameYears = records[0].years === records[1].years;
  return <div className="review-compare">
    <div className="compare-head">{records.map(({ id, name, years, place, date, number }, side) => {
      const other = records[1 - side];
      const summary = !sameYears ? years : place && place !== other.place ? years + ' · ' + place :
        date !== other.date ? date : years + ' · ' + number;
      return <div key={side}>
        {links.length > 2 &&
          <select aria-label={side ? (fr ? 'Fiche de droite' : 'Right record') : (fr ? 'Fiche de gauche' : 'Left record')}
            value={id} onChange={e => {
              const next: [string, string] = side ? [pair[0], e.target.value] : [e.target.value, pair[1]];
              setPair(next);
              choose(next);
            }}>
            {choices.map(link => <option key={link.id} value={link.id} disabled={pair[1 - side] === link.id}>
              {towns.size === links.length && link.place ? link.place :
                dates.size === links.length ? link.date : [link.number, link.place, link.date].filter(Boolean).join(' · ')}
            </option>)}
          </select>}
        <button type="button" aria-label={(fr ? 'Voir le profil de ' : 'View profile of ') + name + ', ' + summary}
          data-restore={selected === id || undefined} onClick={() => open({ id, name })}>
          <Portrait person={people.get(id)!} />
          <span><strong title={name}>{name}</strong>
            <span className="compare-dates">{summary}</span>
            <span className="compare-profile">{fr ? 'Voir le profil' : 'View profile'}<Icon name="next" /></span>
          </span>
        </button>
      </div>;
    })}</div>
    <dl>
      {fields.map(([key, heading]) => <div key={key}>
        <dt>{heading}</dt>
        {columns.map((column, i) => {
          const values: Value[] = key === 'citations' ?
            [{ main: column.cited + (fr ? ' sur ' : ' of ') + column.total }] : column[key];
          return <dd key={i}>
            <span className="sr-only">{records[i].name} · {records[i].number} · </span>
            {values.length ? values.map(({ main, place, year }, n) => <span key={n}>
              {main || '—'}{year && <small> ({year})</small>}{place && <span>{place}</span>}
            </span>) : '—'}
          </dd>;
        })}
      </div>)}
    </dl>
  </div>;
}
