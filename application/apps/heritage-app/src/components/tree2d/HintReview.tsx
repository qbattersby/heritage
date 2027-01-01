/* Heirloom Family, 2026-12-28. AGPL-3.0-only. */
import { useApolloClient, useQuery } from '@apollo/client/react';
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { displayName, enumLabel } from '../../lib/genealogy';
import { useI18n } from '../../lib/i18n';
import { Icon } from '../Header';
import { TREE_SOURCES } from '../tree-edit/operations';
import { findHints, type Hint } from './hints';
import { linkHint } from './linkHint';
import type { TreePerson } from './layout';
import { Portrait, shortDate } from './PersonCard';
import type { EvidenceAccess } from './research';
import './hint-review.css';
import './section-tabs.css';

type Status = 'new' | 'saved' | 'dismissed';
export type Decisions = Map<string, Exclude<Status, 'new'>>;
type ReviewProps = {
  treeId: string;
  people: Map<string, TreePerson>;
  evidence: EvidenceAccess;
  initialPerson?: string;
  current?: string;
  decisions: Decisions;
  onDecide(next: Decisions): void;
  onClose(): void;
  onView(personId: string, eventId: string): void;
  onRefresh(): void;
};

export function HintReview({ treeId, people, evidence, current, initialPerson, decisions, onDecide,
  onClose, onView, onRefresh }: ReviewProps) {
  const { lang, t } = useI18n();
  const fr = lang === 'fr';
  const client = useApolloClient();
  const dialog = useRef<HTMLDialogElement>(null);
  const body = useRef<HTMLDivElement>(null);
  const alive = useRef(false);
  const pending = useRef<AbortController | null>(null);
  const origin = useRef<string | null>(null);
  const [scoped, setScoped] = useState(!!initialPerson);
  const [status, setStatus] = useState<Status>('new');
  const [selected, setSelected] = useState<Hint>();
  const [limit, setLimit] = useState(25);
  const [reference, setReference] = useState('');
  const [step, setStep] = useState<'read' | 'confirm' | 'linking' | Awaited<ReturnType<typeof linkHint>>>('read');
  const [notice, setNotice] = useState('');
  const { data, loading, error, refetch } = useQuery(TREE_SOURCES, {
    variables: { id: treeId }, fetchPolicy: 'no-cache',
  });
  const catalogue = !error && data?.tree?.id === treeId ? data.tree.sources : undefined;
  const sources = useMemo(() => new Map(catalogue?.map(s => [s.id, s])), [catalogue]);
  const hints = useMemo(() => evidence.data && catalogue ? findHints(people, evidence.data, catalogue) : [],
    [evidence.data, catalogue, people]);
  const subject = people.get(initialPerson ?? current ?? '');
  const local = scoped && subject ? hints.filter(h => h.personId === subject.id) : hints;
  const filter = (value: Status) => local.filter(h => (decisions.get(h.key) ?? 'new') === value);
  const list = filter(status);
  const tabs: [Status, string][] = [['new', fr ? 'Nouveaux' : 'New'],
    ['saved', fr ? 'Gardés' : 'Saved'], ['dismissed', fr ? 'Écartés' : 'Dismissed']];
  const person = selected && people.get(selected.personId);
  const source = selected && sources.get(selected.sourceId);
  const heading = fr ? 'Indices' : 'Hints';
  const linking = step === 'linking';
  const load = evidence.load;
  useEffect(() => { if (!selected) load(); }, [load, selected]);
  useLayoutEffect(() => {
    const el = dialog.current!;
    alive.current = true;
    el.showModal();
    return () => { alive.current = false; pending.current?.abort(); el.close(); };
  }, []);
  useLayoutEffect(() => {
    const region = body.current!;
    const target = origin.current && !selected ?
      Array.from(region.querySelectorAll<HTMLElement>('[data-hint]')).find(item => item.dataset.hint === origin.current) : null;
    if (target) target.focus();
    else {
      region.scrollTop = 0;
      region.querySelector<HTMLElement>('[data-focus]')?.focus({ preventScroll: true });
    }
    origin.current = null;
  }, [selected, step]);
  function close() {
    if (!pending.current) onClose();
  }
  function compare(hint?: Hint) {
    // A draft belongs to this review alone. Cancel, defer and navigating
    // between suggestions must never carry a page to a different source.
    setReference('');
    setStep('read');
    setSelected(hint);
  }
  function choose(next: Status) {
    if (!selected) return;
    const copy = new Map(decisions);
    if (next === 'new') copy.delete(selected.key); else copy.set(selected.key, next);
    onDecide(copy);
    const result = next === 'new' ? (fr ? 'Indice rétabli.' : 'Hint restored.') :
      next === 'saved' ? (fr ? 'Indice gardé pour cette visite.' : 'Saved for this visit.') :
      (fr ? 'Indice écarté pour cette visite.' : 'Dismissed for this visit.');
    setNotice(result);
    compare();
  }
  function back() {
    if (selected) origin.current = selected.key;
    compare();
  }
  async function confirm() {
    if (pending.current || step !== 'confirm' || !selected || !person || !source) return;
    const request = new AbortController();
    pending.current = request;
    const deadline = window.setTimeout(() => request.abort(), 30000);
    setStep('linking');
    try {
      const result = await linkHint(client, treeId, person, selected, source, reference.trim(),
        request.signal, () => alive.current && !!dialog.current?.open);
      if (!alive.current) return;
      setStep(result);
      if (result !== 'unavailable') onRefresh();
    } finally {
      window.clearTimeout(deadline);
      pending.current = null;
    }
  }
  function identity(p: TreePerson) {
    const year = shortDate(p.birthDate, fr);
    return <span className="hint-person"><Portrait person={p} />
      <span><strong>{displayName(p)}</strong>{year && <small>{fr ? 'Naissance en ' : 'Born '}{year}</small>}</span></span>;
  }
  function eventLine(hint: Hint) {
    return [enumLabel('eventType', hint.event.type, lang), hint.event.dateValue, hint.event.place].filter(Boolean).join(' · ');
  }
  const failed = error || evidence.error || (!loading && !catalogue);
  const noResults = scoped && subject ? (fr ? 'Aucun indice pour ' : 'No hints for ') + displayName(subject) :
    (fr ? 'Aucun indice à examiner' : 'No hints to review');
  return <dialog className="hint-review" aria-labelledby="hint-title" ref={dialog}
    onCancel={e => { e.preventDefault(); close(); }}
    onClick={e => { if (e.target === dialog.current) close(); }}>
    <div className="hint-dialog">
      <header>
        <h2 id="hint-title"><Icon name="hint" />{heading}</h2>
        <button type="button" disabled={linking} aria-label={t('close')} onClick={close}><Icon name="close" /></button>
      </header>
      <div className="hint-body" ref={body}>
        {selected && person && source ? <>
          {step === 'read' && <button className="hint-back" type="button" onClick={back}>
            <Icon name="left" />{fr ? 'Retour aux indices' : 'Back to hints'}</button>}
          <h3 data-focus tabIndex={-1}>
            {step === 'read' ? (fr ? 'Comparer les détails' : 'Compare the details') :
              step === 'linked' ? (fr ? 'Citation ajoutée' : 'Citation added') :
              step === 'changed' ? (fr ? 'La fiche a changé' : 'This record has changed') :
              step === 'unknown' ? (fr ? 'Vérifiez la citation' : 'Check the citation') :
              step === 'unavailable' ? (fr ? 'Vérification impossible' : 'Couldn’t verify the record') :
              (fr ? 'Confirmer la citation' : 'Confirm citation')}
          </h3>
          <div className="hint-evidence">
            <section><h4>{fr ? 'Dans votre arbre' : 'In your tree'}</h4>
              {identity(person)}<p>{eventLine(selected)}</p>
            </section>
            <section><h4>{fr ? 'Dans vos sources' : 'In your sources'}</h4>
              <strong>{source.title}</strong>
              <p>{[source.author, source.repository, source.publication].filter(Boolean).join(' · ')}</p>
              <blockquote>{selected.excerpt}</blockquote>
            </section>
          </div>
          {step === 'read' || step === 'confirm' || linking ? <>
            {selected.sharedName && <p className="hint-warning">{fr ?
              'Plusieurs personnes portent le même nom. Vérifiez l’année de naissance et le lieu avant de citer cette source.' :
              'Someone else has the same name. Check the birth year and place before linking this source.'}</p>}
            {step === 'read' ? <>
              <p>{fr ? 'Le nom complet, l’année et la localité concordent. Cet événement n’a pas encore de citation.' :
                'The full name, year and locality match. This event has no citation yet.'}</p>
              <div className="hint-actions">
                <button type="button" className="family-primary" onClick={() => setStep('confirm')}>
                  {fr ? 'Examiner la citation' : 'Review citation'}</button>
                <button type="button" onClick={() => onView(person.id, selected.event.id)}>
                  {fr ? 'Voir l’événement' : 'View event'}</button>
              </div>
              <div className="hint-decisions">
                {status !== 'saved' && <button type="button" onClick={() => choose('saved')}>
                  {fr ? 'Garder pour plus tard' : 'Save for later'}</button>}
                {status !== 'new' && <button type="button" onClick={() => choose('new')}>{fr ? 'Rétablir' : 'Restore'}</button>}
                {status !== 'dismissed' && <button type="button" onClick={() => choose('dismissed')}>{fr ? 'Écarter' : 'Dismiss'}</button>}
              </div>
            </> : <>
              <p>{fr ? 'Une citation sera ajoutée à cet événement. La date, le lieu et les liens familiaux resteront intacts.' :
                'This adds one citation to the event above. The date, place and relationships stay as recorded.'}</p>
              <label>{fr ? 'Page ou référence' : 'Page or reference'}
                <input type="text" autoComplete="off" value={reference} disabled={linking} maxLength={180}
                  placeholder={fr ? 'Facultatif' : 'Optional'} onChange={e => setReference(e.target.value)} />
              </label>
              <div className="hint-actions">
                <button className="family-primary" type="button" disabled={linking} onClick={() => void confirm()}>
                  {linking ? (fr ? 'Vérification…' : 'Checking…') : (fr ? 'Ajouter la citation' : 'Add citation')}</button>
                <button disabled={linking} type="button" onClick={() => compare(selected)}>{t('cancel')}</button>
              </div>
            </>}
          </> : <>
            <p role="status">{step === 'linked' ? (fr ? 'La source figure dans la fiche de cet événement.' : 'The source is now listed with this event.') :
              step === 'unknown' ? (fr ? 'Ouvrez l’événement pour vérifier le résultat avant de réessayer.' : 'Open the event to check whether the citation was saved before trying again.') :
              (fr ? 'Aucune citation ajoutée. Rechargez l’arbre et vérifiez l’événement et la source.' : 'No citation added. Reload the tree and check the event and source again.')}</p>
            <div className="hint-actions"><button type="button" className="family-primary" onClick={() => onView(person.id, selected.event.id)}>
              {fr ? 'Voir l’événement' : 'View event'}</button>
              <button type="button" onClick={close}>{fr ? 'Terminer' : 'Done'}</button></div>
          </>}
        </> : <>
          <p className="hint-intro">{fr ? 'Comparez les événements sans citation aux sources de cet arbre. Vous décidez de chaque ajout.' :
            'Compare uncited events with sources already in this tree. You decide what to link.'}</p>
          {subject && <div className="hint-scope" role="group" aria-label={fr ? 'Portée' : 'Scope'}>
            <button type="button" aria-pressed={!scoped} onClick={() => { setScoped(false); setNotice(''); }}>
              {fr ? 'Tout l’arbre' : 'Whole tree'}</button>
            <button type="button" aria-pressed={scoped} aria-label={fr ? 'Cette personne' : 'This person'} aria-description={displayName(subject)}
              onClick={() => { setScoped(true); setNotice(''); }}>{displayName(subject)}
              {subject.birthDate && ' · ' + shortDate(subject.birthDate, fr)}</button>
          </div>}
          <div className="hint-filters section-tabs" role="group" aria-label={fr ? 'État des indices' : 'Hint status'} data-focus tabIndex={-1}>
            {tabs.map(([key, label]) => <button key={key} type="button" aria-pressed={status === key}
              onClick={() => { setStatus(key); setLimit(25); setNotice(''); }}>{label}
              {evidence.data && catalogue && <span>{filter(key).length}</span>}</button>)}
          </div>
          {notice && <p role="status" className="hint-notice">{notice}</p>}
          {failed ? <div className="hint-empty">
            <p role="alert">{fr ? 'Impossible de charger les sources ou les événements.' : 'Couldn’t load the sources or events.'}</p>
            <button type="button" onClick={() => { if (!catalogue) void refetch().catch(() => {}); load(); }}>{fr ? 'Réessayer' : 'Try again'}</button>
          </div> : loading || !evidence.data ? <p role="status">{fr ? 'Comparaison des sources…' : 'Comparing sources…'}</p> :
            !list.length ? <div className="hint-empty">
              <h3>{status === 'new' ? noResults : status === 'saved' ? (fr ? 'Aucun indice gardé' : 'No saved hints') :
                (fr ? 'Aucun indice écarté' : 'No dismissed hints')}</h3>
              {status === 'new' && <p>{fr ? 'Un indice exige un nom complet, une année et une localité sur une même ligne de la source.' :
                'A source needs a full name, year and locality on the same line to suggest a match.'}</p>}
            </div> :
            <ul>{list.slice(0, limit).map(h => {
              const p = people.get(h.personId)!;
              return <li key={h.key}><button type="button" data-hint={h.key} onClick={() => { setNotice(''); compare(h); }}>
                {identity(p)}
                <span className="hint-match"><strong>{sources.get(h.sourceId)?.title}</strong>
                  <small>{eventLine(h)}</small></span>
                <Icon name="next" />
              </button></li>;
            })}</ul>}
          {list.length > limit && <button onClick={() => setLimit(limit + 25)}>{fr ? 'Afficher plus' : 'Show more'}</button>}
          <p className="hint-privacy">{fr ? 'Les indices gardés ou écartés sont réinitialisés quand vous quittez l’arbre.' :
            'Saved and dismissed hints reset when you leave this tree.'}</p>
        </>}
      </div>
    </div>
  </dialog>;
}
