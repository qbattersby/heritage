/* Heritage v0.6.0 Search Log tab inside ResearchDesk. AGPL-3.0-only. */
import { useEffect, useState } from 'react';
import { useAuth } from '../../lib/auth';
import { displayName } from '../../lib/genealogy';
import { useI18n } from '../../lib/i18n';
import { Icon } from '../Header';
import type { TreePerson } from './layout';
import './evidence-claims.css';

type SearchOutcome = 'FOUND' | 'NEGATIVE' | 'BLOCKED' | 'GAP';

interface SearchLogEntry {
  id: string;
  personId: string | null;
  repository: string;
  collection: string;
  queryTerms: string;
  dateRange: string;
  outcome: SearchOutcome;
  notes: string;
  searchedAt: string;
  person?: { id: string; firstName: string | null; lastName: string | null } | null;
}

const OUTCOMES: Record<SearchOutcome, [string, string]> = {
  FOUND: ['Found', 'Trouvé'],
  NEGATIVE: ['Negative (not found)', 'Négatif (absent)'],
  BLOCKED: ['Blocked / paywalled', 'Bloqué / accès restreint'],
  GAP: ['Record gap / missing', 'Lacune d’archives'],
};

export default function SearchLogPanel({
  treeId,
  person,
  people,
}: {
  treeId: string;
  person: TreePerson;
  people: Map<string, TreePerson>;
}) {
  const { lang } = useI18n();
  const { user } = useAuth();
  const fr = lang === 'fr';
  const li = fr ? 1 : 0;

  const [scope, setScope] = useState<'person' | 'tree'>('person');
  const [outcomeFilter, setOutcomeFilter] = useState<SearchOutcome | ''>('');
  const [entries, setEntries] = useState<SearchLogEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [adding, setAdding] = useState(false);
  const [saving, setSaving] = useState(false);
  const [reloadKey, setReloadKey] = useState(0);

  const [repository, setRepository] = useState('');
  const [collection, setCollection] = useState('');
  const [queryTerms, setQueryTerms] = useState('');
  const [dateRange, setDateRange] = useState('');
  const [outcome, setOutcome] = useState<SearchOutcome>('NEGATIVE');
  const [notes, setNotes] = useState('');

  const endpoint = `/api/trees/${encodeURIComponent(treeId)}/search-logs`;

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setError('');
    const params = new URLSearchParams();
    if (scope === 'person') params.set('personId', person.id);
    if (outcomeFilter) params.set('outcome', outcomeFilter);
    const qs = params.toString();

    void fetch(qs ? `${endpoint}?${qs}` : endpoint, {
      credentials: 'same-origin',
      cache: 'no-store',
      signal: controller.signal,
    })
      .then(async res => {
        if (!res.ok) throw new Error(String(res.status));
        const body = (await res.json()) as { entries: SearchLogEntry[] };
        if (!controller.signal.aborted) setEntries(body.entries ?? []);
      })
      .catch(err => {
        if ((err as Error)?.name === 'AbortError') return;
        setError(fr ? 'Impossible de charger le journal des recherches.' : 'Could not load search log.');
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });

    return () => controller.abort();
  }, [endpoint, scope, outcomeFilter, person.id, reloadKey, fr]);

  async function handleSave(e: React.FormEvent) {
    e.preventDefault();
    if (saving || !repository.trim()) return;
    setSaving(true);
    setError('');
    try {
      const res = await fetch(endpoint, {
        method: 'POST',
        credentials: 'same-origin',
        cache: 'no-store',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ...(user?.id ? { actor: user.id } : {}),
          personId: person.id,
          repository,
          collection,
          queryTerms,
          dateRange,
          outcome,
          notes,
        }),
      });
      if (!res.ok) throw new Error(String(res.status));
      setRepository('');
      setCollection('');
      setQueryTerms('');
      setDateRange('');
      setOutcome('NEGATIVE');
      setNotes('');
      setAdding(false);
      setReloadKey(k => k + 1);
    } catch {
      setError(fr ? 'Enregistrement impossible.' : 'Could not save search log entry.');
    } finally {
      setSaving(false);
    }
  }

  return (
    <section className="evidence-panel" aria-label={fr ? 'Journal des recherches' : 'Search log'}>
      <div className="evidence-bar">
        <div className="evidence-bar-filters">
          <select
            aria-label={fr ? 'Portée du journal' : 'Search log scope'}
            value={scope}
            onChange={e => setScope(e.target.value as 'person' | 'tree')}
          >
            <option value="person">{fr ? 'Cette personne' : 'This person'}</option>
            <option value="tree">{fr ? 'Tout l’arbre' : 'Whole tree'}</option>
          </select>
          <select
            aria-label={fr ? 'Filtrer par résultat' : 'Filter by outcome'}
            value={outcomeFilter}
            onChange={e => setOutcomeFilter(e.target.value as SearchOutcome | '')}
          >
            <option value="">{fr ? 'Tous les résultats' : 'All outcomes'}</option>
            {(Object.keys(OUTCOMES) as SearchOutcome[]).map(o => (
              <option key={o} value={o}>{OUTCOMES[o][li]}</option>
            ))}
          </select>
        </div>
        {!adding && (
          <button type="button" className="family-primary" onClick={() => setAdding(true)}>
            <Icon name="plus" />{fr ? 'Consigner une recherche' : 'Log search'}
          </button>
        )}
      </div>

      {error && <p role="alert" className="desk-notice">{error}</p>}

      {adding && (
        <form className="evidence-form" onSubmit={e => void handleSave(e)}>
          <h4>{fr ? 'Consigner une recherche d’archives' : 'Log repository search'}</h4>
          <div className="evidence-form-grid">
            <label>
              {fr ? 'Dépôt / site' : 'Repository'}
              <input
                required
                maxLength={240}
                value={repository}
                placeholder={fr ? 'Ex. PRONI, BAC, FamilySearch' : 'e.g. PRONI, LAC, FamilySearch'}
                onChange={e => setRepository(e.target.value)}
              />
            </label>
            <label>
              {fr ? 'Collection / fonds' : 'Collection'}
              <input
                maxLength={300}
                value={collection}
                placeholder={fr ? 'Ex. Recensement du Canada 1881' : 'e.g. 1881 Census of Canada'}
                onChange={e => setCollection(e.target.value)}
              />
            </label>
            <label>
              {fr ? 'Période couverte' : 'Date range'}
              <input
                maxLength={120}
                value={dateRange}
                placeholder={fr ? 'Ex. 1820–1845' : 'e.g. 1820–1845'}
                onChange={e => setDateRange(e.target.value)}
              />
            </label>
            <label>
              {fr ? 'Résultat' : 'Outcome'}
              <select value={outcome} onChange={e => setOutcome(e.target.value as SearchOutcome)}>
                {(Object.keys(OUTCOMES) as SearchOutcome[]).map(o => (
                  <option key={o} value={o}>{OUTCOMES[o][li]}</option>
                ))}
              </select>
            </label>
          </div>
          <label>
            {fr ? 'Termes cherchés' : 'Query terms'}
            <input
              maxLength={500}
              value={queryTerms}
              placeholder={fr ? 'Variantes orthographiques, paroisse…' : 'Spellings tried, parish, district…'}
              onChange={e => setQueryTerms(e.target.value)}
            />
          </label>
          <label>
            {fr ? 'Notes' : 'Notes'}
            <textarea
              rows={2}
              maxLength={4000}
              value={notes}
              onChange={e => setNotes(e.target.value)}
            />
          </label>
          <div className="evidence-form-actions">
            <button type="button" disabled={saving} onClick={() => setAdding(false)}>
              {fr ? 'Annuler' : 'Cancel'}
            </button>
            <button type="submit" className="family-primary" disabled={saving || !repository.trim()}>
              {saving ? (fr ? 'Enregistrement…' : 'Saving…') : (fr ? 'Enregistrer' : 'Save entry')}
            </button>
          </div>
        </form>
      )}

      {loading ? (
        <p role="status" className="desk-notice">{fr ? 'Chargement du journal…' : 'Loading search log…'}</p>
      ) : entries.length === 0 ? (
        <div className="desk-empty">
          <p>{fr ? 'Aucune recherche consignée.' : 'No archive searches logged yet.'}</p>
        </div>
      ) : (
        entries.map(entry => {
          const owner = entry.personId ? people.get(entry.personId) : undefined;
          const ownerName = owner
            ? displayName(owner)
            : [entry.person?.firstName, entry.person?.lastName].filter(Boolean).join(' ');
          return (
            <article key={entry.id} className="evidence-card">
              <div className="evidence-badges">
                <span className="evidence-pill" data-outcome={entry.outcome}>{OUTCOMES[entry.outcome][li]}</span>
                <strong>{entry.repository}</strong>
                {entry.dateRange && <small>{entry.dateRange}</small>}
                <small>{entry.searchedAt.slice(0, 10)}</small>
                {scope === 'tree' && ownerName && <small>· {ownerName}</small>}
              </div>
              {entry.collection && <p className="evidence-field-block">{entry.collection}</p>}
              {entry.queryTerms && (
                <div className="evidence-field-block">
                  <strong>{fr ? 'Requête' : 'Query'}</strong>
                  <span>{entry.queryTerms}</span>
                </div>
              )}
              {entry.notes && (
                <div className="evidence-field-block">
                  <strong>{fr ? 'Notes' : 'Notes'}</strong>
                  <span>{entry.notes}</span>
                </div>
              )}
            </article>
          );
        })
      )}
    </section>
  );
}
