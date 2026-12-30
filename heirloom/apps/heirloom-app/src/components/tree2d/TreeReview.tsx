/* Heritage. AGPL-3.0-only. */
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { enumLabel } from '../../lib/genealogy';
import { useI18n } from '../../lib/i18n';
import { Icon } from '../Header';
import type { TreePerson, TreeUnion } from './layout';
import type { EvidenceAccess } from './research';
import { review, type Finding, type RecordLink } from './review';
import { exactYear } from './timeline/years';
import './research-desk.css';
import './tree-review.css';

export type ReviewVisit = { query?: string; kind?: string; limit?: number; top?: number; event?: string };
type Props = {
  title: string; people: Map<string, TreePerson>; unions: TreeUnion[]; evidence: EvidenceAccess;
  visit: ReviewVisit; onClose(): void;
  onProfile(person: string, event: string): void; onUnion(union: string, event: string): void;
};
const fold = (s: string) => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().trim();

export default function TreeReview({ title, people, unions, evidence, visit, onClose, onProfile, onUnion }: Props) {
  const { lang, t } = useI18n();
  const fr = lang === 'fr';
  const heading = fr ? 'Vérifier l’arbre' : 'Review tree';
  const labels = fr ? { chronology: 'Décès avant la naissance', namesakes: 'Même nom et année de naissance', uncited: 'Sans citation' }
    : { chronology: 'Death before birth', namesakes: 'Same name and birth year', uncited: 'Missing citation' };
  const [query, setQuery] = useState(visit.query ?? '');
  const [kind, setKind] = useState(visit.kind ?? '');
  const [limit, setLimit] = useState(visit.limit ?? 20);
  const dialog = useRef<HTMLDialogElement>(null);
  const content = useRef<HTMLDivElement>(null);
  const selected = useRef<HTMLButtonElement>(null);
  const { data, load } = evidence;
  useEffect(() => { load(); }, [load]);
  useLayoutEffect(() => {
    const el = dialog.current!;
    el.showModal();
    return () => el.close();
  }, []);
  useLayoutEffect(() => {
    if (!data) return;
    content.current!.scrollTop = visit.top ?? 0;
    selected.current?.focus({ preventScroll: true });
  }, [data, visit]);
  const { findings, cited, total } = useMemo(() =>
    data ? review(people, unions, data, exactYear, fr ? 'Sans nom' : 'Unnamed') : { findings: [], cited: 0, total: 0 },
  [people, unions, data, fr]);
  const ratio = total ? cited / total : 0;
  const percent = (n: number) => n.toLocaleString(lang, { style: 'percent', maximumFractionDigits: 1 });
  const coverage = ratio > 0 && ratio < 0.001 ? '<' + percent(0.001) :
    ratio < 1 && ratio > 0.999 ? '>' + percent(0.999) : percent(ratio);
  const line = ({ event }: RecordLink) =>
    [enumLabel('eventType', event.type, lang), event.dateValue, event.place].filter(Boolean).join(' · ');
  const filter = fold(query);
  const shown = findings.filter(row => (!kind || row.kind === kind) &&
    (!filter || row.links.some(link => fold(link.name + ' ' + line(link)).includes(filter))));
  function open(link: RecordLink) {
    Object.assign(visit, { query, kind, limit, top: content.current!.scrollTop, event: link.event.id });
    (link.union ? onUnion : onProfile)(link.id, link.event.id);
  }
  function download(rows: Finding[]) {
    // Plain text keeps original spellings without creating executable spreadsheet cells.
    const text = [title, heading, new Date().toISOString(), fr ? 'Confidentiel · À vérifier' : 'Private · For review',
      ...rows.map(row => [labels[row.kind], ...row.links.map(link =>
        [link.name, line(link), link.id, link.event.id].join(' | '))].join('\n'))].join('\n\n');
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([text], { type: 'text/plain;charset=utf-8' }));
    a.download = 'heritage-review.txt';
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 10000);
  }
  const search = fr ? 'Nom, lieu ou événement' : 'Name, place or event';
  return <dialog ref={dialog} className="research-desk tree-review" aria-labelledby="review-heading"
    onCancel={event => { event.preventDefault(); onClose(); }}>
    <div className="desk-shell">
      <header className="desk-heading">
        <h2 id="review-heading"><Icon name="check" />{heading}</h2>
        <button type="button" aria-label={t('close')} onClick={onClose}><Icon name="close" /></button>
      </header>
      <div className="desk-content" ref={content}>
        {evidence.error ? <div className="desk-empty" role="alert">{fr ? 'Données indisponibles.' : 'Records unavailable.'}
          <button type="button" onClick={load}>{fr ? 'Réessayer' : 'Try again'}</button></div>
        : !data ? <p className="desk-empty" role="status">{fr ? 'Vérification…' : 'Checking records…'}</p>
        : <>
          <section className="review-coverage" aria-labelledby="coverage-title">
            <div>
              <h3 id="coverage-title">{fr ? 'Événements avec citation' : 'Events with citations'}</h3>
              {total > 0 ? <p>{cited.toLocaleString(lang)} {fr ? 'sur' : 'of'} {total.toLocaleString(lang)}
                {fr ? ' dans l’arbre' : ' in the tree'}</p> :
                <p>{fr ? 'Aucun événement enregistré.' : 'No events recorded yet.'}</p>}
            </div>
            {total > 0 && <strong>{coverage}</strong>}
            {total > 0 && <div className="review-meter" aria-hidden="true">
              <span style={{ width: ratio * 100 + '%' }} />
            </div>}
            {cited < total && <button type="button" aria-pressed={kind === 'uncited' && !query}
              onClick={() => { setKind(kind === 'uncited' && !query ? '' : 'uncited'); setQuery(''); setLimit(20); }}>
              {kind === 'uncited' && !query ? (fr ? 'Toutes les vérifications' : 'Show all checks') :
                (fr ? 'Voir les événements sans citation' : 'Show missing citations')}
            </button>}
          </section>
          <div className="desk-filter">
            <label><Icon name="search" /><input type="search" placeholder={search} aria-label={search} value={query}
              onChange={e => { setQuery(e.target.value); setLimit(20); }} /></label>
            <select aria-label={fr ? 'Type de vérification' : 'Review category'} value={kind}
              onChange={e => { setKind(e.target.value); setLimit(20); }}>
              <option value="">{fr ? 'Toutes les vérifications' : 'All checks'}</option>
              {Object.entries(labels).map(([id, label]) => <option key={id} value={id}>{label}</option>)}
            </select>
          </div>
          <div className="desk-count">
            <strong role="status">{shown.length.toLocaleString(lang)} {fr ? 'à vérifier' : shown.length === 1 ? 'finding' : 'findings'}</strong>
            {!!shown.length && <button type="button" onClick={() => download(shown)} aria-describedby="review-private">
              <Icon name="download" />{fr ? 'Télécharger la sélection' : 'Download results'}</button>}
          </div>
          <p className="desk-reason" id="review-private">{fr ?
            'Aucune modification automatique. Gardez le fichier privé, il contient les noms et identifiants des fiches.' :
            'Review only. Keep downloads private. They include names and record IDs.'}</p>
          {shown.slice(0, limit).map(({ kind: group, links }) => <article key={group + links[0].event.id}>
            <p className="desk-kicker">{labels[group]}</p>
            <h3>{links[0].name}</h3>
            {group === 'namesakes' && <p className="desk-reason">{fr ?
              'Ces fiches peuvent décrire des personnes différentes. Comparez les sources.' :
              'These may be different people. Compare the original records.'}</p>}
            {links.map((link, index) => <button type="button" key={link.event.id}
              ref={visit.event === link.event.id ? selected : undefined} onClick={() => open(link)}>
              <span>{group === 'namesakes' && (fr ? 'Fiche ' : 'Record ') + (index + 1) + ' · '}{line(link)}</span>
              <Icon name="next" /></button>)}
          </article>)}
          {!shown.length && <p className="desk-empty">{fr ? 'Aucun résultat pour ces critères.' : 'No findings for these checks.'}</p>}
          {shown.length > limit && <button className="desk-more" type="button" onClick={() => setLimit(limit + 20)}>
            {fr ? 'Afficher la suite' : 'Show more'}</button>}
        </>}
      </div>
    </div>
  </dialog>;
}
