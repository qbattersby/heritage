// Shared tasks are server records, never derived from the researcher's private notebook.
// Heritage. AGPL-3.0-only.
import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react';
import { exportCsv } from '../../lib/csv';
import { useAuth, type AuthUser } from '../../lib/auth';
import { useI18n } from '../../lib/i18n';
import { displayName, enumLabel } from '../../lib/genealogy';
import { Icon } from '../Header';
import type { FamilyIndex } from './directory';
import type { TreePerson } from './layout';
import type { ResearchData } from './research';
import './research-tasks.css';

const statuses = { OPEN: ['Open', 'À faire'], ACTIVE: ['In progress', 'En cours'], BLOCKED: ['Blocked', 'Bloquée'], DONE: ['Done', 'Terminée'] };
const priorities = { HIGH: ['High', 'Haute'], NORMAL: ['Normal', 'Normale'], LOW: ['Low', 'Basse'] };
const outcomes = { PENDING: ['No conclusion yet', 'À déterminer'], FOUND: ['Record found', 'Acte trouvé'],
  NEGATIVE: ['No record found', 'Aucun acte trouvé'], CONFLICT: ['Conflicting evidence', 'Données contradictoires'],
  INCONCLUSIVE: ['Inconclusive', 'Non concluant'] };

const outcomeFilters = { ...outcomes, PENDING: ['Pending', 'En attente'], NEGATIVE: ['No match', 'Aucun acte'],
  CONFLICT: ['Conflict', 'Contradiction'] };

type Fields = {
  id: string; version: number; personId: string | null; eventId: string | null;
  question: string; collection: string; reference: string; notes: string; dueDate: string | null;
  status: keyof typeof statuses; priority: keyof typeof priorities; outcome: keyof typeof outcomes;
};
type Task = Fields & {
  mine: boolean; assigned: boolean; assignee: string | null; editor: string | null; createdAt: string; updatedAt: string;
};
type Draft = Fields & { assignment: 'mine' | 'keep' | 'none' };
export type TaskVisit = {
  filters?: typeof initial;
  target?: { id: string; action: 'profile' | 'event'; top: number };
};
export type TaskLinks = {
  visit: TaskVisit;
  onProfile(person: string, event?: string): void;
  onUnion(union: string, event: string): void;
};
type Props = TaskLinks & {
  treeId: string; person: TreePerson; people: Map<string, TreePerson>; families: FamilyIndex;
  seed?: { title: string; event?: string; reference: string };
  data?: ResearchData; leave: RefObject<(() => boolean) | null>;
};

// Browser Back can unmount a dialog without firing its cancel event. Recover
// interrupted edits only in the same signed-in tab and original tree/profile.
const interrupted = new WeakMap<AuthUser, Map<string, Draft>>();
const request = { credentials: 'same-origin', cache: 'no-store', redirect: 'error' } as const;
const initial = { status: '', priority: '', scope: '', outcome: '', order: '', term: '', page: 0 };

function today() {
  const now = new Date();
  return new Date(now.getTime() - now.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
}

async function readPage(endpoint: string, person: string, filters: typeof initial, signal: AbortSignal) {
  const query = new URLSearchParams({ page: String(filters.page) });
  if (filters.scope === 'person') query.set('person', person);
  if (filters.scope === 'mine') query.set('mine', '1');
  if (filters.status === 'OVERDUE') query.set('overdueBefore', today());
  else if (filters.status) query.set('status', filters.status);
  for (const key of ['priority', 'outcome', 'order'] as const)
    if (filters[key]) query.set(key, filters[key]);
  const term = filters.term.trim();
  const res = await fetch(endpoint + (term ? '/search?' : '?') + query, {
    ...request, signal, ...(term ? { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ term }) } : {}),
  });
  if (!res.ok) throw Error();
  const result = await res.json();
  if (!Array.isArray(result.tasks) || typeof result.more !== 'boolean') throw Error();
  return result as { tasks: Task[]; more: boolean };
}

export default function ResearchTasks({ treeId, person, people, data, families, leave, seed, visit, onProfile, onUnion }: Props) {
  const { lang } = useI18n();
  const { user } = useAuth();
  const fr = lang === 'fr';
  const language = fr ? 1 : 0;
  const [filters, setFilters] = useState(visit.filters ?? initial);
  const restore = useRef(visit.target);
  const downloading = useRef<AbortController | null>(null);
  const [exporting, setExporting] = useState(false);
  const [list, setList] = useState<{ tasks: Task[]; more: boolean }>();
  const [failed, setFailed] = useState(false);
  function blank(resource?: Props['seed']): Draft {
    return { id: crypto.randomUUID(), version: 0, personId: person.id, eventId: resource?.event ?? null,
      question: resource ? ((fr ? 'Consulter ' : 'Check ') + resource.title).slice(0, 240) : '',
      collection: resource?.title.slice(0, 300) ?? '', reference: resource?.reference ?? '', notes: '',
      dueDate: null, status: 'OPEN', priority: 'NORMAL', outcome: 'PENDING', assignment: 'none' };
  }
  const key = JSON.stringify([treeId, person.id]);
  const [recovered] = useState(() => user && interrupted.get(user)?.get(key));
  const [draft, setDraft] = useState<Draft | undefined>(() => recovered || (seed ? blank(seed) : undefined));
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const section = useRef<HTMLElement>(null);
  const dirty = useRef(!!recovered);
  const saving = useRef<AbortController | null>(null);
  const endpoint = '/api/trees/' + encodeURIComponent(treeId) + '/tasks';
  const stale = fr ? 'La tâche a changé. Copiez vos notes, puis annulez pour voir la dernière version.' :
    'This task changed. Copy your notes, then cancel to review the latest version.';
  const who = (id: string | null, includeBirth = true) => {
    const subject = id && people.get(id);
    if (!subject) return fr ? 'Fiche indisponible' : 'Record unavailable';
    const name = displayName(subject) || (fr ? 'Sans nom' : 'Unnamed person');
    return [name, includeBirth && subject.birthDate].filter(Boolean).join(' · ');
  };
  const events = (id: string | null) => !data || !id ? [] : [
    ...(data.people.get(id)?.events ?? []).map(e => ({ ...e, union: undefined })),
    ...families.partnerGroups(id).flatMap(u => (data.unions.get(u.id)?.events ?? []).map(e => ({ ...e, union: u.id }))),
  ].map(e => ({ id: e.id, union: e.union, type: e.type, label: [enumLabel('eventType', e.type, lang), e.dateValue, e.place].filter(Boolean).join(' · ') }));
  const options = (labels: Record<string, string[]>) => Object.entries(labels).map(([key, names]) =>
    <option key={key} value={key}>{names[language]}</option>);

  useEffect(() => {
    if (draft) return;
    const active = new AbortController();
    setFailed(false);
    setList(undefined);
    const load = () => void readPage(endpoint, person.id, filters, active.signal)
      .then(result => { if (!active.signal.aborted) setList(result); })
      .catch(() => { if (!active.signal.aborted) setFailed(true); });
    const delay = filters.term.trim() ? window.setTimeout(load, 250) : undefined;
    if (delay === undefined) load();
    return () => {
      window.clearTimeout(delay);
      active.abort();
      downloading.current?.abort();
    };
  }, [filters, draft, endpoint, person.id]);

  useLayoutEffect(() => {
    function warn(event: BeforeUnloadEvent) {
      if (dirty.current || saving.current) event.preventDefault();
    }
    window.addEventListener('beforeunload', warn);
    leave.current = () => {
      if (saving.current) return false;
      if (dirty.current && !window.confirm(fr ?
      'Abandonner les modifications de cette tâche ?' : 'Discard unsaved changes to this task?')) return false;
      dirty.current = false;
      if (user) interrupted.get(user)?.delete(key);
      return true;
    };
    return () => {
      window.removeEventListener('beforeunload', warn);
      leave.current = null;
      saving.current?.abort();
    };
  }, [fr, leave, user, key]);

  useLayoutEffect(() => {
    if (!user || !draft || !dirty.current) return;
    const cache = interrupted.get(user) ?? new Map<string, Draft>();
    cache.set(key, draft);
    interrupted.set(user, cache);
  }, [user, key, draft]);

  const editing = !!draft;
  useLayoutEffect(() => {
    const panel = section.current!;
    if (!editing && panel.querySelector('input[type=search]:focus')) return;
    panel.closest('.desk-content')?.scrollTo(0, 0);
    panel.querySelector<HTMLElement>(editing ? 'input' : 'h4')?.focus({ preventScroll: true });
  }, [editing, filters.page]);

  useLayoutEffect(() => {
    const target = restore.current;
    if (!list || !target || draft || (!data && target.action === 'event')) return;
    restore.current = undefined;
    const panel = section.current!;
    panel.closest('.desk-content')?.scrollTo(0, target.top);
    const button = [...panel.querySelectorAll<HTMLButtonElement>('[data-task]')]
      .find(el => el.dataset.task === target.id && el.dataset.action === target.action);
    button?.focus({ preventScroll: true });
  }, [draft, list, data]);

  function open(row: Task, event?: { id: string; union?: string }) {
    if (!row.personId || !people.has(row.personId)) return;
    visit.filters = filters;
    visit.target = { id: row.id, action: event ? 'event' : 'profile',
      top: section.current?.closest('.desk-content')?.scrollTop ?? 0 };
    if (event?.union) onUnion(event.union, event.id);
    else onProfile(row.personId, event?.id);
  }

  async function download() {
    if (downloading.current) return;
    const controller = new AbortController();
    downloading.current = controller;
    setExporting(true);
    setNotice('');
    const seen = new Set<string>();
    const rows = [fr
      ? ['Question', 'Personne', 'Événement', 'État', 'Priorité', 'Résultat', 'Responsable', 'Échéance', 'Collection', 'Référence', 'Notes partagées', 'Création', 'Modification', 'Modifié par']
      : ['Question', 'Person', 'Event', 'Status', 'Priority', 'Outcome', 'Assigned to', 'Due date', 'Collection', 'Reference', 'Shared notes', 'Created', 'Updated', 'Edited by']];
    try {
      for (let page = 0; ; page++) {
        const batch = await readPage(endpoint, person.id, { ...filters, page }, controller.signal);
        if (controller.signal.aborted) return;
        for (const row of batch.tasks) {
          if (seen.has(row.id)) throw Error();
          seen.add(row.id);
          const event = row.eventId && events(row.personId).find(e => e.id === row.eventId);
          rows.push([row.question, who(row.personId), event ? event.label : row.eventId ?? '',
            statuses[row.status][language], priorities[row.priority][language], outcomes[row.outcome][language],
            row.assignee || (row.assigned ? (fr ? 'Attribuée' : 'Assigned') : ''), row.dueDate ?? '', row.collection,
            row.reference, row.notes, row.createdAt, row.updatedAt, row.editor ?? '']);
        }
        if (!batch.more) break;
        if (!batch.tasks.length) throw Error();
      }
      exportCsv(fr ? 'taches-partagees.csv' : 'shared-tasks.csv', rows);
      setNotice((fr ? 'Tâches exportées' : 'Tasks exported') + ' · ' + seen.size);
    } catch {
      if (!controller.signal.aborted) setNotice(fr ? 'Exportation impossible. Réessayez.' : 'Couldn’t export tasks. Try again.');
    } finally {
      downloading.current = null;
      setExporting(false);
    }
  }

  function change(patch: Partial<Draft>) {
    dirty.current = true;
    if (draft) setDraft({ ...draft, ...patch });
  }

  function start(row?: Task) {
    dirty.current = false;
    setNotice('');
    if (row) {
      const { id, version, personId, eventId, question, collection, reference, notes, dueDate, status, priority, outcome } = row;
      setDraft({ id, version, personId, eventId, question, collection, reference, notes, dueDate, status, priority, outcome,
        assignment: row.mine ? 'mine' : row.assigned ? 'keep' : 'none' });
    } else {
      setDraft(blank());
    }
  }
  async function save() {
    if (saving.current || !user || !draft?.question.trim()) return;
    const control = new AbortController();
    saving.current = control;
    setBusy(true);
    setNotice('');
    const timer = window.setTimeout(() => control.abort(), 30000);
    try {
      const response = await fetch(endpoint, { ...request, method: 'POST', signal: control.signal,
        headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ...draft, actor: user.id }) });
      if (!response.ok) {
        setNotice(response.status === 409 ? stale : response.status === 403 || response.status === 401 ?
          (fr ? 'Accès en écriture requis. Vérifiez votre session.' : 'Edit access required. Check your session.') :
          (fr ? 'Échec de l’enregistrement. Vérifiez la fiche et les champs.' : 'Couldn’t save. Check the record and the task fields.'));
        return;
      }
      if (control.signal.aborted) return;
      dirty.current = false;
      interrupted.get(user)?.delete(key);
      setNotice(fr ? 'Tâche partagée enregistrée.' : 'Shared task saved.');
      setDraft(undefined);
      if (!draft.version) setFilters(initial);
    } catch {
      setNotice(fr ? 'Enregistrement non confirmé. Consultez les tâches avant de réessayer.' :
        'Save unconfirmed. Check the task list before trying again.');
    } finally {
      window.clearTimeout(timer);
      saving.current = null;
      setBusy(false);
    }
  }

  const day = today();
  const eventOptions = draft ? events(draft.personId) : [];
  const scope = fr ? 'Portée' : 'Scope';
  const status = fr ? 'État' : 'Status';
  const priority = fr ? 'Priorité' : 'Priority';
  const shared = fr ? 'Les éditeurs et administrateurs de cet arbre peuvent lire et modifier ces tâches.' :
    'Editors and administrators of this tree can read and edit these tasks.';
  const hasFilter = !!(filters.term || filters.scope || filters.status || filters.priority || filters.outcome || filters.order || filters.page);
  return <section className="research-tasks" ref={section} aria-labelledby="tasks-heading">
    <header>
      <h4 id="tasks-heading" tabIndex={-1}>{draft ? (draft.version ? (fr ? 'Modifier la tâche' : 'Edit task') :
        (fr ? 'Nouvelle tâche' : 'New task')) : (fr ? 'Tâches partagées' : 'Shared tasks')}</h4>
      {!draft && <button type="button" className="task-primary" onClick={() => start()}>
        <Icon name="plus" />{fr ? 'Nouvelle tâche' : 'New task'}</button>}
    </header>
    <p className="desk-reason">{shared}</p>
    {draft && recovered?.id === draft.id && dirty.current && <p className="desk-notice" role="status">{fr ?
      'Brouillon récupéré dans cet onglet. Vérifiez la tâche avant de la partager.' :
      'Draft recovered in this tab. Review it before sharing.'}</p>}
    {draft ? <form onSubmit={e => { e.preventDefault(); void save(); }}>
      <fieldset disabled={busy}>
        <legend>{who(draft.personId)}</legend>
        <label>{fr ? 'Question de recherche' : 'Research question'}
          <input required maxLength={240} value={draft.question} onChange={e => change({ question: e.target.value })} /></label>
        <label>{fr ? 'Événement' : 'Event'}
          <select value={draft.eventId ?? ''} onChange={e => change({ eventId: e.target.value || null })}>
            <option value="">{fr ? 'Aucun événement' : 'No linked event'}</option>
            {draft.eventId && !eventOptions.some(e => e.id === draft.eventId) &&
              <option value={draft.eventId}>{fr ? 'Événement lié' : 'Linked event'}</option>}
            {eventOptions.map(e => <option key={e.id} value={e.id}>{e.label}</option>)}
          </select></label>
        <div className="task-grid">
          <label>{status}<select value={draft.status} onChange={e => change({ status: e.target.value as Draft['status'] })}>
            {options(statuses)}</select></label>
          <label>{priority}<select value={draft.priority} onChange={e => change({ priority: e.target.value as Draft['priority'] })}>
            {options(priorities)}</select></label>
          <label>{fr ? 'Responsable' : 'Assigned to'}<select value={draft.assignment}
            onChange={e => change({ assignment: e.target.value as Draft['assignment'] })}>
            <option value="none">{fr ? 'À attribuer' : 'Unassigned'}</option>
            <option value="mine">{fr ? 'Moi' : 'Me'}</option>
            {list?.tasks.find(t => t.id === draft.id && t.assigned && !t.mine) &&
              <option value="keep">{fr ? 'Responsable actuel' : 'Current assignee'}</option>}
          </select></label>
        </div>
        <label>{fr ? 'Collection ou dépôt' : 'Collection or repository'}
          <input maxLength={300} value={draft.collection} onChange={e => change({ collection: e.target.value })} /></label>
        <label>{fr ? 'Cote, page ou lien' : 'Reference, page or link'}
          <input maxLength={500} value={draft.reference} onChange={e => change({ reference: e.target.value })} /></label>
        <div className="task-grid task-deadline">
          <label>{fr ? 'Résultat' : 'Research outcome'}
            <select value={draft.outcome} onChange={e => change({ outcome: e.target.value as Draft['outcome'] })}>
              {options(outcomes)}</select></label>
          <label>{fr ? 'Échéance (facultative)' : 'Due date (optional)'}
            <input type="date" min="1000-01-01" max="9999-12-31" value={draft.dueDate ?? ''}
              onChange={e => change({ dueDate: e.target.value || null })} /></label>
        </div>
        <label>{fr ? 'Notes partagées' : 'Shared notes'}
          <textarea rows={4} maxLength={5000} placeholder={fr ? 'Dates et variantes vérifiées, preuves et prochaines étapes…' :
            'Dates and spellings checked, evidence and next steps…'} value={draft.notes} onChange={e => change({ notes: e.target.value })} /></label>
      </fieldset>
      {notice && <p className="desk-notice" role="alert">{notice}</p>}
      <footer>
        <button type="button" disabled={busy} onClick={() => {
          if (!leave.current?.()) return;
          dirty.current = false; setDraft(undefined); setNotice('');
        }}>{fr ? 'Annuler' : 'Cancel'}</button>
        <button className="task-primary" disabled={busy || !draft.question.trim()} type="submit">
          {busy ? (fr ? 'Enregistrement…' : 'Saving…') : (fr ? 'Enregistrer la tâche' : 'Save task')}</button>
      </footer>
    </form> : <>
      {notice && <p className="desk-notice" role="status">{notice}</p>}
      <div className="desk-filter task-search">
        <label><Icon name="search" />
          <input type="search" autoComplete="off" spellCheck={false} maxLength={160} value={filters.term}
            aria-label={fr ? 'Rechercher dans les tâches et notes partagées' : 'Search shared tasks and notes'}
            placeholder={fr ? 'Nom, tâche ou note partagée' : 'Name, task or shared note'}
            onChange={e => { setNotice(''); setFilters({ ...filters, term: e.target.value, page: 0 }); }} />
        </label>
      </div>
      <div className="task-grid">
        <select aria-label={scope} value={filters.scope} onChange={e => setFilters({ ...filters, scope: e.target.value, page: 0 })}>
          <option value="">{fr ? 'Tout l’arbre' : 'Whole tree'}</option>
          <option value="person">{fr ? 'Cette personne' : 'This person'}</option>
          <option value="mine">{fr ? 'Mes tâches' : 'Assigned to me'}</option>
        </select>
        <select aria-label={status} value={filters.status} onChange={e => setFilters({ ...filters, status: e.target.value, page: 0 })}>
          <option value="">{fr ? 'Tous les états' : 'All statuses'}</option>{options(statuses)}
          <option value="OVERDUE">{fr ? 'En retard' : 'Overdue'}</option>
        </select>
        <select aria-label={priority} value={filters.priority} onChange={e => setFilters({ ...filters, priority: e.target.value, page: 0 })}>
          <option value="">{fr ? 'Priorités' : 'All priorities'}</option>{options(priorities)}
        </select>
        <select aria-label={fr ? 'Résultat' : 'Research outcome'} value={filters.outcome}
          onChange={e => setFilters({ ...filters, outcome: e.target.value, page: 0 })}>
          <option value="">{fr ? 'Résultats' : 'All outcomes'}</option>{options(outcomeFilters)}
        </select>
        <select aria-label={fr ? 'Trier les tâches' : 'Sort tasks'} value={filters.order}
          onChange={e => setFilters({ ...filters, order: e.target.value, page: 0 })}>
          <option value="">{fr ? 'État et priorité' : 'Status and priority'}</option>
          <option value="due">{fr ? 'Échéance' : 'Due date'}</option>
          <option value="oldest">{fr ? 'Plus anciennes' : 'Oldest first'}</option>
        </select>
        <button type="button" className="task-export" onClick={download} disabled={!list || !list.tasks.length || exporting}>
          <Icon name="download" />{exporting ? (fr ? 'Exportation…' : 'Exporting…') : (fr ? 'Exporter en CSV' : 'Export CSV')}
        </button>
      </div>
      {failed ? <div className="desk-empty"><p role="alert">{fr ? 'Impossible de lire les tâches.' : 'Couldn’t load tasks.'}</p>
        <button type="button" onClick={() => setFilters({ ...filters })}>{fr ? 'Réessayer' : 'Retry'}</button></div> :
        !list ? <p className="desk-empty" role="status">{fr ? 'Chargement…' : 'Loading…'}</p> :
        !list.tasks.length ? <div className="desk-empty"><p role="status">{hasFilter ? (fr ? 'Aucune tâche correspondante.' : 'No matching tasks.') :
          (fr ? 'Ajoutez une question de recherche pour ' : 'Add a research question for ') + who(person.id) + '.'}</p>
          {hasFilter && <button type="button" onClick={() => setFilters(initial)}>{fr ? 'Effacer les filtres' : 'Clear filters'}</button>}</div> :
          list.tasks.map(row => {
            const fact = row.eventId && events(row.personId).find(e => e.id === row.eventId);
            const overdue = row.dueDate && row.status !== 'DONE' && row.dueDate < day;
            return <article key={row.id}>
              <div className="task-summary"><span>{statuses[row.status][language]}</span>
                <span>{priorities[row.priority][language]} {fr ? 'priorité' : 'priority'}</span>
                <span>{row.mine ? (fr ? 'Moi' : 'Me') : row.assigned ? row.assignee || (fr ? 'Attribuée' : 'Assigned') :
                  (fr ? 'À attribuer' : 'Unassigned')}</span>
                {row.dueDate && <time dateTime={row.dueDate} data-overdue={overdue || undefined}>
                  {overdue ? (fr ? 'En retard' : 'Overdue') : (fr ? 'Échéance' : 'Due')} · {' '}
                  {new Date(row.dueDate).toLocaleDateString(lang, { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' })}
                </time>}
              </div>
              <h5>{row.question}</h5>
              <div className="desk-evidence task-links">
                {row.personId && people.has(row.personId) ?
                  <button type="button" data-task={row.id} data-action="profile" onClick={() => open(row)}>
                    {who(row.personId, !fact || fact.type !== 'BIRTH')}
                  </button> : who(null)}
                {fact && <button type="button" data-task={row.id} data-action="event" onClick={() => open(row, fact)}>
                  {fact.label}
                </button>}
              </div>
              {(row.collection || row.reference) && <p>{[row.collection, row.reference].filter(Boolean).join(' · ')}</p>}
              {row.outcome !== 'PENDING' && <p><strong>{outcomes[row.outcome][language]}</strong></p>}
              {row.notes && <p className="task-notes">{row.notes}</p>}
              <footer><p className="desk-reason">{[filters.order === 'oldest' ? (fr ? 'Création' : 'Created') : row.editor,
                new Date(filters.order === 'oldest' ? row.createdAt : row.updatedAt).toLocaleDateString(lang,
                { day: 'numeric', month: 'short', year: 'numeric' })].filter(Boolean).join(' · ')}</p>
                <button type="button" onClick={() => start(row)}>{fr ? 'Modifier la tâche' : 'Edit task'}</button></footer>
            </article>;
          })}
      {list && (filters.page > 0 || list.more) && <footer>
        <button type="button" disabled={!filters.page} onClick={() => setFilters({ ...filters, page: filters.page - 1 })}>
          {fr ? 'Précédent' : 'Previous'}</button>
        <span>Page {filters.page + 1}</span>
        <button type="button" disabled={!list.more} onClick={() => setFilters({ ...filters, page: filters.page + 1 })}>
          {fr ? 'Suivant' : 'Next'}</button>
      </footer>}
    </>}
  </section>;
}
