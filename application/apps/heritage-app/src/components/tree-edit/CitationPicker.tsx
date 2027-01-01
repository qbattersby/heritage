/* Heritage. AGPL-3.0-only. */
import { useApolloClient } from '@apollo/client/react';
import { useId, useLayoutEffect, useRef, useState } from 'react';
import { useI18n } from '../../lib/i18n';
import { Icon } from '../Header';
import { PageControls, sourceSearch, useDirectoryPage, type SourceItem } from './DirectoryPicker';
import type { EventItem } from './EventList';
import { SourceForm, type SourceFields } from './SourcesPanel';
import { CREATE_CITATION, CREATE_SOURCE, PERSON_DETAIL, TREE_SOURCES, UNION_DETAIL } from './operations';

function matches(source: SourceItem, values: SourceFields) {
  return (['title', 'author', 'publication', 'repository', 'notes'] as const)
    .every(key => (source[key] ?? '').trim() === (values[key] ?? '').trim());
}

const QUALITY_OPTIONS: readonly [string, string, string][] = [
  ['', 'Optional (unspecified)', 'Facultatif (non précisé)'],
  ['0', '0 — Unreliable', '0 — Peu fiable'],
  ['1', '1 — Secondary', '1 — Secondaire'],
  ['2', '2 — Primary', '2 — Primaire'],
  ['3', '3 — Direct primary', '3 — Primaire directe'],
];

function cited(event: EventItem, id: string, page: string) {
  return event.citations?.some(c => c.source.id === id && (c.page ?? '').trim() === page);
}

export default function CitationPicker({ treeId, ownerType, ownerId, event, eventLabel, sources, close }: {
  treeId: string;
  ownerType: 'person' | 'union';
  ownerId: string;
  event: EventItem;
  eventLabel: string;
  sources?: SourceItem[];
  close(): void;
}) {
  const { lang, t } = useI18n();
  const fr = lang === 'fr';
  const client = useApolloClient();
  const title = useId();
  const dialog = useRef<HTMLDialogElement>(null);
  const listing = useDirectoryPage(sources ?? [], sourceSearch);
  const [adding, setAdding] = useState(false);
  const [selected, setSelected] = useState<SourceItem>();
  const [page, setPage] = useState('');
  const [quality, setQuality] = useState('');
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState('');
  const [saved, setSaved] = useState(false);
  const [checkSource, setCheckSource] = useState(false);
  const [checkLink, setCheckLink] = useState(false);
  const duplicate = selected && cited(event, selected.id, page.trim());
  const label = fr ? 'Rechercher une source' : 'Search sources';
  const citation = fr ? 'Ajouter la citation' : 'Add citation';

  useLayoutEffect(() => {
    const modal = dialog.current!;
    modal.showModal();
    return () => modal.close();
  }, []);
  useLayoutEffect(() => {
    const modal = dialog.current!;
    modal.scrollTop = 0;
    modal.querySelector<HTMLElement>('input, .source-new')?.focus({ preventScroll: true });
  }, [selected, adding]);
  function choose(item?: SourceItem) {
    setSelected(item);
    setAdding(!item);
    setPage('');
    setQuality('');
    setProblem('');
  }
  function back() {
    setSelected(undefined);
    setAdding(false);
    setPage('');
    setQuality('');
    setProblem('');
    setSaved(false);
    setCheckLink(false);
    setCheckSource(false);
  }

  // An interrupted response can still mean a successful write. Read the
  // relevant record before offering another write, and keep a saved source
  // separate from any retry of the citation.
  async function findSource(values: SourceFields) {
    const { data } = await client.query({ query: TREE_SOURCES, variables: { id: treeId }, fetchPolicy: 'network-only' });
    if (data?.tree?.id !== treeId) throw Error();
    return data.tree.sources.find(item => matches(item, values));
  }
  async function findLink(id: string, reference: string) {
    const options = { variables: { id: ownerId }, fetchPolicy: 'network-only' as const };
    const record = ownerType === 'person'
      ? (await client.query({ ...options, query: PERSON_DETAIL })).data?.person
      : (await client.query({ ...options, query: UNION_DETAIL })).data?.union;
    const latest = record?.events.find(item => item.id === event.id);
    if (!latest || record?.treeId !== treeId) throw Error();
    return cited(latest, id, reference);
  }
  async function save(values?: SourceFields) {
    if (busy || duplicate) return;
    const reference = page.trim();
    let source = selected;
    setProblem('');
    setBusy(true);
    try {
      if (values) {
        const existing = checkSource ? await findSource(values) : sources?.find(s => matches(s, values));
        if (existing) {
          setAdding(false);
          setSelected(existing);
          setProblem(fr ? 'Cette source existe déjà. Vérifiez la référence avant de la citer.' :
            'This source is already in the tree. Check the reference before citing it.');
          return;
        }
        if (!dialog.current?.open) return;
        try {
          const { data } = await client.mutate({ mutation: CREATE_SOURCE, variables: { input: { treeId, ...values } },
            refetchQueries: ['TreeSources'] });
          if (!data?.createSource?.id) throw Error();
          source = { ...values, id: data.createSource.id };
        } catch {
          setCheckSource(true);
          source = await findSource(values);
          if (!source) {
            setProblem(fr ? 'La source n’a pas été enregistrée. Réessayez.' : 'Source unavailable. Check your details and try again.');
            return;
          }
        }
        setSaved(true);
        setSelected(source);
        setAdding(false);
      }
      if (!source || !dialog.current?.open) return;
      if (checkLink && await findLink(source.id, reference)) return close();
      if (!dialog.current?.open) return;
      try {
        const parsedQuality = quality !== '' ? Number.parseInt(quality, 10) : undefined;
        const { data } = await client.mutate({ mutation: CREATE_CITATION,
          variables: {
            input: {
              eventId: event.id,
              sourceId: source.id,
              ...(reference && { page: reference }),
              ...(parsedQuality !== undefined && { quality: parsedQuality }),
            },
          },
          refetchQueries: [ownerType === 'person' ? 'PersonDetail' : 'UnionDetail'] });
        if (!data?.createCitation?.id) throw Error();
      } catch {
        setCheckLink(true);
        if (!await findLink(source.id, reference)) {
          setProblem(fr ? 'Citation non ajoutée. Réessayez.' : 'Citation not added. Try again.');
          return;
        }
      }
      close();
    } catch {
      setProblem(fr ? 'Enregistrement non confirmé. Réessayez pour vérifier.' :
        'Couldn’t confirm the save. Try again to check first.');
    } finally {
      setBusy(false);
    }
  }

  const locator = <>
    <label>{fr ? 'Page ou référence' : 'Page or locator'}
      <input maxLength={500} value={page} placeholder={fr ? 'Ex. folio 42v, ligne 7 (facultatif)' : 'e.g. p. 42, entry 7 (optional)'}
        onChange={e => setPage(e.target.value)} />
    </label>
    <label>{fr ? 'Fiabilité de la source' : 'Source reliability'}
      <select value={quality} aria-label={fr ? 'Fiabilité de la source' : 'Source reliability'}
        onChange={e => setQuality(e.target.value)}>
        {QUALITY_OPTIONS.map(([val, enLabel, frLabel]) => (
          <option key={val || 'none'} value={val}>{fr ? frLabel : enLabel}</option>
        ))}
      </select>
    </label>
  </>;
  function summary(source: SourceItem) {
    const detail = [source.author, source.publication, source.repository].filter(Boolean).join(' · ');
    return <span><strong>{source.title}</strong>{detail && <small>{detail}</small>}</span>;
  }
  return <dialog className="family-search citation-picker" ref={dialog} aria-labelledby={title}
    onCancel={e => { e.preventDefault(); if (!busy) close(); }}
    onKeyDown={e => {
      e.stopPropagation();
      if (e.key === 'Escape' && !e.nativeEvent.isComposing) {
        e.preventDefault();
        if (!busy) close();
      }
    }}>
    <div>
      <header>
        <div><p>{eventLabel}</p><h2 id={title}>{adding ? t('addSource') : t('addCitation')}</h2></div>
        <button type="button" aria-label={t('close')} disabled={busy} onClick={close}><Icon name="close" /></button>
      </header>
      {saved && <p role="status">{fr ? 'Source enregistrée dans l’arbre.' : 'Source saved to this tree.'}</p>}
      {problem && <p role="alert">{problem}</p>}
      {adding ? <SourceForm onSubmit={save} onCancel={back} busy={busy}
        submitLabel={fr ? 'Enregistrer et citer' : 'Save and cite'}>{locator}</SourceForm> :
      selected ? <form className="source-form" onSubmit={e => { e.preventDefault(); void save(); }}>
        <fieldset disabled={busy}>
          <div className="source-choice"><Icon name="sources" />{summary(selected)}</div>
          {locator}
        </fieldset>
        {duplicate && <p role="status">{fr
          ? (page.trim()
              ? `Cette source est déjà citée sur cet événement avec la référence « ${page.trim()} ». Modifiez la page ou référence pour ajouter une autre mention.`
              : 'Cette source est déjà citée sur cet événement sans page. Indiquez une page ou référence distincte pour ajouter une autre mention.')
          : (page.trim()
              ? `This source is already cited on this event for “${page.trim()}”. Enter a different page or locator to add another citation.`
              : 'This source is already cited on this event with no page. Enter a specific page or locator to add another citation.')}</p>}
        <footer className="source-actions">
          <button type="button" disabled={busy} onClick={back}>{fr ? 'Retour' : 'Back'}</button>
          <button type="submit" disabled={busy || duplicate} className="family-primary">{busy ? t('submitting') : citation}</button>
        </footer>
      </form> : <>
        {!!sources?.length && <div className="search-field"><Icon name="search" />
          <input type="search" autoComplete="off" spellCheck={false} aria-label={label} placeholder={label}
            value={listing.query} onChange={e => listing.filter(e.target.value)} onKeyDown={e => {
              if (e.key === 'Enter' && !e.nativeEvent.isComposing && listing.count === 1) {
                e.preventDefault();
                choose(listing.rows[0]);
              }
            }} />
        </div>}
        {!listing.count && <p role="status">{sources?.length ? (fr ? 'Aucun résultat' : 'No matches') : t('noSources')}</p>}
        <button type="button" className="source-new" onClick={() => choose()}><Icon name="plus" />{t('addSource')}</button>
        <PageControls {...listing} />
        <div className="family-results" key={listing.query + '/' + listing.page}>
          {listing.rows.map(s => <button key={s.id} type="button" onClick={() => choose(s)}>
            {summary(s)}<Icon name="next" />
          </button>)}
        </div>
      </>}
    </div>
  </dialog>;
}
