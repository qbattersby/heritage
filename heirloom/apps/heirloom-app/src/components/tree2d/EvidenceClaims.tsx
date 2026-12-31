/* Heritage v0.6.0 Evidence Claims tab inside ResearchDesk. AGPL-3.0-only. */
import { useEffect, useState } from 'react';
import { useAuth } from '../../lib/auth';
import { displayName, enumLabel } from '../../lib/genealogy';
import { useI18n } from '../../lib/i18n';
import { Icon } from '../Header';
import type { TreePerson } from './layout';
import type { ResearchData } from './research';
import './evidence-claims.css';

type EvidenceGrade = 'PROVEN' | 'PROBABLE' | 'POSSIBLE' | 'RECORDED' | 'UNRESOLVED' | 'DISPROVED' | 'LEGEND';
type ReviewState = 'QUARANTINED' | 'REVIEWED' | 'ACCEPTED';

interface ClaimCitation {
  id: string;
  page: string | null;
  quality: number | null;
  source: { id: string; title: string };
}

interface EvidenceClaim {
  id: string;
  personId: string;
  eventId: string | null;
  unionId: string | null;
  claim: string;
  grade: EvidenceGrade;
  reviewState: ReviewState;
  evidenceSummary: string;
  conflicts: string;
  reasoning: string;
  version: number;
  citations: ClaimCitation[];
  person?: { id: string; firstName: string | null; lastName: string | null };
  event?: { id: string; type: string; dateValue: string | null; place: string | null } | null;
  updatedAt: string;
}

const GRADES: Record<EvidenceGrade, [string, string]> = {
  PROVEN: ['Proven', 'Prouvé'],
  PROBABLE: ['Probable', 'Probable'],
  POSSIBLE: ['Possible', 'Possible'],
  RECORDED: ['Recorded', 'Mentionné'],
  UNRESOLVED: ['Unresolved', 'Non résolu'],
  DISPROVED: ['Disproved', 'Réfuté'],
  LEGEND: ['Family legend', 'Tradition familiale'],
};

const REVIEW_STATES: Record<ReviewState, [string, string]> = {
  QUARANTINED: ['Unreviewed', 'Non vérifié'],
  REVIEWED: ['Reviewed', 'Examiné'],
  ACCEPTED: ['Accepted', 'Accepté'],
};

interface DraftClaim {
  id?: string;
  version: number;
  personId: string;
  eventId: string;
  claim: string;
  grade: EvidenceGrade;
  reviewState: ReviewState;
  evidenceSummary: string;
  conflicts: string;
  reasoning: string;
  citationIds: string[];
}

export default function EvidenceClaims({
  treeId,
  person,
  people,
  data,
}: {
  treeId: string;
  person: TreePerson;
  people: Map<string, TreePerson>;
  data?: ResearchData;
}) {
  const { lang } = useI18n();
  const { user } = useAuth();
  const fr = lang === 'fr';
  const li = fr ? 1 : 0;

  const [scope, setScope] = useState<'person' | 'tree'>('person');
  const [reviewFilter, setReviewFilter] = useState<ReviewState | ''>('');
  const [claims, setClaims] = useState<EvidenceClaim[]>([]);
  const [canContribute, setCanContribute] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [draft, setDraft] = useState<DraftClaim | null>(null);
  const [saving, setSaving] = useState(false);
  const [reloadKey, setReloadKey] = useState(0);

  const endpoint = `/api/trees/${encodeURIComponent(treeId)}/claims`;

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setError('');
    const params = new URLSearchParams();
    if (scope === 'person') params.set('personId', person.id);
    if (reviewFilter) params.set('reviewState', reviewFilter);
    const qs = params.toString();

    void fetch(qs ? `${endpoint}?${qs}` : endpoint, {
      credentials: 'same-origin',
      cache: 'no-store',
      signal: controller.signal,
    })
      .then(async res => {
        if (!res.ok) throw new Error(String(res.status));
        const body = (await res.json()) as { claims: EvidenceClaim[]; canContribute: boolean };
        if (!controller.signal.aborted) {
          setClaims(body.claims ?? []);
          setCanContribute(Boolean(body.canContribute));
        }
      })
      .catch(err => {
        if ((err as Error)?.name === 'AbortError') return;
        setError(fr ? 'Impossible de charger les assertions.' : 'Could not load evidence claims.');
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });

    return () => controller.abort();
  }, [endpoint, scope, reviewFilter, person.id, reloadKey, fr]);

  const personEvents = data?.people.get(person.id)?.events ?? [];
  const availableCitations = personEvents.flatMap(ev =>
    ev.citations.map(cit => ({
      id: cit.id,
      label: `${enumLabel('eventType', ev.type, lang)}${ev.dateValue ? ` (${ev.dateValue})` : ''}`,
    })),
  );

  function openNew() {
    setError('');
    setDraft({
      version: 0,
      personId: person.id,
      eventId: '',
      claim: '',
      grade: 'POSSIBLE',
      reviewState: 'QUARANTINED',
      evidenceSummary: '',
      conflicts: '',
      reasoning: '',
      citationIds: [],
    });
  }

  function openEdit(item: EvidenceClaim) {
    setError('');
    setDraft({
      id: item.id,
      version: item.version,
      personId: item.personId,
      eventId: item.eventId ?? '',
      claim: item.claim,
      grade: item.grade,
      reviewState: item.reviewState,
      evidenceSummary: item.evidenceSummary,
      conflicts: item.conflicts,
      reasoning: item.reasoning,
      citationIds: item.citations.map(c => c.id),
    });
  }

  async function saveDraft(e: React.FormEvent) {
    e.preventDefault();
    if (!draft || saving) return;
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
          ...(draft.id ? { id: draft.id } : {}),
          version: draft.version,
          personId: draft.personId,
          eventId: draft.eventId || null,
          claim: draft.claim,
          grade: draft.grade,
          reviewState: draft.reviewState,
          evidenceSummary: draft.evidenceSummary,
          conflicts: draft.conflicts,
          reasoning: draft.reasoning,
          citationIds: draft.citationIds,
        }),
      });
      if (res.status === 409) {
        setError(fr
          ? 'Cette assertion a été modifiée ailleurs. Rechargez avant d’enregistrer.'
          : 'This claim changed elsewhere. Reload before saving.');
        return;
      }
      if (!res.ok) throw new Error(String(res.status));
      setDraft(null);
      setReloadKey(k => k + 1);
    } catch {
      setError(fr ? 'Enregistrement impossible.' : 'Could not save claim.');
    } finally {
      setSaving(false);
    }
  }

  if (draft) {
    return (
      <form className="evidence-form" onSubmit={e => void saveDraft(e)}>
        <h4>{draft.id ? (fr ? 'Modifier l’assertion' : 'Edit evidence claim') : (fr ? 'Nouvelle assertion' : 'New evidence claim')}</h4>
        {error && <p role="alert" className="desk-notice">{error}</p>}
        <label>
          {fr ? 'Assertion' : 'Claim'}
          <input
            required
            maxLength={500}
            value={draft.claim}
            placeholder={fr ? 'Ex. Né à Cork vers 1825, fils de…' : 'e.g. Born in Cork ca. 1825, son of…'}
            onChange={e => setDraft({ ...draft, claim: e.target.value })}
          />
        </label>
        <div className="evidence-form-grid">
          <label>
            {fr ? 'Niveau de preuve (GPS)' : 'Evidence grade'}
            <select
              value={draft.grade}
              onChange={e => setDraft({ ...draft, grade: e.target.value as EvidenceGrade })}
            >
              {(Object.keys(GRADES) as EvidenceGrade[]).map(g => (
                <option key={g} value={g}>{GRADES[g][li]}</option>
              ))}
            </select>
          </label>
          <label>
            {fr ? 'État de révision' : 'Review state'}
            <select
              value={draft.reviewState}
              onChange={e => setDraft({ ...draft, reviewState: e.target.value as ReviewState })}
            >
              {(Object.keys(REVIEW_STATES) as ReviewState[]).map(s => (
                <option key={s} value={s}>{REVIEW_STATES[s][li]}</option>
              ))}
            </select>
          </label>
          {personEvents.length > 0 && (
            <label>
              {fr ? 'Événement lié' : 'Linked event'}
              <select
                value={draft.eventId}
                onChange={e => setDraft({ ...draft, eventId: e.target.value })}
              >
                <option value="">{fr ? 'Aucun (assertion générale)' : 'None (person-level)'}</option>
                {personEvents.map(ev => (
                  <option key={ev.id} value={ev.id}>
                    {[enumLabel('eventType', ev.type, lang), ev.dateValue, ev.place].filter(Boolean).join(' · ')}
                  </option>
                ))}
              </select>
            </label>
          )}
        </div>
        <label>
          {fr ? 'Synthèse des preuves' : 'Evidence summary'}
          <textarea
            rows={2}
            maxLength={4000}
            value={draft.evidenceSummary}
            onChange={e => setDraft({ ...draft, evidenceSummary: e.target.value })}
          />
        </label>
        <label>
          {fr ? 'Contradictions / éléments contraires' : 'Conflicts / counter-evidence'}
          <textarea
            rows={2}
            maxLength={4000}
            value={draft.conflicts}
            onChange={e => setDraft({ ...draft, conflicts: e.target.value })}
          />
        </label>
        <label>
          {fr ? 'Raisonnement' : 'Reasoning'}
          <textarea
            rows={2}
            maxLength={4000}
            value={draft.reasoning}
            onChange={e => setDraft({ ...draft, reasoning: e.target.value })}
          />
        </label>
        {availableCitations.length > 0 && (
          <label>
            {fr ? 'Citations associées' : 'Linked citations'}
            <div className="evidence-citations">
              {availableCitations.slice(0, 20).map(c => {
                const checked = draft.citationIds.includes(c.id);
                return (
                  <button
                    key={c.id}
                    type="button"
                    aria-pressed={checked}
                    className="evidence-citation-chip"
                    onClick={() => setDraft({
                      ...draft,
                      citationIds: checked
                        ? draft.citationIds.filter(id => id !== c.id)
                        : [...draft.citationIds, c.id],
                    })}
                  >
                    {checked ? '✓ ' : '+ '}{c.label}
                  </button>
                );
              })}
            </div>
          </label>
        )}
        <div className="evidence-form-actions">
          <button type="button" disabled={saving} onClick={() => setDraft(null)}>
            {fr ? 'Annuler' : 'Cancel'}
          </button>
          <button type="submit" className="family-primary" disabled={saving || !draft.claim.trim()}>
            {saving ? (fr ? 'Enregistrement…' : 'Saving…') : (fr ? 'Enregistrer' : 'Save claim')}
          </button>
        </div>
      </form>
    );
  }

  return (
    <section className="evidence-panel" aria-label={fr ? 'Assertions et preuves' : 'Evidence claims'}>
      <div className="evidence-bar">
        <div className="evidence-bar-filters">
          <select
            aria-label={fr ? 'Portée des assertions' : 'Claim scope'}
            value={scope}
            onChange={e => setScope(e.target.value as 'person' | 'tree')}
          >
            <option value="person">{fr ? 'Cette personne' : 'This person'}</option>
            <option value="tree">{fr ? 'Tout l’arbre' : 'Whole tree'}</option>
          </select>
          {canContribute && (
            <select
              aria-label={fr ? 'Filtrer par révision' : 'Filter by review state'}
              value={reviewFilter}
              onChange={e => setReviewFilter(e.target.value as ReviewState | '')}
            >
              <option value="">{fr ? 'Tous les états' : 'All review states'}</option>
              {(Object.keys(REVIEW_STATES) as ReviewState[]).map(s => (
                <option key={s} value={s}>{REVIEW_STATES[s][li]}</option>
              ))}
            </select>
          )}
        </div>
        {canContribute && (
          <button type="button" className="family-primary" onClick={openNew}>
            <Icon name="plus" />{fr ? 'Nouvelle assertion' : 'Add claim'}
          </button>
        )}
      </div>

      {error && <p role="alert" className="desk-notice">{error}</p>}
      {loading ? (
        <p role="status" className="desk-notice">{fr ? 'Chargement des assertions…' : 'Loading evidence claims…'}</p>
      ) : claims.length === 0 ? (
        <div className="desk-empty">
          <p>{fr ? 'Aucune assertion enregistrée.' : 'No evidence claims recorded yet.'}</p>
        </div>
      ) : (
        claims.map(item => {
          const owner = people.get(item.personId);
          const ownerName = owner
            ? displayName(owner)
            : [item.person?.firstName, item.person?.lastName].filter(Boolean).join(' ');
          return (
            <article key={item.id} className="evidence-card">
              <div className="evidence-badges">
                <span className="evidence-pill" data-grade={item.grade}>{GRADES[item.grade][li]}</span>
                {canContribute && (
                  <span className="evidence-pill" data-review={item.reviewState}>
                    {REVIEW_STATES[item.reviewState][li]}
                  </span>
                )}
                {scope === 'tree' && ownerName && <small>{ownerName}</small>}
                {item.event && (
                  <small>
                    {[enumLabel('eventType', item.event.type, lang), item.event.dateValue].filter(Boolean).join(' · ')}
                  </small>
                )}
              </div>
              <h4>{item.claim}</h4>
              {item.evidenceSummary && (
                <div className="evidence-field-block">
                  <strong>{fr ? 'Preuves' : 'Evidence'}</strong>
                  <span>{item.evidenceSummary}</span>
                </div>
              )}
              {item.conflicts && (
                <div className="evidence-field-block">
                  <strong>{fr ? 'Contradictions' : 'Conflicts'}</strong>
                  <span>{item.conflicts}</span>
                </div>
              )}
              {item.reasoning && (
                <div className="evidence-field-block">
                  <strong>{fr ? 'Raisonnement' : 'Reasoning'}</strong>
                  <span>{item.reasoning}</span>
                </div>
              )}
              {item.citations.length > 0 && (
                <div className="evidence-citations">
                  {item.citations.map(cit => (
                    <span key={cit.id} className="evidence-citation-chip">
                      {cit.source.title}{cit.page ? ` · ${cit.page}` : ''}
                      {cit.quality != null ? ` · Q${cit.quality}` : ''}
                    </span>
                  ))}
                </div>
              )}
              {canContribute && (
                <div className="evidence-form-actions">
                  <button type="button" onClick={() => openEdit(item)}>
                    {fr ? 'Modifier' : 'Edit'}
                  </button>
                </div>
              )}
            </article>
          );
        })
      )}
    </section>
  );
}
