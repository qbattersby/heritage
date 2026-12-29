/* Heirloom Family, 2026-12-28. AGPL-3.0-only. */
import { useEffect, useMemo, useRef, useState } from 'react';
import { displayName } from '../../lib/genealogy';
import { useI18n } from '../../lib/i18n';
import { Icon } from '../Header';
import { normalize, year, type FamilyIndex } from './directory';
import { Portrait, shortDate } from './PersonCard';
import { connection } from './connection';
import type { TreePerson } from './layout';
import { useAtlas, words as placeWords } from './places/records';
import type { PlaceResolution } from './places/geography';
import type { EvidenceAccess } from './research';

type Directory = {
  people: Map<string, TreePerson>;
  kinship: Pick<ReadonlyMap<string, string>, 'size' | 'get'>;
  families: FamilyIndex;
  findPeople(query: string, limit: number): TreePerson[];
};
function full(p: TreePerson) {
  return [p.firstName?.replace(/,\s*/g, ' '), p.lastName].filter(Boolean).join(' ') || '—';
}

function Result({ person, directory, onChoose, evidence, names: places }: {
  names?: ReadonlyMap<string, PlaceResolution>;
  person: TreePerson; directory: Directory; onChoose(id: string): void; evidence?: EvidenceAccess;
}) {
  const fr = useI18n().lang === 'fr';
  const { people, families, kinship } = directory;
  const facts = evidence?.data?.people.get(person.id);
  const recorded = facts?.events.find(e => e.type === 'BIRTH')?.place;
  const birth = recorded && (places?.get(recorded.trim())?.label ?? recorded);
  const death = shortDate(facts?.events.find(e => e.type === 'DEATH')?.dateValue, fr);
  const parents = families.parentGroups(person.id)[0]?.partnerIds ?? [];
  const partners = families.partnerGroups(person.id).flatMap(group => group.partnerIds).filter(id => id !== person.id);
  const names = (ids: string[]) => [...new Set(ids)].slice(0, 2)
    .map(id => displayName(people.get(id))).filter(Boolean).join(' & ');
  const parentNames = names(parents);
  const partnerNames = names(partners);
  const hint = [parentNames && (fr ? 'Enfant de ' : 'Child of ') + parentNames,
    partnerNames && (fr ? 'Avec ' : 'Partner of ') + partnerNames].filter(Boolean).join(' · ');
  const date = [shortDate(person.birthDate, fr), death && (fr ? 'décès ' : 'd. ') + death].filter(Boolean).join(' · ');
  const aliases = [facts?.nickname, facts?.birthName].filter(Boolean).join(' · ');
  return <button type="button" className="person-result" onClick={() => onChoose(person.id)}>
    <Portrait person={person} />
    <span>
      <strong>{full(person)}{date && <span> {date}</span>}</strong>
      <small>{[kinship.get(person.id), hint, aliases, birth].filter(Boolean).join(' · ')}</small>
    </span>
    <Icon name="next" />
  </button>;
}

export function Finder({ directory, recent = [], onChoose, onClose, evidence, connecting = false }: {
  directory: Directory; recent?: string[]; onChoose(id: string): void; onClose(): void;
  evidence?: EvidenceAccess; connecting?: boolean;
}) {
  const { lang, t } = useI18n();
  const fr = lang === 'fr';
  const dialog = useRef<HTMLDialogElement>(null);
  const [query, setQuery] = useState('');
  const [limit, setLimit] = useState(30);
  const [details, setDetails] = useState(false);
  const [filter, setFilter] = useState('');
  const [place, setPlace] = useState('');
  const resultsBox = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = dialog.current!;
    el.showModal();
    el.querySelector('input')?.focus();
    return () => el.close();
  }, []);
  useEffect(() => {
    setLimit(30);
    if (resultsBox.current) resultsBox.current.scrollTop = 0;
  }, [query, filter, place, details]);
  const { findPeople, people } = directory;
  const data = details ? evidence?.data : undefined;
  const labels = useMemo(() => {
    if (!data) return;
    const unique = new Set<string>();
    for (const facts of data.people.values()) {
      for (const event of facts.events) if (event.place?.trim()) unique.add(event.place.trim());
    }
    return [...unique];
  }, [data]);
  const { atlas } = useAtlas(data, labels);
  const names = atlas?.resolutions;
  const matching = !!(place.trim() && data && labels?.length && atlas === undefined);
  const results = useMemo(() => {
    if (!data) return findPeople(query, limit + 1);
    const words = normalize(query).trim().split(/\s+/).filter(Boolean);
    const where = placeWords(place).split(' ').filter(Boolean);
    const found = [];
    for (const p of people.values()) {
      const facts = data.people.get(p.id);
      const events = facts?.events ?? [];
      if (filter === 'portraits' && !p.photoMediaId) continue;
      if (filter === 'date' && year(p)) continue;
      if (filter === 'uncited' && !events.some(e => !e.citations.length)) continue;
      if (filter === 'empty' && events.length) continue;
      if (words.length) {
        const label = normalize([p.firstName, p.lastName, facts?.birthName, facts?.nickname, year(p)].join(' '));
        if (!words.every(word => label.includes(word))) continue;
      }
      if (where.length && !events.some(e => {
        if (!e.place) return false;
        const terms = placeWords(e.place + ' ' + (names?.get(e.place.trim())?.label ?? ''));
        return where.every(word => terms.includes(word));
      })) continue;
      found.push(p);
      if (found.length > limit) break;
    }
    return found;
  }, [query, limit, people, findPeople, data, place, filter, names]);
  const choose = (id: string) => onChoose(id);
  const history = !query && !details ? recent.slice(0, 5).map(id => people.get(id)).filter((p): p is TreePerson => !!p) : [];
  const title = connecting ? fr ? 'Comparer avec' : 'Connect with' : fr ? 'Rechercher une personne' : 'Find person';
  const list = (items: TreePerson[]) => items.map(person =>
    <Result key={person.id} directory={directory} person={person} names={names} onChoose={choose} evidence={details ? evidence : undefined} />);
  return (
    <dialog ref={dialog} className="family-search people-search" aria-labelledby="find-title"
      onCancel={onClose} onClick={e => { if (e.target === dialog.current) onClose(); }}>
      <div>
        <div className="family-row">
          <h2 id="find-title">{title}</h2>
          <button onClick={onClose}>{t('close')}</button>
        </div>
        <div className="search-field">
          <Icon name="search" />
          <input type="search" value={query} aria-labelledby="find-title" spellCheck={false} autoComplete="off"
            placeholder={fr ? 'Nom ou année de naissance' : 'Name or birth year'}
            onChange={e => setQuery(e.target.value)}
            onKeyDown={e => {
              if (e.nativeEvent.isComposing) return;
              if (e.key === 'ArrowDown') {
                e.preventDefault();
                resultsBox.current?.querySelector('button')?.focus();
              }
              if (e.key === 'Enter' && results.length === 1 && !matching && (!details || data)) {
                e.preventDefault();
                choose(results[0].id);
              }
            }} />
        </div>
        {evidence && <button className="search-advanced" type="button" aria-expanded={details}
          onClick={() => { if (!details) evidence.load(); setDetails(!details); }}>
          {fr ? 'Autres noms, lieux et filtres' : 'Other names, places & filters'} <Icon name="down" />
        </button>}
        {details && evidence && !data && (evidence.error ?
          <p role="alert">{fr ? 'Détails indisponibles.' : 'Details unavailable.'} <button className="family-primary"
            onClick={evidence.load}>{fr ? 'Réessayer' : 'Retry'}</button></p> :
          <p role="status">{fr ? 'Chargement des détails…' : 'Loading details…'}</p>)}
        {data && <div className="finder-filters">
          <input aria-label={fr ? 'Lieu de l’événement personnel' : 'Personal event place'} value={place}
            placeholder={fr ? 'Lieu d’un événement' : 'Personal event place'} onChange={e => setPlace(e.target.value)} autoComplete="off" spellCheck={false} />
          <select aria-label={fr ? 'Filtrer les personnes' : 'Filter people'} value={filter} onChange={e => setFilter(e.target.value)}>
            <option value="">{fr ? 'Tout le monde' : 'All people'}</option>
            <option value="portraits">{fr ? 'Avec portrait' : 'With a portrait'}</option>
            <option value="date">{fr ? 'Année de naissance manquante' : 'No birth year'}</option>
            <option value="uncited">{fr ? 'Événement sans citation' : 'Uncited life event'}</option>
            <option value="empty">{fr ? 'Aucun événement personnel' : 'No life events'}</option>
          </select>
        </div>}
        {matching && <p role="status">{fr ? 'Recherche des localités…' : 'Matching places…'}</p>}
        {!matching && (!details || data) && query && <p className="search-count" role="status">
          {results.length > limit ? (fr ? 'Plus de ' : 'More than ') + limit :
            results.length} {fr ? (results.length === 1 ? 'résultat' : 'résultats') :
              results.length === 1 ? 'match' : 'matches'}
        </p>}
        <div className="family-results" ref={resultsBox} onKeyDown={event => {
          if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
          event.preventDefault();
          const rows = Array.from(event.currentTarget.querySelectorAll('button'));
          const i = rows.indexOf(event.target as HTMLButtonElement);
          if (i === 0 && event.key === 'ArrowUp') return dialog.current?.querySelector('input')?.focus();
          rows[i + (event.key === 'ArrowDown' ? 1 : -1)]?.focus();
        }}>
          {history.length > 0 && <><h3>{fr ? 'Consultés récemment' : 'Recent people'}</h3>{list(history)}
            <h3>{fr ? 'Toutes les personnes' : 'All people'}</h3></>}
          {(!details || data) && <>
            {!matching && !results.length && <div className="search-empty">
              <Icon name="search" />
              <strong>{fr ? 'Aucun résultat' : 'No matches'}</strong>
              <p>{place.trim() && data ? fr ? 'Essayez la localité seule ou le nom inscrit sur un événement personnel.' :
                'Try the town alone or the wording from a personal event.' :
                fr ? 'Essayez un nom de famille seul ou une année de naissance.' :
                'Try just a surname or a birth year.'}</p>
            </div>}
            {list(results.slice(0, limit))}
            {results.length > limit && <button onClick={() => setLimit(limit + 30)}>{fr ? 'Plus' : 'Show more'}</button>}
          </>}
        </div>
      </div>
    </dialog>
  );
}

export function Connection({ target, from: start, directory, recent, picking, setPicking, onFrom, onProfile, onUnion }: {
  target: string; from?: string; directory: Directory;
  recent: string[]; onFrom(id: string): void; onProfile(id: string): void; onUnion(id: string): void;
  picking: boolean; setPicking(open: boolean): void;
}) {
  const { people, families } = directory;
  const fr = useI18n().lang === 'fr';
  const path = useMemo(() => start ? connection(people, families, start, target) : [], [people, families, start, target]);
  const via = fr ? { parent: 'Parent', child: 'Enfant', partner: 'Partenaire' } :
    { parent: 'Parent', child: 'Child', partner: 'Partner' };
  const describe = (id: string) => [displayName(people.get(id)), shortDate(people.get(id)?.birthDate, fr)].filter(Boolean).join(' · ');
  return <div className="connection">
    <p>{fr ? 'Lien avec ' : 'Connection to '}<strong>{describe(target)}</strong></p>
    <button className="connection-from" onClick={() => setPicking(true)} aria-haspopup="dialog">
      <Icon name="search" />{start ? describe(start) : fr ? 'Choisir une autre personne' : 'Choose another person'}
      {start && <small>{fr ? 'Modifier' : 'Change'}</small>}
    </button>
    {picking && <Finder connecting directory={directory} recent={recent} onClose={() => setPicking(false)} onChoose={onFrom} />}
    {start && !path.length && <p role="status">{fr ? 'Aucun lien enregistré entre ces personnes.' : 'No recorded path connects these people.'}</p>}
    {path.length === 1 && <p>{fr ? 'Vous avez choisi la même personne.' : 'You chose the same person.'}</p>}
    {path.length > 1 && <>
      <p>{fr ? 'Un chemin parmi les liens enregistrés. Chaque étape décrit la personne suivante.' :
        'One path through the recorded family. Each step describes the next person.'}</p>
      <ol>{path.map(step => <li key={step.id}>
        {step.via && <button className="connection-link" onClick={() => onUnion(step.union!)}>
          <strong>{via[step.via]}</strong> {fr ? 'Voir le lien' : 'View family record'}
        </button>}
        <button className="connection-person" onClick={() => onProfile(step.id)}>
          <Portrait person={people.get(step.id)!} />
          <span>{describe(step.id)}</span>
        </button>
      </li>)}</ol>
    </>}
  </div>;
}
