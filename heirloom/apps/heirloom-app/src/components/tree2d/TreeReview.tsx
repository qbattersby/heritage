/* Heritage. AGPL-3.0-only. */
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { enumLabel } from '../../lib/genealogy';
import { useI18n } from '../../lib/i18n';
import { Icon } from '../Header';
import type { TreePerson, TreeUnion } from './layout';
import type { EvidenceAccess } from './research';
import { review, type Finding, type RecordLink } from './review';
import { Portrait } from './PersonCard';
import { CompareRecords } from './CompareRecords';
import { exactDate } from './timeline/years';
import './research-desk.css';
import './tree-review.css';

export type ReviewVisit = { query?: string; kind?: string; limit?: number; top?: number; selection?: string; pair?: [string, string]; branches?: Map<string, number> };
type Props = {
  title: string; people: Map<string, TreePerson>; unions: TreeUnion[]; evidence: EvidenceAccess;
  visit: ReviewVisit; onCompare(review: ReviewVisit): void; onClose(): void;
  onProfile(person: string, event?: string): void; onUnion(union: string, event?: string): void;
};
const fold = (s: string) => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().trim();

export default function TreeReview({ title, people, unions, evidence, visit, onCompare, onClose, onProfile, onUnion }: Props) {
  const { lang, t } = useI18n();
  const fr = lang === 'fr';
  const heading = fr ? 'Vérifier l’arbre' : 'Review tree';
  const compare = fr ? 'Comparer les fiches' : 'Compare records';
  const labels: Record<Finding['kind'], string> = {
    chronology: fr ? 'Décès avant la naissance' : 'Death before birth',
    lifespan: fr ? 'Vie de plus de 120 ans' : 'Lifespan over 120 years',
    repeatedBirth: fr ? 'Plusieurs actes de naissance' : 'Multiple birth records',
    repeatedDeath: fr ? 'Plusieurs actes de décès' : 'Multiple death records',
    parentBornLater: fr ? 'Parent né après l’enfant' : 'Parent born after child',
    posthumous: fr ? 'Naissance après le décès d’un parent' : 'Birth after a parent’s death',
    parentAge: fr ? 'Âge parental inhabituel' : 'Unusual age at parenthood',
    marriageBefore: fr ? 'Mariage avant la naissance' : 'Marriage before birth',
    marriageAfter: fr ? 'Mariage après le décès' : 'Marriage after death',
    marriageAge: fr ? 'Âge au mariage inhabituel' : 'Unusual age at marriage',
    namesakes: fr ? 'Même nom et année de naissance' : 'Same name and birth year',
    duplicateLink: fr ? 'Liens familiaux répétés' : 'Repeated family links',
    isolated: fr ? 'Personne sans lien familial' : 'No family links',
    branch: fr ? 'Branche isolée' : 'Separate branch',
    uncited: fr ? 'Sans citation' : 'Missing citation',
    undated: fr ? 'Sans date' : 'Missing date',
    unplaced: fr ? 'Sans lieu' : 'Missing place',
  };
  const reasons: Partial<Record<Finding['kind'], string>> = {
    parentAge: fr ? 'Moins de 12 ans ou plus de 90 ans à la naissance de l’enfant. Vérifiez la nature du lien.' :
      'Under 12 or over 90 at the child’s birth. Check the type of family link.',
    marriageAge: fr ? 'Moins de 12 ans ou plus de 100 ans lors du mariage.' : 'Under 12 or over 100 at marriage.',
    posthumous: fr ? 'Vérifiez le lien familial. Il peut s’agir d’une adoption ou d’une famille recomposée.' :
      'Check whether this is a birth, adoptive or stepfamily relationship.',
    duplicateLink: fr ? 'Vérifiez les unions successives et les liens adoptifs avant de modifier une fiche.' :
      'Check for remarriage and adoptive links before making changes.',
    branch: fr ? 'Aucun lien enregistré avec le plus grand groupe familial.' :
      'No recorded link to the largest family group.',
  };
  const [branches, setBranches] = useState(visit.branches ?? new Map<string, number>());
  const { pair } = visit;
  const [query, setQuery] = useState(visit.query ?? '');
  const [kind, setKind] = useState(visit.kind ?? '');
  const [limit, setLimit] = useState(visit.limit ?? 20);
  const dialog = useRef<HTMLDialogElement>(null);
  const content = useRef<HTMLDivElement>(null);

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
    const target = content.current!.querySelector<HTMLButtonElement>('[data-restore]') ??
      dialog.current!.querySelector<HTMLButtonElement>('.desk-heading button');
    target?.focus({ preventScroll: true });
  }, [data, visit]);
  const { findings, cited, total } = useMemo(() =>
    data ? review(people, unions, data, exactDate, fr ? 'Sans nom' : 'Unnamed') : { findings: [], cited: 0, total: 0 },
  [people, unions, data, fr]);
  const matches = useMemo(() => pair && findings.find(finding => finding.kind === 'namesakes' &&
    pair.every(id => finding.links.some(link => link.id === id))), [findings, pair]);
  const ratio = total ? cited / total : 0;
  const percent = (n: number) => n.toLocaleString(lang, { style: 'percent', maximumFractionDigits: 1 });
  const coverage = ratio > 0 && ratio < 0.001 ? '<' + percent(0.001) :
    ratio < 1 && ratio > 0.999 ? '>' + percent(0.999) : percent(ratio);
  const line = ({ event }: RecordLink) =>
    event ? [enumLabel('eventType', event.type, lang), event.dateValue, event.place].filter(Boolean).join(' · ') : '';
  const filter = fold(query);
  const shown = useMemo(() => {
    const matches = (link: RecordLink) => fold(link.name + ' ' + line(link)).includes(filter);
    return findings.filter(row => (!kind || row.kind === kind) && (!filter || row.links.some(matches)));
  }, [findings, kind, filter, lang]);
  function remember(selection: string) {
    Object.assign(visit, { query, kind, limit, branches, top: content.current!.scrollTop, selection });
  }
  function open(link: RecordLink, selection: string) {
    remember(selection);
    (link.union ? onUnion : onProfile)(link.id, link.event?.id);
  }
  function download(rows: Finding[]) {
    // Plain text keeps original spellings without creating executable spreadsheet cells.
    const text = [title, heading, new Date().toISOString(), fr ? 'Confidentiel · À vérifier' : 'Private · For review',
      ...rows.map(row => [labels[row.kind], ...row.links.map(link =>
        [link.name, line(link), link.id, link.event?.id].join(' | '))].join('\n'))].join('\n\n');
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
        {pair ? <>
          <button className="compare-back" type="button" aria-label={fr ? 'Retour aux résultats' : 'Back to findings'}
            onClick={onClose}><Icon name="left" /></button>
          <h2 id="review-heading">{compare}</h2>
        </> : <>
          <h2 id="review-heading"><Icon name="check" />{heading}</h2>
          <button type="button" aria-label={t('close')} onClick={onClose}><Icon name="close" /></button>
        </>}
      </header>
      <div className="desk-content" ref={content}>
        {evidence.error ? <div className="desk-empty" role="alert">{fr ? 'Données indisponibles.' : 'Records unavailable.'}
          <button type="button" onClick={load}>{fr ? 'Réessayer' : 'Try again'}</button></div>
        : !data ? <p className="desk-empty" role="status">{fr ? 'Vérification…' : 'Checking records…'}</p>
        : pair ? matches ?
          <CompareRecords people={people} unions={unions} data={data} links={matches.links}
            pair={pair} choose={next => { visit.pair = next; }} selected={visit.selection} open={link => open(link, link.id)} />
          : <p className="desk-empty" role="status">{fr ? 'Ces fiches ne correspondent plus.' : 'These records no longer match.'}</p>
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
          {shown.slice(0, limit).map(({ kind: group, links }, row) => {
            const first = links[0];
            if (group === 'namesakes') {
              const key = 'match/' + first.id;
              const year = exactDate(first.event!.dateValue)!.year;
              return <article key={key} data-check={group}>
                <p className="desk-kicker">{labels[group]}</p>
                <button type="button" className="compare-link" data-restore={visit.selection === key || undefined}
                  onClick={() => {
                    remember(key);
                    onCompare({ ...visit, pair: [first.id, links[1].id], top: 0, selection: undefined });
                  }}>
                  <span className="compare-faces">{links.slice(0, 2).map(link =>
                    <Portrait key={link.id} person={people.get(link.id)!} />)}</span>
                  <span><strong>{first.name}</strong>
                    <span>{year} · {links.length} {fr ? 'fiches' : 'records'}</span>
                  </span>
                  <span>{fr ? 'Comparer' : 'Compare'}<Icon name="next" /></span>
                </button>
              </article>;
            }
            const family = group === 'duplicateLink';
            const many = group === 'branch';
            const max = many ? branches.get(first.id) ?? 8 : links.length;
            const members = many && filter ? links.filter(link => fold(link.name).includes(filter)) : links;
            const distinct = !many && !family && links.some(link => link.id !== first.id);
            const title = many ? links.length.toLocaleString(lang) + (fr ? ' personnes' : ' people') : first.name;
            return <article key={row} data-check={group}>
              <p className="desk-kicker">{labels[group]}</p>
              <h3>{title}</h3>
              {reasons[group] && <p className="desk-reason">{reasons[group]}</p>}
              {members.slice(0, max).map((link, index) => {
                const key = [row, group, link.id, link.event?.id].join('/');
                const description = family ? (fr ? 'Famille ' : 'Family ') + (index + 1) + ' · ' + link.name :
                  many ? link.name : !link.event ? (fr ? 'Ouvrir le profil' : 'Open profile') :
                  (distinct ? link.name + ' · ' : '') + line(link);
                return <button type="button" key={index} data-restore={visit.selection === key || undefined}
                  onClick={() => open(link, key)}>
                  <span>{description}</span><Icon name="next" /></button>;
              })}
              {members.length > max && <button type="button" className="review-toggle"
                onClick={() => setBranches(new Map(branches).set(first.id, max + 20))}>
                {fr ? 'Voir plus de personnes' : 'Show more people'}<Icon name="down" />
              </button>}
            </article>;
          })}
          {!shown.length && <p className="desk-empty">{fr ? 'Aucun résultat pour ces critères.' : 'No findings for these checks.'}</p>}
          {shown.length > limit && <button className="desk-more" type="button" onClick={() => setLimit(limit + 20)}>
            {fr ? 'Afficher la suite' : 'Show more'}</button>}
        </>}
      </div>
    </div>
  </dialog>;
}
