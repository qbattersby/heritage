/* Heritage full-record evidence-aware search modal (lazy-loaded). AGPL-3.0-only. */
import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { useI18n } from '../../lib/i18n';
import { Icon } from '../Header';
import './tree-search.css';

type SearchKind =
  | 'person'
  | 'event'
  | 'source'
  | 'citation'
  | 'claim'
  | 'task'
  | 'transcription'
  | 'searchLog';

interface SearchHit {
  kind: SearchKind;
  id: string;
  title: string;
  subtitle?: string;
  snippet: string;
  personId?: string;
  unionId?: string;
  eventId?: string;
  sourceId?: string;
  mediaId?: string;
  meta?: Record<string, string | number | boolean | null>;
}

interface SearchResponse {
  query: string;
  canContribute: boolean;
  total: number;
  counts: Partial<Record<SearchKind, number>>;
  results: SearchHit[];
}

const KIND_LABELS: Record<SearchKind, [string, string]> = {
  person: ['People', 'Personnes'],
  event: ['Events', 'Événements'],
  source: ['Sources', 'Sources'],
  citation: ['Citations', 'Citations'],
  claim: ['Claims', 'Assertions'],
  task: ['Tasks', 'Tâches'],
  transcription: ['Transcriptions', 'Transcriptions'],
  searchLog: ['Search log', 'Journal'],
};

const PUBLIC_KINDS: SearchKind[] = ['person', 'event', 'source', 'citation', 'claim'];
const EDITOR_KINDS: SearchKind[] = ['task', 'transcription', 'searchLog'];

export default function TreeSearchModal({
  treeId,
  canEdit,
  onClose,
  onPerson,
  onUnion,
  onSources,
  onResearch,
}: {
  treeId: string;
  canEdit: boolean;
  onClose(): void;
  onPerson(personId: string, eventId?: string): void;
  onUnion(unionId: string, eventId?: string): void;
  onSources(): void;
  onResearch(): void;
}) {
  const { lang, t } = useI18n();
  const fr = lang === 'fr';
  const titleId = useId();
  const dialog = useRef<HTMLDialogElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const abortRef = useRef<AbortController | null>(null);

  const [query, setQuery] = useState('');
  const [kindFilter, setKindFilter] = useState<SearchKind | ''>('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [response, setResponse] = useState<SearchResponse | null>(null);

  const visibleKinds = canEdit ? [...PUBLIC_KINDS, ...EDITOR_KINDS] : PUBLIC_KINDS;

  useLayoutEffect(() => {
    const el = dialog.current!;
    el.showModal();
    inputRef.current?.focus();
    return () => el.close();
  }, []);

  useEffect(() => () => abortRef.current?.abort(), []);

  async function runSearch(nextQuery: string, nextKind: SearchKind | '') {
    const trimmed = nextQuery.trim();
    abortRef.current?.abort();
    if (!trimmed) {
      setResponse(null);
      setError('');
      setLoading(false);
      return;
    }
    const controller = new AbortController();
    abortRef.current = controller;
    setLoading(true);
    setError('');
    try {
      const res = await fetch(`/api/trees/${encodeURIComponent(treeId)}/search`, {
        method: 'POST',
        credentials: 'same-origin',
        cache: 'no-store',
        redirect: 'error',
        signal: controller.signal,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          query: trimmed,
          ...(nextKind ? { types: [nextKind] } : {}),
          limit: 20,
        }),
      });
      if (!res.ok) throw new Error(String(res.status));
      const data = (await res.json()) as SearchResponse;
      if (!controller.signal.aborted) {
        setResponse(data);
        if (listRef.current) listRef.current.scrollTop = 0;
      }
    } catch (err) {
      if ((err as Error)?.name === 'AbortError') return;
      setError(fr
        ? 'Recherche indisponible. Réessayez dans un instant.'
        : 'Search unavailable. Please try again.');
    } finally {
      if (!controller.signal.aborted) setLoading(false);
    }
  }

  function handleSelect(hit: SearchHit) {
    if (hit.personId) {
      onPerson(hit.personId, hit.eventId);
      return;
    }
    if (hit.unionId) {
      onUnion(hit.unionId, hit.eventId);
      return;
    }
    if (hit.kind === 'source' || hit.kind === 'citation') {
      onSources();
      return;
    }
    if (canEdit && (hit.kind === 'task' || hit.kind === 'claim' || hit.kind === 'searchLog')) {
      onResearch();
      return;
    }
    onClose();
  }

  const label = fr ? 'Rechercher dans tous les dossiers' : 'Search all records';
  const placeholder = fr
    ? 'Noms, notes, lieux, sources, pages, assertions…'
    : 'Names, notes, places, sources, pages, claims…';

  return (
    <dialog
      ref={dialog}
      className="family-search tree-search-dialog"
      aria-labelledby={titleId}
      onCancel={e => { e.preventDefault(); onClose(); }}
      onClick={e => { if (e.target === dialog.current) onClose(); }}
    >
      <div>
        <div className="family-row">
          <h2 id={titleId}>{label}</h2>
          <button type="button" onClick={onClose} aria-label={t('close')}>
            <Icon name="close" />
          </button>
        </div>

        <form
          className="tree-search-form"
          onSubmit={e => {
            e.preventDefault();
            void runSearch(query, kindFilter);
          }}
        >
          <div className="search-field">
            <Icon name="search" />
            <input
              ref={inputRef}
              type="search"
              value={query}
              maxLength={200}
              autoComplete="off"
              spellCheck={false}
              aria-label={label}
              placeholder={placeholder}
              onChange={e => setQuery(e.target.value)}
              onKeyDown={e => {
                if (e.key === 'ArrowDown' && !e.nativeEvent.isComposing) {
                  e.preventDefault();
                  listRef.current?.querySelector<HTMLButtonElement>('button')?.focus();
                }
              }}
            />
          </div>
          <button type="submit" className="family-primary" disabled={loading || !query.trim()}>
            {loading ? t('submitting') : (fr ? 'Rechercher' : 'Search')}
          </button>
        </form>

        <div className="tree-search-chips" role="group" aria-label={fr ? 'Catégories' : 'Categories'}>
          <button
            type="button"
            aria-pressed={kindFilter === ''}
            onClick={() => {
              setKindFilter('');
              if (query.trim()) void runSearch(query, '');
            }}
          >
            {fr ? 'Tout' : 'All'}
          </button>
          {visibleKinds.map(kind => {
            const count = response?.counts[kind];
            return (
              <button
                key={kind}
                type="button"
                aria-pressed={kindFilter === kind}
                onClick={() => {
                  const next = kindFilter === kind ? '' : kind;
                  setKindFilter(next);
                  if (query.trim()) void runSearch(query, next);
                }}
              >
                {KIND_LABELS[kind][fr ? 1 : 0]}
                {typeof count === 'number' ? ` (${count})` : ''}
              </button>
            );
          })}
        </div>

        {error && <p role="alert" className="tree-search-status">{error}</p>}

        <p role="status" aria-live="polite" className="tree-search-status">
          {loading
            ? (fr ? 'Recherche en cours…' : 'Searching records…')
            : response
              ? (response.total === 0
                  ? (fr ? 'Aucun résultat pour cette recherche.' : 'No matching records found.')
                  : (fr
                      ? `${response.total} résultat${response.total > 1 ? 's' : ''}`
                      : `${response.total} result${response.total === 1 ? '' : 's'}`))
              : (fr
                  ? 'Recherche côté serveur dans les notes, sources, citations et preuves.'
                  : 'Server-side search across notes, events, sources, citations, and evidence.')}
        </p>

        {response && response.results.length > 0 && (
          <div ref={listRef} className="tree-search-list">
            {response.results.map(hit => (
              <button
                key={`${hit.kind}:${hit.id}`}
                type="button"
                className="tree-search-hit"
                onClick={() => handleSelect(hit)}
              >
                <div className="tree-search-hit-head">
                  <span className="tree-search-badge">{KIND_LABELS[hit.kind][fr ? 1 : 0]}</span>
                  {hit.kind === 'claim' && hit.meta?.reviewState === 'QUARANTINED' && (
                    <span className="tree-search-badge" data-state="QUARANTINED">
                      {fr ? 'Non vérifié' : 'Unreviewed'}
                    </span>
                  )}
                  <strong>{hit.title}</strong>
                </div>
                {hit.subtitle && <span className="tree-search-hit-sub">{hit.subtitle}</span>}
                {hit.snippet && <p className="tree-search-hit-snippet">{hit.snippet}</p>}
              </button>
            ))}
          </div>
        )}
      </div>
    </dialog>
  );
}
