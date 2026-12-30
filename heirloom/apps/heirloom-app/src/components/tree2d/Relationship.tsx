/* Heritage. AGPL-3.0-only. */
import { useEffect, useMemo, useRef, useState } from 'react';
import { displayName } from '../../lib/genealogy';
import { useI18n, type Lang } from '../../lib/i18n';
import { kinshipLabel, type Kinship } from '../../lib/kinship';
import { Icon } from '../Header';
import { connection } from './connection';
import { type useDirectory, useRelationships } from './directory';
import { Finder } from './Finder';
import { Portrait, shortDate } from './PersonCard';
import './relationship.css';

type Picker = 'pick' | 'pickTarget' | null;
type Props = {
  directory: ReturnType<typeof useDirectory>; recent: string[]; from?: string; target: string;
  picking: Picker; setPicking(picker: Picker): void; onPair(from: string | undefined, target: string): void;
  onProfile(id: string): void; onUnion(id: string): void;
};

// The graph has partner links and recorded parents. Neither a wedding nor
// biological parentage is guaranteed. Avoid inferring a half-sibling here.
function relationship(kin: Kinship | undefined, sex: string | null | undefined, lang: Lang) {
  const fr = lang === 'fr';
  if (!kin) return fr ? 'Lien familial' : 'Family connection';
  if (kin.kind === 'spouse') return fr ? 'Partenaire' : 'Partner';
  if ('gen' in kin && kin.gen > 5) {
    if (kin.kind !== 'ancestor' && kin.kind !== 'descendant') return fr ? 'Lien familial' : 'Family connection';
    const name = kin.kind === 'ancestor' ? (fr ? 'Ancêtre' : 'Ancestor') : 'Descendant';
    return name + ' · ' + kin.gen + (fr ? ' générations' : ' generations');
  }
  const label = kinshipLabel(kin.kind === 'sibling' ? { kind: 'sibling', half: false } : kin, sex, lang);
  if (kin.kind !== 'cousin' || (kin.degree === 1 && !kin.removed)) return label;
  // Express the two distances to a common ancestor in French, avoiding
  // ambiguity between civil degrees and cousin numbering.
  const { degree, removed } = kin;
  if (fr) return label + ' · ancêtre commun à ' + (degree + 1) +
    (removed ? ' et ' + (degree + 1 + removed) : '') + ' générations';
  const suffix = degree % 100 >= 11 && degree % 100 <= 13 ? 'th' : ['th', 'st', 'nd', 'rd'][degree % 10] || 'th';
  const distance = removed === 1 ? 'once' : removed === 2 ? 'twice' : removed + ' times';
  return degree + suffix + ' cousin' + (removed ? ', ' + distance + ' removed' : '');
}

export default function Relationship({ directory, recent, from, target, picking, setPicking, onPair, onProfile, onUnion }: Props) {
  const { people, families, persons, unions, linked, relationships } = directory;
  const { lang } = useI18n();
  const fr = lang === 'fr';
  const path = useMemo(() => from ? connection(people, families, from, target) : [], [people, families, from, target]);
  const custom = useRelationships(persons, unions, from && from !== linked && path.length > 1 ? from : null);
  const map = from === linked ? relationships : custom;
  const [limit, setLimit] = useState(20);
  const restore = useRef<HTMLButtonElement | null>(null);
  useEffect(() => { setLimit(20); }, [from, target]);
  useEffect(() => {
    if (!picking && restore.current) {
      restore.current.focus({ preventScroll: true });
      restore.current = null;
    }
  }, [picking, from, target]);
  const via = fr ? { parent: 'Parent', child: 'Enfant', partner: 'Partenaire' } :
    { parent: 'Parent', child: 'Child', partner: 'Partner' };
  const name = (id: string) => displayName(people.get(id)) || (fr ? 'Sans nom' : 'Unnamed');
  const describe = (id: string) => [name(id), shortDate(people.get(id)?.birthDate, fr)].filter(Boolean).join(' · ');
  function endpoint(id: string | undefined, first: boolean) {
    const label = first ? (fr ? 'De' : 'From') : (fr ? 'À' : 'To');
    return <button type="button" className={first ? 'connection-from' : 'connection-to'} aria-haspopup="dialog"
      onClick={e => { restore.current = e.currentTarget; setPicking(first ? 'pick' : 'pickTarget'); }}>
      <span>{label}</span>
      <span>{id ? describe(id) : fr ? 'Choisir une personne' : 'Choose a person'}</span>
      <Icon name="search" />
    </button>;
  }
  const swap = fr ? 'Inverser les personnes' : 'Swap people';
  return <div className="connection">
    <div className="connection-pair">
      {endpoint(from, true)}
      {endpoint(target, false)}
      <button className="connection-swap" type="button" aria-label={swap} title={swap} disabled={!from || from === target}
        onClick={e => { restore.current = e.currentTarget; if (from) onPair(target, from); }}>
        <svg className="family-icon" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor"
          strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round">
          <path d="M7 20V4M3 8l4-4 4 4M17 4v16m-4-4 4 4 4-4" />
        </svg>
      </button>
    </div>
    {picking && <Finder connecting directory={directory} recent={recent} onClose={() => setPicking(null)}
      onChoose={id => picking === 'pick' ? onPair(id, target) : onPair(from, id)} />}
    <div role="status" className="connection-summary">
      {!from ? <p>{fr ? 'Choisissez deux personnes pour voir leur lien.' : 'Choose two people to see how they’re connected.'}</p>
      : !path.length ? <p>{fr ? 'Aucun lien enregistré entre ces personnes.' : 'No recorded path connects these people.'}</p>
      : path.length === 1 ? <p>{fr ? 'Vous avez choisi la même personne.' : 'You chose the same person.'}</p>
      : <>
        <p><strong>{name(target)}</strong></p>
        <h3>{map ? relationship(map.get(target), people.get(target)?.sex, lang) : fr ? 'Calcul…' : 'Calculating…'}</h3>
        <p>{fr ? 'Par rapport à ' : 'Relative to '}{name(from)}</p>
      </>}
    </div>
    {path.length > 1 && <>
      <p>{fr ? 'Le chemin le plus court peut inclure des liens adoptifs.' :
        'The shortest recorded path may include adoptive relationships.'}</p>
      <ol>{path.slice(0, limit).map(step => <li key={step.id}>
        {step.via && <button className="connection-link" onClick={() => onUnion(step.union!)}>
          <strong>{via[step.via]}</strong> {fr ? 'Voir la famille' : 'View family record'}
        </button>}
        <button className="connection-person" onClick={() => onProfile(step.id)}>
          <Portrait person={people.get(step.id)!} />
          <span>{describe(step.id)}</span><Icon name="next" />
        </button>
      </li>)}</ol>
      {path.length > limit && <button className="connection-more" onClick={() => setLimit(limit + 20)}>
        {fr ? 'Afficher la suite' : 'Show more'}
      </button>}
    </>}
  </div>;
}
