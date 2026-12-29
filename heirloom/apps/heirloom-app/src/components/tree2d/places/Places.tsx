/* Heirloom Family, 2026-12-28. AGPL-3.0-only. */
import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import { displayName, enumLabel } from '../../../lib/genealogy';
import { useI18n } from '../../../lib/i18n';
import { MapLookup } from '../../tree-edit/MapLookup';
import type { TreePerson, TreeUnion } from '../layout';
import { year, type FamilyIndex } from '../directory';
import type { EvidenceAccess, ResearchData } from '../research';
import PlacesMap, { type Position } from './Map';
import { branch, defaults, groupEvents, indexEvents, useAtlas, type Filters } from './records';
import './places.css';

export type PlaceCamera = {
  filters: Filters;
  profileScope: boolean;
  regional: boolean;
  search: string;
  list: boolean;
  unplaced: boolean;
  cluster: string[] | null;
  open: string | null;
  position: Position | null;
  shown: number;
  top: number;
  returnTo?: string;
};
type Props = {
  dialog: 'filters' | 'about' | null;
  setDialog(value: 'filters' | 'about' | null): void;
  people: Map<string, TreePerson>;
  unions: TreeUnion[];
  families: FamilyIndex;
  focusId: string;
  selectedId: string | null;
  onSelect(id: string | null): void;
  onProfile(id: string, eventId?: string): void;
  onUnion(id: string, eventId?: string): void;
  evidence: EvidenceAccess;
  cameraRef: { current: PlaceCamera | null };
  setPlaceDrill(next: PlaceCamera, back?: boolean): void;
  forPerson?: string;
};
const chunk = 30;

// Leaving a private profile restores the default before showing a wider
// scope. Its event type may only have existed in the private records.
function availableFilter(filters: Filters, records: ReturnType<typeof indexEvents>) {
  const types = filters.includeAll ? records.allTypes : records.types;
  return filters.type && !types.includes(filters.type) ? { ...filters, type: '' } : filters;
}

function icons(name: 'filters' | 'pin' | 'list' | 'map' | 'search' | 'back' | 'chevron' | 'clear') {
  const lines = {
    filters: 'M3 7h4m4 0h10M3 17h10m4 0h4M7 5h4v4H7zM13 15h4v4h-4z',
    pin: 'M19 10c0 5-7 11-7 11s-7-6-7-11a7 7 0 1 1 14 0ZM15 10a3 3 0 1 1-6 0 3 3 0 0 1 6 0Z',
    list: 'M4 6h1m4 0h11M4 12h1m4 0h11M4 18h1m4 0h11',
    map: 'M3 6l6-3 6 3 6-3v15l-6 3-6-3-6 3ZM9 3v15m6-12v15',
    search: 'M17 10a7 7 0 1 1-14 0 7 7 0 1 1 14 0Zm-2 5 6 6',
    back: 'M20 12H4m7-7-7 7 7 7',
    chevron: 'm9 6 6 6-6 6',
    clear: 'M6 6l12 12M18 6 6 18',
  };
  return <svg aria-hidden="true" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor"
    strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d={lines[name]} /></svg>;
}

export default function Places(props: Props) {
  const fr = useI18n().lang === 'fr';
  if (!props.evidence.data) return props.evidence.error
    ? <div className="atlas-message" role="alert">
        {fr ? 'Impossible de charger les événements.' : 'Could not load events.'}
        <button type="button" onClick={props.evidence.load}>{fr ? 'Réessayer' : 'Retry'}</button>
      </div>
    : <div className="atlas-message" role="status">{fr ? 'Chargement des événements…' : 'Loading events…'}</div>;
  return <Explorer {...props} data={props.evidence.data} />;
}

function Explorer({ people, unions, families, focusId, selectedId, onSelect, onProfile, onUnion, cameraRef, dialog, setDialog,
  forPerson, setPlaceDrill, data }: Props & { data: ResearchData }) {
  const { lang } = useI18n();
  const fr = lang === 'fr';
  const anchor = forPerson && people.has(forPerson) ? forPerson : focusId;
  const name = (id: string) => displayName(people.get(id)) || (fr ? 'Sans nom' : 'Unnamed person');
  const personLabel = (id: string) => {
    const person = people.get(id);
    return [name(id), person && year(person)].filter(Boolean).join(' · ');
  };
  const count = (n: number) => n.toLocaleString(fr ? 'fr-CA' : 'en-CA');
  const events = (n: number) => count(n) + (fr ? n === 1 ? ' événement' : ' événements' : n === 1 ? ' event' : ' events');
  const filters = useRef<HTMLDialogElement>(null);
  const filterButton = useRef<HTMLButtonElement>(null);
  const about = useRef<HTMLDialogElement>(null);
  const results = useRef<HTMLDivElement>(null);
  const search = useRef<HTMLInputElement>(null);
  const title = useRef<HTMLHeadingElement>(null);
  const previous = useRef(cameraRef.current?.returnTo);
  const button = useRef<HTMLButtonElement>(null);
  const pendingFocus = useRef(!!cameraRef.current?.list && !dialog);
  const [draft, setDraft] = useState(defaults);
  const [state, setState] = useState<PlaceCamera>(() => cameraRef.current ?? {
    filters: forPerson ? { ...defaults, scope: 'person' } : defaults, search: '',
    profileScope: !!forPerson && selectedId === forPerson,
    list: false, regional: false, unplaced: false, cluster: null, open: null, position: null, shown: chunk, top: 0,
  });
  const [version, setVersion] = useState(0);
  const records = useMemo(() => indexEvents(data, people, unions, lang), [data, people, unions, lang]);
  const { atlas, retryMap } = useAtlas(data, records.places, true);
  const filter = useMemo(() => availableFilter(state.filters, records), [state.filters, records]);
  const eventTypes = dialog === 'filters' && draft.includeAll ? records.allTypes : records.types;
  useLayoutEffect(() => {
    if (!dialog) return;
    const target = dialog === 'filters' ? filters.current : about.current;
    if (dialog === 'filters') setDraft(filter);
    target?.showModal();
    return () => target?.close();
  }, [dialog]);
  const scopes = [
    ['all', fr ? 'Arbre entier' : 'Entire tree'],
    ['person', personLabel(anchor)],
    ['ancestors', (fr ? 'Ancêtres de ' : 'Ancestors of ') + personLabel(anchor)],
    ['descendants', (fr ? 'Descendants de ' : 'Descendants of ') + personLabel(anchor)],
    ...Array.from(new Set(families.parentGroups(anchor).flatMap(u => u.partnerIds))).filter(id => people.has(id)).map(id =>
      ['line:' + id, fr ? 'Branche de ' + personLabel(id) : personLabel(id) + ' branch']),
  ];
  const ids = useMemo(() => branch(filter.scope, anchor, families, unions), [filter.scope, anchor, families, unions]);
  const matches = useMemo(() => groupEvents(records.entries, ids, filter, state.search, atlas?.resolutions,
    state.regional), [records, ids, filter, state.search, atlas, state.regional]);
  const selected = state.open ? matches.groups.get(state.open) : undefined;
  const hasVariants = !!selected?.entries.some(item => item.place !== selected.place);
  const showOriginals = selected?.level || hasVariants;
  const region = useMemo(() => {
    if (!state.cluster || !atlas) return null;
    const allowed = new Set(state.cluster);
    const filtered = matches.mapped.filter(g => allowed.has(g.id));
    return filtered.length ? filtered : null;
  }, [state.cluster, matches, atlas]);
  const subtotal = selected?.entries.length ?? region?.reduce((sum, group) => sum + group.entries.length, 0) ?? matches.count;
  const unplaced = !!atlas && !region && !!matches.unplaced.length && (state.unplaced || !matches.mapped.length);
  const visible = !atlas ? matches.all : region ?? (unplaced ? matches.unplaced : matches.mapped);
  const chart = useMemo(() => selected?.match ? [selected] : region ?? matches.mapped, [selected, region, matches]);
  const items = selected ? selected.entries : visible;
  const period = filter.start || filter.end ? (filter.start || '…') + '–' + (filter.end || '…') : '';
  const sourceLabel = (key: Filters['evidence']) => key === 'all' ? fr ? 'Toutes les sources' : 'Any citation status'
    : key === 'cited' ? fr ? 'Avec citation' : 'With citations' : fr ? 'Sans citation' : 'Without citations';
  const linked = state.profileScope && selectedId === forPerson;
  const active = [
    filter.scope === 'person' ? (fr ? 'Événements de ' : 'Events for ') + personLabel(anchor)
      : filter.scope !== 'all' && scopes.find(s => s[0] === filter.scope)?.[1],
    filter.type && enumLabel('eventType', filter.type, lang), period,
    filter.evidence !== 'all' && sourceLabel(filter.evidence),
    filter.includeAll && (fr ? 'Profils récents inclus' : 'Recent profiles included'),
  ].filter(Boolean).join(' · ');
  const invalid = !!draft.start && !!draft.end && +draft.start > +draft.end;
  const empty = !matches.count;
  const busy = atlas === undefined && records.places.length > 0;
  const singleList = !busy && (!atlas || !matches.mapped.length || (!!selected && !selected.match));
  const showList = singleList || state.list || unplaced;
  const back = selected && region ? fr ? 'Groupe de lieux' : 'Place group' : fr ? 'Tous les lieux' : 'All places';
  const modeLabel = fr ? 'Regrouper les lieux' : 'Map grouping';
  const localities = fr ? 'Localités' : 'Localities';
  const regions = fr ? 'Régions' : 'Regions';

  useLayoutEffect(() => {
    cameraRef.current ??= state;
    if (results.current) results.current.scrollTop = cameraRef.current.top;
    if (previous.current && !busy) {
      const target = previous.current === 'filters' ? filterButton.current
        : button.current?.getClientRects().length ? button.current
        : results.current?.closest('.atlas')?.querySelector<HTMLElement>('.atlas-map') ?? title.current;
      if (!dialog && !document.querySelector('.family-drawer')) target?.focus({ preventScroll: true });
      if (previous.current === 'filters') remember({ returnTo: undefined });
      previous.current = undefined;
    } else if (pendingFocus.current) title.current?.focus({ preventScroll: true });
    pendingFocus.current = false;
  }, [atlas, state, cameraRef]);
  function remember(patch: Partial<PlaceCamera>) {
    cameraRef.current = { ...cameraRef.current ?? state, ...patch };
  }
  function change(patch: Partial<PlaceCamera>, resetMap = false, focusTitle = false) {
    const current = cameraRef.current ?? state;
    const next = { ...current, ...patch, returnTo: undefined };
    if (resetMap) {
      next.position = null;
      next.top = 0;
      next.shown = chunk;
      setVersion(n => n + 1);
    }
    pendingFocus.current = focusTitle;
    cameraRef.current = next;
    setState(next);
  }
  function apply(next: Filters, search = state.search) {
    change({ filters: next, search, cluster: null, open: null, unplaced: false,
      profileScope: state.profileScope && next.scope === 'person' }, true);
  }
  function regroup(regional: boolean) {
    if (state.regional !== regional) change({ regional, cluster: null, open: null, unplaced: false }, true);
  }
  function drill(next: Partial<PlaceCamera>, back = false, returnTo?: string) {
    if (returnTo) remember({ returnTo });
    setPlaceDrill({ ...cameraRef.current ?? state, ...next, position: null, top: 0, returnTo: undefined, shown: chunk }, back);
  }
  function choose(places: string[], listRow = false) {
    if (places.length === 1) {
      if (selected?.id === places[0]) change({ list: true }, false, true);
      else drill({ open: places[0], list: true }, false, listRow ? places[0] : 'map');
    } else {
      const positions = new Set(places.map(p => {
        const point = matches.groups.get(p)?.match;
        return point && point.x + ',' + point.y;
      }));
      const list = positions.size === 1 || region?.length === places.length;
      if (region?.length === places.length) change({ list: true }, false, true);
      else drill({ cluster: places, open: null, unplaced: false, list }, false, 'map');
    }
  }
  function leave() {
    drill({ cluster: selected ? state.cluster : null, open: null, list: true }, true);
  }
  function edit() { setDialog('filters'); }
  function close() { setDialog(null); }
  function reset() { apply(defaults, ''); filterButton.current?.focus({ preventScroll: true }); }
  function showTree() { remember({ returnTo: 'filters' }); onSelect(null); }
  function emptyMessage() {
    const query = !!state.search.trim();
    const refined = query || filter.type || period || filter.evidence !== 'all';
    const review = <button type="button" onClick={edit} aria-haspopup="dialog">
      {icons('filters')}{fr ? 'Afficher les filtres' : 'Review filters'}
    </button>;
    let heading, detail, action;
    if (!matches.hasPlaces) {
      heading = fr ? 'Aucun lieu enregistré' : 'No event places recorded';
      detail = fr ? 'La carte utilise les lieux des événements de vie. Une adresse sous Contact ne suffit pas.'
        : 'Places uses the location saved on each life event. Addresses under Contact stay off the map.';
      if (filter.scope === 'person') {
        action = <button type="button" onClick={() => onProfile(anchor)}>{fr ? 'Voir la fiche' : 'View profile'}</button>;
      } else if (filter.scope !== 'all') action = review;
    } else if (!refined && matches.privateInScope) {
      heading = fr ? 'Lieux masqués par confidentialité' : 'Places hidden for privacy';
      detail = fr ? 'Ces événements peuvent concerner des personnes en vie. Dans Filtres, cochez « Inclure les personnes possiblement en vie » puis choisissez Appliquer.'
        : 'Someone involved in these events may still be living. In Filters, select “Include people who may be living” and apply your changes.';
      action = review;
    } else {
      heading = fr ? 'Aucun événement correspondant' : 'No matching events';
      detail = query ? (fr ? 'Essayez un autre nom ou lieu, ou modifiez les filtres.'
        : 'Try another name or place, or change the filters.')
        : (fr ? 'Modifiez les filtres pour élargir la recherche.' : 'Adjust the filters to include more events.');
      action = query ? <button type="button" onClick={() => { apply(filter, ''); search.current?.focus(); }}>
        {fr ? 'Effacer la recherche' : 'Clear search'}
      </button> : review;
    }
    return <div className="atlas-message atlas-empty">
      <div role="status"><strong>{heading}</strong><p>{detail}</p></div>
      {action}
    </div>;
  }

  return (
    <section className="atlas" aria-label={fr ? 'Lieux des événements' : 'Event places'}>
      <div className="atlas-layout" data-list={showList || undefined} data-only={singleList || undefined}>
        <div className="atlas-tools">
          <div className="atlas-mode" role="group" aria-label={modeLabel}>
            <button type="button" aria-pressed={!state.regional} onClick={() => regroup(false)}>{localities}</button>
            <button type="button" aria-pressed={state.regional} onClick={() => regroup(true)}>{regions}</button>
          </div>
          <select className="atlas-mode-select" aria-label={modeLabel} value={state.regional ? 'regions' : 'localities'}
            onChange={e => regroup(e.target.value === 'regions')}>
            <option value="localities">{localities}</option>
            <option value="regions">{regions}</option>
          </select>
          <label className="atlas-search">
            {icons('search')}
            <input ref={search} type="search" placeholder={fr ? 'Chercher' : 'Search'} autoComplete="off" spellCheck={false}
              aria-label={fr ? 'Rechercher un lieu ou une personne' : 'Search by place or person'}
              value={state.search} onChange={e => apply(filter, e.target.value)} />
          </label>
          <button type="button" ref={filterButton} className="atlas-action atlas-filter" data-active={!!active || undefined}
            onClick={edit} aria-haspopup="dialog" aria-label={fr ? 'Filtres' : 'Filters'}>
            {icons('filters')}<span>{fr ? 'Filtres' : 'Filters'}</span>
          </button>
          {!singleList && <button type="button" className="atlas-action atlas-switch" onClick={() =>
              change({ list: !showList, unplaced: false })}>
            {icons(showList ? 'map' : 'list')}
            {showList ? fr ? 'Carte' : 'Map' : fr ? 'Liste' : 'List'}
          </button>}
          {active && <div className="atlas-active">
            <button type="button" onClick={edit} aria-haspopup="dialog">{active}</button>
            {linked ? <button type="button" onClick={showTree}
              aria-description={fr ? 'Rétablit la confidentialité par défaut et conserve les filtres applicables.'
                : 'Restores the privacy default and keeps applicable filters.'}>
              {fr ? 'Arbre entier' : 'Show entire tree'}
            </button> : <button type="button" onClick={reset}>{fr ? 'Tout effacer' : 'Clear all'}</button>}
          </div>}
          <div className="atlas-summary">
            <span aria-live="polite">{empty ? '' : events(matches.count) + (subtotal < matches.count ? fr ? ' au total' : ' total' : '')}</span>
            {!empty && matches.privateInScope && <button type="button" onClick={edit} aria-haspopup="dialog">
              {fr ? 'Profils historiques' : 'Historical profiles'}
            </button>}
          </div>
        </div>
        <div className="atlas-content">
          {!singleList && <div className="atlas-pane">
            {busy ? <div role="status" className="atlas-message">{fr ? 'Repérage des lieux…' : 'Matching places on this device…'}</div>
              : atlas?.basemap && chart.length ? <PlacesMap key={version} base={atlas.basemap} groups={chart} regional={state.regional}
                  focus={selected?.id ?? null}
                  initial={state.position} onMove={position => remember({ position })}
                  onChoose={choose} onInfo={() => setDialog('about')}
                  onReset={region || selected ? () => drill({ cluster: null, open: null, list: false, unplaced: false }, true) : undefined} /> : emptyMessage()}
          </div>}
          <section className="atlas-results" aria-busy={busy} aria-label={fr ? 'Liste des lieux' : 'Places list'}>
            <div ref={results} className="atlas-scroll" onScroll={e => remember({ top: e.currentTarget.scrollTop })}>
              <div className="atlas-scroll-head">
                {atlas === null && <div className="atlas-note" role="alert">
                  <span>{fr ? 'La carte est indisponible. La liste reste accessible.' : 'Map unavailable. You can still browse the list.'}</span>
                  <button type="button" onClick={retryMap}>{fr ? 'Réessayer' : 'Retry map'}</button>
                </div>}
                {selected || region ? (
                  <button type="button" className="atlas-back" onClick={leave}>{icons('back')}{back}</button>
                ) : atlas && matches.count > 0 ? (
                  <div className="atlas-tabs" role="group" aria-label={fr ? 'Localisation' : 'Location matching'}>
                    <button type="button" disabled={!matches.mapped.length} aria-pressed={!unplaced}
                      onClick={() => change({ unplaced: false, list: true, shown: chunk, top: 0 })}>
                      {fr ? 'Carte' : 'Mapped'} <span>{count(matches.mapped.length)}</span>
                    </button>
                    <button type="button" disabled={!matches.unplaced.length} aria-pressed={unplaced}
                      onClick={() => change({ unplaced: true, list: true, shown: chunk, top: 0 })}>
                      {fr ? 'Non situés' : 'Unplaced'} <span>{count(matches.unplaced.length)}</span>
                    </button>
                  </div>
                ) : null}
              </div>
              <h2 tabIndex={-1} ref={title} className={!selected && !region ? 'sr-only' : undefined}>
                {selected ? selected.level ? selected.place
                  : <MapLookup value={selected.place} locality={hasVariants && selected.kind === 'locality'}
                      address={selected.kind === 'address'} />
                  : region ? fr ? 'Groupe de lieux' : 'Place group' : fr ? 'Lieux' : 'Places'}
              </h2>
              {selected ? (
                <div className="atlas-location">
                  {events(selected.entries.length)} · {!atlas ? fr ? 'Lieu enregistré' : 'Recorded place'
                    : selected.level === 'country' ? fr ? 'Pays seulement' : 'Country only'
                    : selected.match?.area ? fr ? 'Région approximative' : 'Approximate region'
                    : selected.match ? fr ? 'Localité approximative' : 'Approximate locality'
                    : selected.kind === 'area' ? fr ? 'Territoire connu, sans repère précis' : 'Known area · No precise point'
                    : selected.kind === 'address' ? fr ? 'Adresse non située' : 'Unplaced address'
                    : fr ? 'Lieu non situé' : 'Unplaced'}
                  {hasVariants && !selected.level && <p>{fr ? 'Chaque événement conserve le lieu inscrit dans le dossier.'
                    : 'Each event shows its place as recorded.'}</p>}
                </div>
              ) : unplaced && !empty ? (
                <button type="button" className="atlas-explain" onClick={() => setDialog('about')}>
                  {state.regional
                    ? (fr ? 'Aucune région certaine. En savoir plus' : 'No clear region. Learn why')
                    : (fr ? 'Lieu incertain. Essayez les régions ou apprenez-en plus.' : 'No clear local match. Try Regions or learn why.')}
                </button>
              ) : null}
              {busy ? <div className="atlas-message">{fr ? 'Préparation de la liste…' : 'Preparing the list…'}</div>
                : !items.length ? emptyMessage() : selected ? (
                <ol className="atlas-timeline">
                  {selected.entries.slice(0, state.shown).map(item => (
                    <li key={item.event.id}>
                      <strong>{enumLabel('eventType', item.event.type, lang)}</strong>
                      <span>{item.event.dateValue || (fr ? 'Date inconnue' : 'Date unknown')}</span>
                      {showOriginals && <span className="atlas-original">
                        <MapLookup value={item.event.place ?? item.place} address={atlas?.resolutions.get(item.place)?.kind === 'address'} />
                      </span>}
                      <div className="atlas-names">
                        {item.people.filter(id => people.has(id)).map(id => (
                          <button type="button" key={id} aria-pressed={selectedId === id} onClick={() => onSelect(selectedId === id ? null : id)}>
                            {personLabel(id)}
                          </button>
                        ))}
                      </div>
                      <div className="atlas-record">
                        <small>{item.event.citations.length === 1 ? '1 citation' : count(item.event.citations.length) + ' citations'}</small>
                        <button type="button" aria-description={[enumLabel('eventType', item.event.type, lang), item.event.dateValue,
                          ...item.people.map(name)].filter(Boolean).join(' · ')}
                          onClick={() => item.union ? onUnion(item.union, item.event.id) : onProfile(item.people[0], item.event.id)}>
                          {fr ? 'Voir l’événement' : 'Open event'}{icons('chevron')}
                        </button>
                      </div>
                    </li>
                  ))}
                </ol>
              ) : (
                <ol className="atlas-list">
                  {visible.slice(0, state.shown).map(group => {
                    const [local, ...rest] = group.place.split(',');
                    return <li key={group.id}>
                      <button type="button" ref={previous.current === group.id ? button : undefined}
                        onClick={() => choose([group.id], true)}>
                        <span className="atlas-word">
                          <strong>{local.trim() || group.place}</strong>
                          {local.trim() && !!rest.length && <small>{rest.join(',').trim()}</small>}
                          {group.level === 'country' && <small>{fr ? 'Pays seulement' : 'Country only'}</small>}
                          {!state.regional && group.level === 'region' && <small>{fr ? 'Région seulement' : 'Area only'}</small>}
                          {!group.level && group.kind === 'address' && <small>{fr ? 'Adresse' : 'Address'}</small>}
                        </span>
                        <span className="atlas-count">{events(group.entries.length)}</span>{icons('chevron')}
                      </button>
                    </li>;
                  })}
                </ol>
              )}
              {!busy && items.length > state.shown && <button type="button" className="atlas-more"
                onClick={() => change({ shown: state.shown + chunk })}>
                {fr ? 'Afficher la suite' : 'Show more'} · {count(items.length - state.shown)}
              </button>}
            </div>
          </section>
        </div>
      </div>
      <dialog className="atlas-dialog" ref={filters} aria-labelledby="atlas-filter-title" onCancel={close}
        onClose={e => {
          // Applying a filter can remove the empty-state button that opened
          // the dialog. Restore focus after native dialog handling finishes.
          const focus = document.activeElement;
          if (!e.currentTarget.open && (focus === document.body || e.currentTarget.contains(focus)))
            filterButton.current?.focus({ preventScroll: true });
        }}>
        <form onSubmit={event => {
          event.preventDefault();
          if (!invalid) { apply(draft); close(); }
        }}>
          <header><h2 id="atlas-filter-title">{fr ? 'Filtrer les lieux' : 'Filter places'}</h2>
            <button type="button" aria-label={fr ? 'Fermer' : 'Close'} onClick={close}>{icons('clear')}</button>
          </header>
          <label>{fr ? 'Personnes' : 'People'}
            <select value={draft.scope} onChange={e => setDraft({ ...draft, scope: e.target.value })}>
              {scopes.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
            </select>
          </label>
          <label>{fr ? 'Événement' : 'Event'}
            <select value={draft.type} onChange={e => setDraft({ ...draft, type: e.target.value })}>
              <option value="">{fr ? 'Tous les événements' : 'All events'}</option>
              {eventTypes.map(type => <option key={type} value={type}>{enumLabel('eventType', type, lang)}</option>)}
            </select>
          </label>
          <div className="atlas-years">
            <label>{fr ? 'Année de début' : 'From year'}
              <input type="text" inputMode="numeric" autoComplete="off" pattern="[0-9]{1,4}" maxLength={4}
                placeholder={fr ? 'Début' : 'Earliest'} aria-invalid={invalid} value={draft.start}
                onChange={e => setDraft({ ...draft, start: e.target.value })} />
            </label>
            <label>{fr ? 'Année de fin' : 'To year'}
              <input type="text" inputMode="numeric" autoComplete="off" pattern="[0-9]{1,4}" maxLength={4}
                placeholder={fr ? 'Fin' : 'Latest'} aria-invalid={invalid} value={draft.end}
                onChange={e => setDraft({ ...draft, end: e.target.value })} />
            </label>
          </div>
          {invalid && <p role="alert">{fr ? 'La fin précède le début.' : 'The end year is earlier than the start year.'}</p>}
          <label>{fr ? 'Sources' : 'Evidence'}
            <select value={draft.evidence} onChange={e => setDraft({ ...draft, evidence: e.target.value as Filters['evidence'] })}>
              {(['all', 'cited', 'uncited'] as const).map(value => <option key={value} value={value}>{sourceLabel(value)}</option>)}
            </select>
          </label>
          <label className="atlas-private">
            <input type="checkbox" checked={draft.includeAll}
              onChange={e => setDraft(availableFilter({ ...draft, includeAll: e.target.checked }, records))} />
            {fr ? 'Inclure les personnes possiblement en vie' : 'Include people who may be living'}
          </label>
          <p>{fr ? 'Par défaut, seuls les profils avec un décès enregistré ou une naissance datant de plus de 120 ans sont affichés. Pour une union, chaque partenaire doit remplir cette condition.'
            : 'By default, only people with a recorded death or a birth more than 120 years ago are shown. For a shared event, every partner must qualify.'}</p>
          <footer>
            <button type="button" onClick={() => setDraft(defaults)}>{fr ? 'Réinitialiser' : 'Reset'}</button>
            <button className="atlas-primary" type="submit" disabled={invalid}>{fr ? 'Appliquer' : 'Apply filters'}</button>
          </footer>
        </form>
      </dialog>
      <dialog className="atlas-dialog" ref={about} aria-labelledby="atlas-info-title" onCancel={close}>
        <header><h2 id="atlas-info-title">{fr ? 'À propos des lieux' : 'About these places'}</h2>
          <button type="button" aria-label={fr ? 'Fermer' : 'Close'} onClick={close}>{icons('clear')}</button>
        </header>
        <p>{fr ? 'Les nombres indiquent les événements. Choisissez un groupe pour agrandir la carte ou un lieu pour lire les événements.'
          : 'Numbers count events. Choose a group to zoom in or a place to read its events.'}</p>
        <p>{fr ? 'Les positions indiquent une localité ou une région approximative sur une carte actuelle. Elles ne précisent ni l’adresse ni le trajet.'
          : 'Points show approximate localities or regions on modern boundaries. They do not identify addresses or journeys.'}</p>
        <p>{fr ? 'Localités réunit les variantes qui désignent la même localité. Régions regroupe les événements par territoire ou pays identifiable. Recherchez la localité ou les mots du lieu enregistré.'
          : 'Localities groups different names for the same town. Regions groups events by an identifiable area or country. Search for the town or the words recorded on an event.'}</p>
        <p>{fr ? 'Consultez le lieu d’origine sous chaque événement. Pour une adresse précise, choisissez l’adresse de l’événement.'
          : 'Open a place to see the original wording. For a street address, choose the address on the event.'}</p>
        <p>{fr ? 'Les lieux incomplets ou ambigus restent dans la liste. Le repérage se fait sur cet appareil. Seul le bouton « Ouvrir dans Google Maps » envoie le lieu affiché à Google.'
          : 'Incomplete or ambiguous places stay on the list. Matching happens on this device. Only “Open in Google Maps” sends the displayed place to Google.'}</p>
        <p>{fr ? 'Les périodes se basent sur les années indiquées. Les événements sans année sont exclus par un filtre de dates.'
          : 'Date filters use the recorded years, including approximate years, and omit events without a year.'}</p>
        <details className="atlas-sources">
          <summary>{fr ? 'Sources de la carte et des lieux' : 'Map and place sources'}</summary>
          <p>{fr ? 'Carte adaptée de Natural Earth. Lieux adaptés de GeoNames.' : 'Map adapted from Natural Earth. Places adapted from GeoNames.'}
            {' '}<a href="https://www.geonames.org/" rel="noopener noreferrer" target="_blank">GeoNames</a>
            {' · '}<a href="https://creativecommons.org/licenses/by/4.0/" rel="noopener noreferrer" target="_blank">CC BY 4.0</a>
          </p>
          <p>{fr ? 'Ressources naturelles Canada. Contient de l’information visée par la Licence du gouvernement ouvert – Canada.'
            : 'Natural Resources Canada. Contains information licensed under the Open Government Licence – Canada.'}</p>
          <p>{fr ? 'Subdivisions de comté tirées du répertoire géographique 2025 du Bureau du recensement des États-Unis.'
            : 'County subdivisions from the 2025 U.S. Census Bureau Gazetteer.'}</p>
          <p lang="en">Source: Office for National Statistics licensed under the Open Government Licence v.3.0.
            {' '}Contains OS data © Crown copyright and database right 2024. Historic County Borders Project.</p>
        </details>
      </dialog>
    </section>
  );
}
