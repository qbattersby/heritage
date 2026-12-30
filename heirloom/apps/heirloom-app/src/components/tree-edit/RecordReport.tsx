/* Heritage. AGPL-3.0-only. */
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { PersonDetailQuery } from '../../generated/graphql';
import { enumLabel } from '../../lib/genealogy';
import { useI18n, type Lang } from '../../lib/i18n';
import { Icon } from '../Header';
import { eventOrder, locationText, referenceText, reportName, type Catalogue } from './RecordCopy';
import type { EventItem } from './EventList';
import { personName } from './ui';
import './record-report.css';

type Person = PersonDetailQuery['person'];
type Member = Pick<Person, 'id' | 'firstName' | 'lastName' | 'namePrefix' | 'nameSuffix' | 'birthName'> & { events: EventItem[] };
type Family = {
  id: string; type: string; events: EventItem[];
  partners: { person: Member }[];
  children: { person: Member; pedigree: string }[];
};
type Props = { person: Person; sources?: Catalogue; family: boolean; onClose(): void };
const sorted = (events: EventItem[]) => [...events].sort((a, b) => eventOrder(a).localeCompare(eventOrder(b)));

function sheet(person: Person, group: Family | undefined, catalogue: Catalogue | undefined, lang: Lang) {
  const fr = lang === 'fr';
  const title = group ? fr ? 'Fiche familiale' : 'Family group sheet' : fr ? 'Fiche individuelle' : 'Individual profile';
  const heading = group ? group.partners.map(p => reportName(p.person, lang)).join(' & ') ||
    (fr ? 'Famille sans partenaire enregistré' : 'Family with no recorded partners') : reportName(person, lang);
  const refs = new Map<string, number>();
  function events(items: EventItem[]) {
    return sorted(items).map(event => {
      const marks = event.citations?.map(citation => {
        const text = referenceText(citation, group ? undefined : catalogue, lang);
        if (!refs.has(text)) refs.set(text, refs.size + 1);
        return '[' + refs.get(text) + ']';
      });
      return <div className="paper-event" key={event.id}>
        <strong>{enumLabel('eventType', event.type, lang)}</strong>
        <span>{event.dateValue || (fr ? 'Date inconnue' : 'Date unknown')}</span>
        <span>{[event.description, locationText(event.place ?? null)].filter(Boolean).join(' · ')}{' '}
          {marks?.length ? <b>{marks.join(' ')}</b> : null}</span>
      </div>;
    });
  }
  function member(row: Member, relation?: string) {
    return <div className="paper-member" key={row.id}>
      <h4>{reportName(row, lang)}{relation && <small> · {relation}</small>}</h4>
      {row.birthName && <p>{fr ? 'Nom de naissance' : 'Birth name'} · {row.birthName}</p>}
      {events(row.events)}
    </div>;
  }
  const birth = (row: Member) => {
    const dates = row.events.filter(event => event.type === 'BIRTH');
    return dates.length === 1 ? eventOrder(dates[0]) : '\uffff';
  };
  const children = group?.children.slice().sort((a, b) => birth(a.person).localeCompare(birth(b.person))) ?? [];
  const rows = group ? <>
    {!!group.events.length && <section><h3>{fr ? 'Événements du couple' : 'Shared events'}</h3>{events(group.events)}</section>}
    {!!group.partners.length && <section><h3>{fr ? 'Partenaires' : 'Partners'}</h3>{group.partners.map(p => member(p.person))}</section>}
    <section><h3>{fr ? 'Enfants' : 'Children'}</h3>
      {children.length ? children.map(p => member(p.person, enumLabel('pedigree', p.pedigree, lang))) :
        <p>{fr ? 'Aucun enfant enregistré.' : 'No children recorded.'}</p>}
    </section>
  </> : <>
    {person.birthName && <p>{fr ? 'Nom de naissance' : 'Birth name'} · {person.birthName}</p>}
    {person.nickname && <p>{fr ? 'Surnom' : 'Nickname'} · {person.nickname}</p>}
    <section><h3>{fr ? 'Événements personnels' : 'Personal events'}</h3>
      {person.events.length ? events(person.events) : <p>{fr ? 'Aucun événement enregistré.' : 'No events recorded.'}</p>}
    </section>
  </>;
  return <article className="genealogy-paper" lang={lang}>
    <header><span>Heritage</span><strong>{title}</strong></header>
    <h2>{heading}</h2>
    {group && <p>{enumLabel('unionType', group.type, lang)}</p>}
    {rows}
    <section className="paper-citations"><h3>Sources</h3>
      {refs.size ? Array.from(refs, ([text, n]) => <div key={n}><b>[{n}]</b><span>{text}</span></div>) :
        <p>{fr ? 'Aucune citation pour ces événements.' : 'No citations recorded for these events.'}</p>}
    </section>
    <footer>{fr ? 'Préparé le ' : 'Prepared '} {new Intl.DateTimeFormat(fr ? 'fr-CA' : 'en-CA', { dateStyle: 'long' }).format(new Date())}</footer>
  </article>;
}

export default function RecordReport({ person, sources, family, onClose }: Props) {
  const { lang, t } = useI18n();
  const fr = lang === 'fr';
  const dialog = useRef<HTMLDialogElement>(null);
  const groups = [...person.unions, ...person.parentUnions];
  const [id, setId] = useState(family ? groups[0]?.id : undefined);
  const [data, setData] = useState<Family>();
  const [retry, setRetry] = useState(0);
  const [error, setError] = useState(false);
  useLayoutEffect(() => {
    const node = dialog.current!;
    node.showModal();
    return () => node.close();
  }, []);
  useEffect(() => {
    if (!id) return;
    const task = new AbortController();
    setError(false);
    const path = '/api/trees/' + encodeURIComponent(person.treeId) + '/families/' + encodeURIComponent(id) + '/sheet';
    void fetch(path, { credentials: 'same-origin', cache: 'no-store', redirect: 'error', signal: task.signal })
      .then(async response => {
        if (!response.ok) throw Error();
        const result: Family = await response.json();
        if (result.id !== id) throw Error();
        if (!task.signal.aborted) setData(result);
      }).catch(() => { if (!task.signal.aborted) setError(true); });
    return () => task.abort();
  }, [person.treeId, id, retry]);
  const paper = !family || (data && data.id === id) ? sheet(person, data, sources, lang) : null;
  return <>
    <dialog className="report-view" aria-labelledby="report-title" ref={dialog}
      onCancel={event => { event.preventDefault(); onClose(); }}>
      <header>
        <h2 id="report-title">{fr ? 'Aperçu avant impression' : 'Print preview'}</h2>
        <button type="button" className="report-print" disabled={!paper} onClick={() => window.print()}>
          {fr ? 'Imprimer' : 'Print'}
        </button>
        <button type="button" aria-label={t('close')} onClick={onClose}><Icon name="close" /></button>
      </header>
      <div className="report-page">
        {family && groups.length > 1 && <label>{fr ? 'Famille' : 'Family'}
          <select value={id} onChange={event => { setData(undefined); setId(event.target.value); }}>
            {groups.map((union, n) => <option key={union.id} value={union.id}>
              {n + 1} · {union.partners.map(p => personName(p)).join(' & ') || (fr ? 'Partenaires inconnus' : 'Unknown partners')}
            </option>)}
          </select><Icon name="down" /></label>}
        <p>{fr ? 'Les coordonnées et les notes sont exclues. Vérifiez les noms, les dates, les lieux et les sources avant de partager.' :
          'Contact fields and notes are excluded. Check names, dates, places and sources before sharing.'}</p>
        {paper ?? (error ? <div role="alert">{fr ? 'Fiche indisponible.' : 'Sheet unavailable.'}
          <button type="button" onClick={() => setRetry(n => n + 1)}>{fr ? 'Réessayer' : 'Try again'}</button>
        </div> : <div role="status">{fr ? 'Préparation…' : 'Preparing sheet…'}</div>)}
      </div>
    </dialog>
    <div className="paper-output" aria-hidden="true">{paper}</div>
  </>;
}
