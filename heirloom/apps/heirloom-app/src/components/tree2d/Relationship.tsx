/* Heritage. AGPL-3.0-only. */
import { useEffect, useMemo, useRef, useState } from 'react';
import { displayName } from '../../lib/genealogy';
import { useI18n, type Lang } from '../../lib/i18n';
import { kinshipLabel, type Kinship } from '../../lib/kinship';
import { Icon } from '../Header';
import { connection } from './connection';
import { type useDirectory, useRelationships } from './directory';
import { Finder } from './Finder';
import { Portrait, birthLabel, shortDate } from './PersonCard';
import './relationship.css';

type Picker = 'pick' | 'pickTarget' | null;
type Props = {
  directory: ReturnType<typeof useDirectory>; recent: string[]; from?: string; target: string;
  picking: Picker; setPicking(picker: Picker): void; onPair(from: string | undefined, target: string): void;
  onProfile(id: string): void; onUnion(id: string): void;
};

// The graph has partner links and recorded parents. Neither a wedding nor
// biological parentage is guaranteed. Avoid inferring a half-sibling here.
function relationship(kin: Kinship, sex: string | null | undefined, lang: Lang) {
  const fr = lang === 'fr';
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

// Reverse the same recorded relationship, even if there is another path of
// equal length. No second graph traversal or background worker is needed.
function inverse(kin: Kinship): Kinship {
  switch (kin.kind) {
    case 'ancestor': return { kind: 'descendant', gen: kin.gen };
    case 'descendant': return { kind: 'ancestor', gen: kin.gen };
    case 'pibling': return { kind: 'nibling', gen: kin.gen };
    case 'nibling': return { kind: 'pibling', gen: kin.gen };
    case 'parent-in-law': return { kind: 'child-in-law' };
    case 'child-in-law': return { kind: 'parent-in-law' };
    default: return kin;
  }
}

export default function Relationship({ directory, recent, from, target, picking: picker, setPicking, onPair, onProfile, onUnion }: Props) {
  const { people, families, persons, unions, linked, relationships } = directory;
  const { lang } = useI18n();
  const fr = lang === 'fr';
  const path = useMemo(() => from ? connection(people, families, from, target) : [], [people, families, from, target]);
  const custom = useRelationships(persons, unions, from && from !== linked && path.length > 1 ? from : null);
  const map = from === linked ? relationships : custom;
  const [limit, setLimit] = useState(20);
  // Switching ends of an open comparison should still take just one Back.
  const [selection, setSelection] = useState<Picker>(null);
  const picking = picker ? selection ?? picker : !from ? 'pick' : null;
  const restore = useRef<Picker>(null);
  const fromButton = useRef<HTMLButtonElement>(null);
  const toButton = useRef<HTMLButtonElement>(null);
  useEffect(() => { setLimit(20); }, [from, target]);
  useEffect(() => {
    if (picker) return;
    setSelection(null);
    if (restore.current) {
      const button = restore.current === 'pick' ? fromButton : toButton;
      button.current?.focus({ preventScroll: true });
      restore.current = null;
    }
  }, [picker, from, target]);
  const via = fr ? { parent: 'Parent', child: 'Enfant', partner: 'Partenaire' } :
    { parent: 'Parent', child: 'Child', partner: 'Partner' };
  const name = (id: string) => displayName(people.get(id)) || (fr ? 'Sans nom' : 'Unnamed');
  const describe = (id: string) => [name(id), shortDate(people.get(id)?.birthDate, fr)].filter(Boolean).join(' · ');
  function endpoint(id: string, side: 'pick' | 'pickTarget') {
    const active = picking === side;
    const action = active ? (fr ? 'Annuler' : 'Cancel') : (fr ? 'Changer' : 'Change');
    return <button type="button" className={side === 'pick' ? 'connection-from' : 'connection-to'}
      ref={side === 'pick' ? fromButton : toButton} aria-expanded={active} aria-label={action + ' · ' + describe(id)}
      onClick={() => {
        restore.current = side;
        if (picker && !active) setSelection(side);
        else setPicking(active ? null : side);
      }}>
      <Portrait person={people.get(id)!} />
      <strong>{name(id)}</strong>
      <small>{birthLabel(people.get(id)?.birthDate, fr)}</small>
      <span className="connection-change">{action}</span>
    </button>;
  }

  function summary(start: string, kin?: Kinship) {
    if (!kin || ('gen' in kin && kin.gen > 5 && kin.kind !== 'ancestor' && kin.kind !== 'descendant')) {
      return <h3>{fr ? 'Lien familial' : 'Family connection'}</h3>;
    }
    const given = (id: string) => displayName({ firstName: people.get(id)?.firstName }) || name(id);
    const sameName = name(start) === name(target);
    function identify(id: string) {
      if (given(start) !== given(target)) return given(id);
      const born = sameName && shortDate(people.get(id)?.birthDate, fr);
      return born ? given(id) + ' (' + born + ')' : name(id);
    }
    const first = identify(target), second = identify(start);
    if (kin.kind === 'spouse') return <h3>
      {first} {fr ? 'et' : 'and'} {second} {fr ? 'sont' : 'are'} <em>{fr ? 'partenaires' : 'partners'}</em>
    </h3>;
    const role = relationship(kin, people.get(target)?.sex, lang);
    const reverse = relationship(inverse(kin), people.get(start)?.sex, lang);
    function sentence(id: string, subject: string, relative: string, label: string) {
      const sex = people.get(id)?.sex;
      // Keep qualified and gender-neutral labels intact without assuming a French article.
      if (label.includes(' · ') || label.includes('/') || (fr && sex !== 'MALE' && sex !== 'FEMALE')) {
        return <>{subject} · <em>{label}</em> {fr ? 'par rapport à' : 'relative to'} {relative}</>;
      }
      const term = label.toLocaleLowerCase(lang);
      if (!fr && sameName) return <>{subject} is the <em>{term}</em> of {relative}</>;
      if (!fr) return <>{subject} is {relative}’s <em>{term}</em></>;
      const article = /^[aeiouyéèêàâô]/i.test(term) ? 'l’' : sex === 'FEMALE' ? 'la ' : 'le ';
      return <>{subject} est {article}<em>{term}</em> {/^[aeiouyéèêàâô]/i.test(relative) ? 'd’' : 'de '}{relative}</>;
    }
    return <>
      <h3>{sentence(target, first, second, role)}</h3>
      {role !== reverse && <p>{sentence(start, second, first, reverse)}</p>}
    </>;
  }
  const changing = picking === 'pick' ? from : target;
  const other = picking === 'pick' ? target : from;
  const prompt = changing ? (fr ? 'Remplacer ' : 'Replace ') + name(changing) :
    (fr ? 'Quel est le lien avec ' : 'How is ') + name(target) + (fr ? ' ?' : ' related to…');
  return <div className="connection" onKeyDown={e => {
    if (picker && e.key === 'Escape' && !e.nativeEvent.isComposing) { e.preventDefault(); setPicking(null); }
  }}>
    <div className="connection-pair">
      {from && endpoint(from, 'pick')}
      {endpoint(target, 'pickTarget')}
    </div>
    {picking ? <Finder key={picking} directory={directory} connecting={{ title: prompt, selected: from ? [from, target] : [target] }}
      recent={recent.filter(id => id !== other && id !== changing)}
      onClose={() => setPicking(null)} onChoose={id => {
        restore.current = picking;
        if (picking === 'pick') onPair(id, target);
        else onPair(from, id);
      }} /> : from && <>
      <div role="status" className="connection-summary">
        {!path.length ? <p>{fr ? 'Aucun lien enregistré entre ces personnes.' : 'No recorded path connects these people.'}</p>
        : path.length === 1 ? <p>{fr ? 'Vous avez choisi la même personne.' : 'You chose the same person.'}</p>
        : !map ? <p>{fr ? 'Calcul…' : 'Calculating…'}</p>
        : summary(from, map.get(target))}
      </div>
      {path.length > 1 && <>
        <h3 className="connection-heading">{fr ? 'Chemin de parenté' : 'Family path'}</h3>
        <ol>{path.slice(0, limit).map(step => <li key={step.id}>
          {step.via && <button className="connection-link" onClick={() => onUnion(step.union!)}>
            <strong>{via[step.via]}</strong><span>{fr ? 'Voir la famille' : 'View family'}</span>
          </button>}
          <button className="connection-person" onClick={() => onProfile(step.id)}>
            <Portrait person={people.get(step.id)!} />
            <span>{describe(step.id)}</span><Icon name="next" />
          </button>
        </li>)}</ol>
        {path.length > limit && <button className="connection-more" onClick={() => setLimit(limit + 20)}>
          {fr ? 'Afficher la suite' : 'Show more'}
        </button>}
        <p className="connection-note">{fr ? 'Le chemin le plus court peut inclure des liens adoptifs.' :
          'The shortest recorded path may include adoptive relationships.'}</p>
      </>}
    </>}
  </div>;
}
