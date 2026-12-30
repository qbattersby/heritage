/* Heritage. AGPL-3.0-only. */
import { useMemo } from 'react';
import { useI18n } from '../../lib/i18n';
import { Icon } from '../Header';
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
function details(id: string, people: Props['people'], unions: TreeUnion[], data: ResearchData, unnamed: string) {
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
    return [profileName(p, unnamed), p?.birthDate].filter(Boolean).join(' · ');
  });
  const facts = Array.from(events.values());
  const vital = (list: ResearchEvent[], type: string) => list.filter(e => e.type === type)
    .map(event => [event.dateValue, event.place].filter(Boolean).join(' · '));
  return {
    birth: vital(own, 'BIRTH'), death: vital(own, 'DEATH'), parents: names(parents),
    partners: names(partners), marriage: vital(facts, 'MARRIAGE'), children: names(children),
    total: facts.length, cited: facts.filter(e => e.citations.length).length,
  };
}

export function CompareRecords({ people, unions, data, links, pair, choose, open, selected }: Props) {
  const { lang } = useI18n();
  const fr = lang === 'fr';
  const columns = useMemo(() => pair.map(id => details(id, people, unions, data, fr ? 'Sans nom' : 'Unnamed')),
    [pair, people, unions, data, fr]);
  const fields = [
    ['birth', fr ? 'Naissance' : 'Birth'], ['death', fr ? 'Décès' : 'Death'],
    ['parents', 'Parents'], ['partners', fr ? 'Partenaires' : 'Partners'],
    ['marriage', fr ? 'Mariage' : 'Marriage'], ['children', fr ? 'Enfants' : 'Children'],
    ['citations', fr ? 'Événements avec citation' : 'Events with citations'],
  ] as const;
  const label = (i: number) => (fr ? 'Fiche ' : 'Record ') + (i + 1);
  return <div className="review-compare">
    <div className="compare-head">{pair.map((id, side) => {
      const index = links.findIndex(link => link.id === id);
      return <div key={side}>
        {links.length === 2 ? <strong>{label(index)}</strong> :
          <select aria-label={side ? (fr ? 'Fiche de droite' : 'Right record') : (fr ? 'Fiche de gauche' : 'Left record')}
            value={id} onChange={e => choose(side ? [pair[0], e.target.value] : [e.target.value, pair[1]])}>
            {links.map((link, i) => <option key={link.id} value={link.id} disabled={pair[1 - side] === link.id}>
              {label(i)}
            </option>)}
          </select>}
        <button type="button" aria-label={(fr ? 'Ouvrir la fiche ' : 'Open record ') + (index + 1)}
          data-restore={selected === id || undefined} onClick={() => open({ id, name: links[index].name })}>
          {fr ? 'Profil' : 'Profile'}<Icon name="next" /></button>
      </div>;
    })}</div>
    <dl>
      {fields.map(([key, heading]) => <div key={key}>
        <dt>{heading}</dt>
        {columns.map((column, i) => {
          const values = key === 'citations' ? [column.cited + (fr ? ' sur ' : ' of ') + column.total] : column[key];
          return <dd key={i}>
            <span className="sr-only">{label(links.findIndex(link => link.id === pair[i]))} · </span>
            {values.length ? values.map((value, n) => <span key={n}>{value || '—'}</span>) : '—'}
          </dd>;
        })}
      </div>)}
    </dl>
  </div>;
}
