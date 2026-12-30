/* Heritage. AGPL-3.0-only. */
import { exportCsv } from '../../../lib/csv';
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { displayName, enumLabel } from '../../../lib/genealogy';
import { useI18n } from '../../../lib/i18n';
import { Icon } from '../../Header';
import { sidebarBirthDate } from '../PersonCard';
import type { FamilyIndex } from '../directory';
import type { TreePerson, TreeUnion } from '../layout';
import { branch, words } from '../places/records';
import type { EvidenceAccess, ResearchEvent } from '../research';
import { intervals, overlaps, period, type Period } from './years';
import './timeline.css';

const defaults = { scope: 'all', query: '', from: '', to: '', evidence: 'all', undated: false };
type Filters = typeof defaults;
type Entry = {
  id: string; union: boolean; people: string[]; event: ResearchEvent;
  name: string; label: string; period: Period; search: string;
};
export type TimelineVisit = {
  returnTo?: { filters: Filters; page: number; event: string; top: number };
};
type Props = {
  person: TreePerson; people: Map<string, TreePerson>; families: FamilyIndex; unions: TreeUnion[];
  evidence: EvidenceAccess; visit: TimelineVisit; onClose(): void;
  onProfile(person: string, event: string): void; onUnion(union: string, event: string): void;
};

const pageSize = 30;
export default function Timeline({ person, people, families, unions, evidence, visit, onClose, onProfile, onUnion }: Props) {
  const { lang, t } = useI18n();
  const fr = lang === 'fr';
  const { data, load } = evidence;
  const [saved] = useState(visit.returnTo);
  const [filters, setFilters] = useState(saved?.filters ?? defaults);
  const [page, setPage] = useState(saved?.page ?? 0);
  const { scope, query, from, to, undated } = filters;
  const dialog = useRef<HTMLDialogElement>(null);
  const close = useRef<HTMLButtonElement>(null);
  const content = useRef<HTMLDivElement>(null);
  const summary = useRef<HTMLDivElement>(null);
  const selected = useRef<HTMLButtonElement>(null);
  const restored = useRef(false);
  const [columns, setColumns] = useState(8);
  useEffect(() => { load(); }, [load]);
  useLayoutEffect(() => {
    const el = dialog.current!;
    el.showModal();
    close.current!.focus();
    const observer = new ResizeObserver(([entry]) => {
      // Keep a full range legible on one line, including at phone widths.
      setColumns(Math.max(2, Math.min(8, Math.floor((entry.contentRect.width - 24) / 88))));
    });
    observer.observe(content.current!);
    return () => { observer.disconnect(); el.close(); };
  }, []);
  useLayoutEffect(() => {
    if (!data || !saved || restored.current) return;
    restored.current = true;
    content.current!.scrollTop = saved.top;
    selected.current?.focus({ preventScroll: true });
  }, [saved, data]);

  const unnamed = fr ? 'Personne sans nom' : 'Unnamed person';
  const anchor = displayName(person) || unnamed;
  const all = useMemo(() => {
    const rows: Entry[] = [];
    if (!data) return rows;
    function add(id: string, ids: string[], events: ResearchEvent[], union: boolean) {
      if (!events.length) return;
      const name = ids.map(pid => displayName(people.get(pid)) || unnamed).join(' & ') ||
        (fr ? 'Union sans partenaire' : 'Union without partners');
      for (const event of events) {
        const label = enumLabel('eventType', event.type, lang);
        rows.push({ id, union, people: ids, event, name, label, period: period(event.dateValue),
          search: words([name, label, event.place, event.dateValue].join(' ')) });
      }
    }
    for (const owner of data.people.values()) if (people.has(owner.id)) add(owner.id, [owner.id], owner.events, false);
    for (const group of unions) {
      const facts = data.unions.get(group.id);
      if (facts) add(group.id, group.partnerIds, facts.events, true);
    }
    return rows.sort((a, b) => (a.period?.order ?? Infinity) - (b.period?.order ?? Infinity));
  }, [people, unions, data, lang, unnamed]);
  const ids = useMemo(() => branch(scope, person.id, families, unions), [scope, person.id, families, unions]);
  const invalid = !!((from && !+from) || (to && !+to) || (from && to && +from > +to));
  const { rows, periods, missing, spans } = useMemo(() => {
    const tokens = words(query).split(' ').filter(Boolean);
    let missing = 0;
    const rows = all.filter(row => {
      if (ids && !row.people.some(id => ids.has(id))) return false;
      if (filters.evidence !== 'all' && (filters.evidence === 'cited') !== !!row.event.citations.length) return false;
      if (!tokens.every(token => row.search.includes(token))) return false;
      if (!row.period) missing++;
      return undated ? !row.period : !invalid && overlaps(row.period, from, to);
    });
    const periods = intervals(rows, from, to, columns);
    const spans = periods.length > 1 && rows.some(row => row.period && row.period.from !== row.period.to);
    return { rows, periods, missing, spans };
  }, [all, ids, filters.evidence, from, to, invalid, query, undated, columns]);
  function download() {
    exportCsv(fr ? 'chronologie.csv' : 'timeline.csv', [
      fr ? ['Date inscrite', 'Personnes', 'Événement', 'Lieu', 'Citations', 'Fiche', 'Identifiant de l’événement']
        : ['Recorded date', 'People', 'Event', 'Place', 'Citations', 'Record ID', 'Event ID'],
      ...rows.map(({ event, id, name, label }) => [
        event.dateValue ?? '', name, label, event.place ?? '', event.citations.length, id, event.id,
      ]),
    ]);
  }
  const max = Math.max(...periods.map(p => p.count), 1);
  const number = Math.min(page, Math.max(0, Math.ceil(rows.length / pageSize) - 1));
  const visible = rows.slice(number * pageSize, (number + 1) * pageSize);
  function change(patch: Partial<Filters>) {
    setPage(0);
    setFilters(current => ({ ...current, ...patch }));
  }
  function navigate(next: number) {
    setPage(next);
    summary.current!.focus({ preventScroll: true });
    summary.current!.scrollIntoView({ block: 'start' });
  }
  const count = (n: number) => n.toLocaleString(lang) + (fr ? ' événement' : ' event') + (n === 1 ? '' : 's');
  const clear = () => { close.current!.focus(); change(defaults); content.current!.scrollTop = 0; };
  const allYears = fr ? 'Toutes les années' : 'All years';
  const filtered = from || to || undated;
  const search = fr ? 'Nom, lieu ou événement' : 'Name, place or event';
  return <dialog className="family-timeline" ref={dialog} aria-labelledby="timeline-title"
    onCancel={e => { e.preventDefault(); onClose(); }} onClick={e => { if (e.target === dialog.current) onClose(); }}>
    <div className="timeline-shell">
      <header>
        <h2 id="timeline-title"><Icon name="timeline" />{fr ? 'Chronologie' : 'Timeline'}</h2>
        <button type="button" onClick={clear}>{fr ? 'Réinitialiser' : 'Reset'}</button>
        <button type="button" ref={close} onClick={onClose} aria-label={t('close')}><Icon name="close" /></button>
      </header>
      <div className="timeline-content" ref={content}>
        <div className="timeline-filters">
          <select aria-label={fr ? 'Branche' : 'Branch'} value={scope} onChange={e => change({ scope: e.target.value })}>
            <option value="all">{fr ? 'Arbre entier' : 'Entire tree'}</option>
            <option value="person">{anchor}</option>
            <option value="ancestors">{fr ? 'Ancêtres · ' : 'Ancestors of '}{anchor}</option>
            <option value="descendants">{fr ? 'Descendants · ' : 'Descendants of '}{anchor}</option>
          </select>
          <label><Icon name="search" /><input type="search" placeholder={search} aria-label={search} maxLength={150}
            value={query} onChange={e => change({ query: e.target.value })} /></label>
          <select aria-label="Citations" value={filters.evidence}
            onChange={e => change({ evidence: e.target.value })}>
            <option value="all">{fr ? 'Tous les événements' : 'All events'}</option>
            <option value="cited">{fr ? 'Avec citation' : 'Cited'}</option>
            <option value="uncited">{fr ? 'Sans citation' : 'Uncited'}</option>
          </select>
        </div>
        <div className="timeline-years">
          <span>{fr ? 'Années indiquées' : 'Recorded years'}</span>
          <input type="text" inputMode="numeric" maxLength={4} aria-label={fr ? 'Année de début' : 'From year'}
            placeholder={fr ? 'Début' : 'From'} value={from} aria-invalid={invalid}
            onChange={e => change({ from: e.target.value.replace(/\D/g, ''), undated: false })} />
          <span aria-hidden="true">–</span>
          <input type="text" inputMode="numeric" maxLength={4} aria-label={fr ? 'Année de fin' : 'To year'}
            placeholder={fr ? 'Fin' : 'To'} value={to} aria-invalid={invalid}
            onChange={e => change({ to: e.target.value.replace(/\D/g, ''), undated: false })} />
          {filtered && <button type="button" onClick={() => { close.current!.focus(); change({ from: '', to: '', undated: false }); }}>{allYears}</button>}
          {!!missing && <button type="button" aria-pressed={undated}
            onClick={() => change({ from: '', to: '', undated: !undated })}>
            {fr ? 'Dates non classées' : 'Unsorted dates'} ({missing})
          </button>}
        </div>
        {!data ? <div className="timeline-empty">{evidence.error ? <>
          <p role="alert">{fr ? 'Impossible de charger les événements.' : 'Couldn’t load events.'}</p>
          <button type="button" onClick={() => { close.current!.focus(); load(); }}>{fr ? 'Réessayer' : 'Retry'}</button>
        </> : <p role="status">{fr ? 'Chargement des événements…' : 'Loading events…'}</p>}</div> :
          invalid ? <p className="timeline-empty" role="alert">{fr ? 'Vérifiez les années et leur ordre.' : 'Check the years and their order.'}</p> :
          <>
            {!!periods.length && <figure className="timeline-chart">
              <figcaption>
                {fr ? 'Choisissez une période pour l’agrandir.' : 'Select a period to zoom in.'}
                {spans && (fr ? ' Un événement peut couvrir plusieurs périodes.' : ' An event can span multiple periods.')}
              </figcaption>
              <div>
                {periods.map(({ from, to, count: n }) => {
                  const label = from === to ? from : from + '–' + to;
                  return <button type="button" key={from} disabled={!n} aria-label={label + ' · ' + count(n)}
                    onClick={() => { summary.current!.focus({ preventScroll: true }); change({ from, to }); }}>
                    <strong>{n.toLocaleString(lang)}</strong>
                    <span className="timeline-bar" style={{ height: n ? Math.max(4, n / max * 50) : 1 }} />
                    <span>{label}</span>
                  </button>;
                })}
              </div>
            </figure>}
            <div className="timeline-summary" tabIndex={-1} ref={summary} aria-live="polite">
              <strong>{count(rows.length)}</strong>
              {!!rows.length && <button type="button" className="timeline-export" onClick={download}
                aria-label={fr ? 'Télécharger tous les résultats en CSV' : 'Download all results as CSV'}>
                <Icon name="download" />CSV
              </button>}
              {rows.length > pageSize && <span>{number * pageSize + 1}–{number * pageSize + visible.length}</span>}
            </div>
            {!rows.length ? <div className="timeline-empty">
              <p>{!all.length ? (fr ? 'Cet arbre ne contient aucun événement.' : 'This tree has no events yet.') :
                (fr ? 'Aucun événement correspondant.' : 'No events match these filters.')}</p>
              {!!all.length && <button type="button" onClick={clear}>{fr ? 'Effacer les filtres' : 'Clear filters'}</button>}
            </div> :
            <ol>
              {visible.map(row => {
                const { event, name, label } = row;
                const n = event.citations.length;
                return <li key={event.id}>
                  <button type="button" ref={saved?.event === event.id ? selected : undefined} onClick={() => {
                    visit.returnTo = { filters, page: number, event: event.id, top: content.current!.scrollTop };
                    (row.union ? onUnion : onProfile)(row.id, event.id);
                  }}>
                    <span className="timeline-date" title={event.dateValue ?? undefined}>
                      {sidebarBirthDate(event.dateValue, fr) || (fr ? 'Date inconnue' : 'Date unknown')}
                    </span>
                    <span className="timeline-record">
                      <strong>{name}</strong>
                      <span><b>{label}</b>{event.place && ' · ' + event.place}</span>
                    </span>
                    <span className="timeline-citations" data-cited={!!n}>
                      {n ? n + ' citation' + (n === 1 ? '' : 's') : (fr ? 'Sans citation' : 'Uncited')}
                    </span>
                    <Icon name="next" />
                  </button>
                </li>;
              })}
            </ol>}
            {rows.length > pageSize && <nav aria-label={fr ? 'Pages de la chronologie' : 'Timeline pages'}>
              <button type="button" disabled={!number} onClick={() => navigate(number - 1)}>
                {fr ? 'Précédente' : 'Previous'}
              </button>
              <span>{number + 1} / {Math.ceil(rows.length / pageSize)}</span>
              <button type="button" disabled={(number + 1) * pageSize >= rows.length} onClick={() => navigate(number + 1)}>
                {fr ? 'Suivante' : 'Next'}
              </button>
            </nav>}
          </>}
      </div>
    </div>
  </dialog>;
}
