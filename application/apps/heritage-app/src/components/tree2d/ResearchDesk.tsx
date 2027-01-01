/* Heritage, 2026-12-29. AGPL-3.0-only. */
import { lazy, Suspense, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { displayName, enumLabel } from '../../lib/genealogy';
import { useI18n } from '../../lib/i18n';
import { Icon } from '../Header';
import { Portrait } from './PersonCard';
import type { TreePerson } from './layout';
import type { FamilyIndex } from './directory';
import type { EvidenceAccess } from './research';
import { recommend, starter, type Fact, type Resource } from './discovery';
import { maxBytes, readBook, saveBook, states, validate, type Book, type Entry } from './notebook';
import type { TaskLinks } from './ResearchTasks';
import './research-desk.css';
import './section-tabs.css';

const ResearchTasks = lazy(() => import('./ResearchTasks').catch(() => ({ default: TasksUnavailable })));
const EvidenceClaims = lazy(() => import('./EvidenceClaims').catch(() => ({ default: TasksUnavailable })));
const SearchLogPanel = lazy(() => import('./SearchLogPanel').catch(() => ({ default: TasksUnavailable })));
function TasksUnavailable() {
  return <p className="desk-notice" role="alert">{useI18n().lang === 'fr' ?
    'Impossible de charger les tâches. Téléchargez votre journal privé avant de recharger la page.' :
    'Tasks could not load. Download your private log before reloading the page.'}</p>;
}

type View = 'matches' | 'library' | 'leads' | 'log' | 'tasks' | 'claims' | 'searchLog';
type Row = Pick<Resource, 'title' | 'url'> & {
  entry?: Entry; event?: string; context?: string; label: string; text: string; reason?: string; credits?: string[]; languages?: string[]; fact?: Fact;
};
type Props = TaskLinks & {
  treeId: string; person: TreePerson; people: Map<string, TreePerson>; families: FamilyIndex;
  evidence: EvidenceAccess; book: Book; update: (next: Book) => void; onClose: () => void;
};
const fold = (s: string) => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().trim();
const kinds: Record<string, string> = {
  'Civil records': 'État civil', 'Church records': 'Registres paroissiaux', Census: 'Recensement',
  Newspapers: 'Journaux', Maps: 'Cartes', Burials: 'Sépultures', Estates: 'Successions', Photographs: 'Photographies',
};
const external = { target: '_blank', rel: 'noopener noreferrer', referrerPolicy: 'no-referrer' } as const;
const directoryUrl = 'https://gist.github.com/danmunz/85b7725536aed8730d5b7f25018d78c2';

export function ResearchDesk({ treeId, person, people, families, evidence, book, update, onClose, visit, onProfile, onUnion }: Props) {
  const { lang, t } = useI18n();
  const fr = lang === 'fr';
  const [view, setView] = useState<View>(visit.target ? 'tasks' : 'matches');
  const [seed, setSeed] = useState<{ title: string; event?: string; reference: string }>();
  const [term, setTerm] = useState('');
  const [wholeLog, setWholeLog] = useState(false);
  const [activeNote, setActiveNote] = useState<Entry>();
  const [filter, setFilter] = useState('');
  const [limit, setLimit] = useState(12);
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const [files, setFiles] = useState(false);
  const dialog = useRef<HTMLDialogElement>(null);
  const upload = useRef<HTMLInputElement>(null);
  const results = useRef<HTMLDivElement>(null);
  const leaveTasks = useRef<(() => boolean) | null>(null);
  function close() {
    if (!leaveTasks.current || leaveTasks.current()) onClose();
  }
  const { data, load } = evidence;
  useEffect(() => { load(); }, [load]);
  useLayoutEffect(() => {
    const element = dialog.current!;
    element.showModal();
    return () => element.close();
  }, []);
  useLayoutEffect(() => {
    setLimit(12);
    if (results.current) results.current.scrollTop = 0;
  }, [view, term, filter, wholeLog]);
  const { facts, missing } = useMemo(() => {
    const { parentIds, own } = families.forPerson(person.id);
    const events = [...(data?.people.get(person.id)?.events ?? []),
      ...own.flatMap(u => data?.unions.get(u.id)?.events ?? [])];
    return { missing: parentIds.size < 2, facts: events.map(e => ({
      id: e.id, type: e.type, dateValue: e.dateValue ?? '', place: e.place ?? '', cited: !!e.citations.length,
    })) };
  }, [person, families, data]);
  const resources = useMemo(() => {
    const all = new Map<string, Resource>();
    for (const r of [...starter, ...book.resources ?? []]) all.set(r.country + '\n' + r.url, r);
    return [...all.values()];
  }, [book.resources]);
  const active = useMemo(() => filter && view === 'matches' ? facts.slice(+filter - 1, +filter) : facts,
    [facts, filter, view]);
  const entries = book.entries.filter(e => e.person === person.id);
  const eventLine = (f: Fact) => [enumLabel('eventType', f.type, lang), f.dateValue, f.place].filter(Boolean).join(' · ');
  const surname = fold(person.lastName || '');
  const rows = useMemo<Row[]>(() => {
    if (view === 'tasks' || view === 'claims' || view === 'searchLog') return [];
    if (view === 'log') return book.entries.filter(e => (wholeLog || e.person === person.id) && (!filter || e.status === filter))
      .map(entry => {
        const owner = people.get(entry.person);
        const name = owner ? displayName(owner) : (fr ? 'Fiche indisponible' : 'Record unavailable');
        return { ...entry, entry, label: [wholeLog && name, entry.context].filter(Boolean).join(' · '), text: '' };
      });
    if (view === 'leads') return book.leads.filter(l => !filter || l.question === filter).map(l => ({
      title: l.title, url: l.url, label: l.question, text: l.detail, credits: [l.credit],
      reason: surname && l.surnames.some(s => fold(s) === surname) ? (fr ? 'Même nom de famille' : 'Shared surname') : '',
      context: l.status === 'confirmed' ? (fr ? 'Source consultée' : 'Source checked') : (fr ? 'Piste à vérifier' : 'Research lead'),
    })).sort((a, b) => +!!b.reason - +!!a.reason);
    const from = (r: Resource): Row => ({ ...r, label: [r.country, fr ? kinds[r.kind] ?? r.kind : r.kind].filter(Boolean).join(' · '), text: r.notes });
    if (view === 'library') return resources.filter(r => !filter || r.country === filter).map(from);
    if (!data) return [];
    return recommend(resources, active, missing, lang).map(m => ({
      ...from(m.resource), reason: m.reason, fact: m.fact, event: facts.find(f => f === m.fact)?.id,
    }));
  }, [active, facts, resources, missing, data, view, filter, person, surname, book.leads, book.entries, fr, lang, wholeLog, people]);
  const words = fold(term).split(/\s+/);
  const shown = term ? rows.filter(r => {
    // Replacing the matching words must not unmount the focused textarea.
    if (r.entry && r.entry === activeNote) return true;
    const text = fold([r.title, r.label, r.text, r.url, r.reason, r.languages?.join(' '),
      r.fact && eventLine(r.fact), 'note' in r ? r.note : ''].join(' '));
    return words.every(w => text.includes(w));
  }) : rows;
  const labels = fr ? ['À chercher', 'Consulté', 'Acte trouvé', 'Incertain'] :
    ['To research', 'Checked', 'Record found', 'Inconclusive'];
  const logCount = view === 'log' && wholeLog ? book.entries.length : entries.length;
  const tabs: [View, string][] = [['matches', fr ? 'Pistes' : 'Suggestions'], ['library', fr ? 'Répertoire' : 'Directory']];
  if (book.leads.length) tabs.push(['leads', fr ? 'Dossier' : 'Findings']);
  tabs.push(['tasks', fr ? 'Tâches' : 'Tasks']);
  tabs.push(['claims', fr ? 'Assertions' : 'Claims']);
  tabs.push(['searchLog', fr ? 'Recherches' : 'Search log']);
  tabs.push(['log', (fr ? 'Journal privé' : 'Private log') + (logCount ? ' (' + logCount + ')' : '')]);
  function switchTo(next: View, resource?: Row) {
    if (view === 'tasks' && (next === view || (leaveTasks.current && !leaveTasks.current()))) return;
    if (view === 'tasks') visit.target = undefined;
    // Only the reviewed collection title and event seed a draft. Never copy a private
    // note or a custom directory URL that could contain a personal access token.
    setSeed(resource ? { title: resource.title, event: resource.event,
      reference: starter.some(r => r.url === resource.url) ? resource.url : '' } : undefined);
    setView(next); setWholeLog(false); setTerm(''); setFilter(''); setFiles(false); setNotice('');
  }
  function record(row: Row, entry: Entry | undefined, patch?: Partial<Entry>) {
    const next = book.entries.filter(e => e !== entry);
    const index = entry ? book.entries.indexOf(entry) : 0;
    if (patch) {
      const item: Entry = { person: person.id, event: row.event, context: row.fact ? eventLine(row.fact).slice(0, 1000) : row.label, title: row.title, url: row.url, status: 'todo', note: '', ...entry, ...patch };
      next.splice(index, 0, item);
    }
    const candidate = { ...book, entries: next };
    try {
      validate(candidate, treeId);
      setNotice('');
      if (term && view === 'log' && patch?.note !== undefined) setActiveNote(next[index]);
      update(candidate);
    } catch {
      setNotice(fr ? 'Modification refusée. Vérifiez la taille du fichier et les caractères de la note.' :
        'Change not saved. Check the file size or remove special control characters from your note.');
      results.current?.scrollTo(0, 0);
    }
  }
  async function read(file: File) {
    setBusy(true);
    try {
      if (file.size > maxBytes) throw Error();
      const value = JSON.parse(await file.text());
      if (!dialog.current?.open) return;
      const next = readBook(value, treeId, book, people);
      validate(next, treeId);
      if (value.tree != null && book.entries.length && !window.confirm(fr ?
        'Remplacer le journal de cet arbre par celui du fichier ?' : 'Replace this tree’s current log with the log from this file?')) return;
      update(next);
      switchTo(!value.format ? 'library' : next.leads.length ? 'leads' : next.entries.length ? 'log' : 'library');
      const count = next.resources?.length;
      setNotice(count === 1 ? (fr ? 'Une ressource importée dans cet onglet.' : '1 resource imported in this tab.') :
        count ? (fr ? count + ' ressources importées dans cet onglet.' : count + ' resources imported in this tab.') :
        (fr ? 'Fichier ouvert dans cet onglet.' : 'File opened in this tab.'));
    } catch {
      setNotice(fr ? 'Fichier incompatible. Choisissez un répertoire ou un journal de cet arbre (8 Mo maximum).' :
        'Couldn’t open this file. Choose a directory or a research file for this tree, up to 8 MB.');
    } finally { setBusy(false); }
  }
  const options = view === 'matches' ? facts.map((f, i) => [String(i + 1), eventLine(f)]) :
    view === 'library' ? [...new Set(resources.map(r => r.country))].sort().map(c => [c, c]) :
    view === 'leads' ? [...new Set(book.leads.map(l => l.question))].map(q => [q, q]) :
    view === 'log' ? states.map((s, i) => [s, labels[i]]) : [];
  const all = view === 'matches' ? (fr ? 'Tous les événements' : 'All events') :
    view === 'leads' ? (fr ? 'Toutes les questions' : 'All questions') :
    view === 'library' ? (fr ? 'Tous les lieux' : 'All places') : (fr ? 'Tous les états' : 'All statuses');
  const summary = view === 'leads' ? (fr ? 'Toutes les pistes du fichier. Un nom commun ne prouve aucun lien.' :
    'All questions in this file. A shared surname alone cannot establish a relationship.') :
    view === 'library' ? (fr ? 'Les liens ouvrent un nouvel onglet sans transmettre le profil.' :
      'Links open in a new tab. Heritage sends no profile details.') :
    view === 'log' ? (fr ? 'Enregistrez le fichier avant de quitter cet arbre. Le journal reste dans cet onglet.' :
      'Download your file before leaving the tree. Your log lives only in this tab.') :
    (fr ? 'Vérifiez les actes avant de citer une source.' : 'Check the original record before citing it.');
  return <dialog className="research-desk" ref={dialog} aria-labelledby="desk-title"
    onCancel={e => { e.preventDefault(); close(); }} onClick={e => { if (e.target === dialog.current) close(); }}>
    <div className="desk-shell">
      <header className="desk-heading">
        <h2 id="desk-title"><Icon name="guide" />{fr ? 'Recherche' : 'Research'}</h2>
        {view !== 'tasks' && view !== 'claims' && view !== 'searchLog' && <button type="button" aria-expanded={files} aria-controls="desk-files" onClick={() => { setFiles(!files); setNotice(''); results.current?.scrollTo(0, 0); }}>
          <Icon name="sources" />{fr ? 'Fichiers' : 'Files'}
        </button>}
        <button type="button" aria-label={t('close')} onClick={close}><Icon name="close" /></button>
      </header>
      <div className="desk-content" ref={results}>
        <div className="desk-tools" id="desk-files" hidden={!files}>
          <p>{fr ? 'Ouvrez un fichier de recherche ou le répertoire JSON de ' :
            'Open a research file or the JSON directory from '}<a {...external} href={directoryUrl}>Dan Munz</a>.
            {' '}{fr ? 'Gardez ce fichier privé. Il peut contenir des données familiales.' :
              'Keep downloads private. They can include family notes and record IDs.'}</p>
          <div><input ref={upload} type="file" hidden accept=".json,application/json" onChange={e => {
            const file = e.target.files?.[0]; e.target.value = ''; if (file) void read(file);
          }} />
          <button type="button" disabled={busy} onClick={() => upload.current?.click()}><Icon name="upload" />
            {fr ? 'Ouvrir un fichier' : 'Open file'}</button>
          <button type="button" disabled={busy} onClick={() => saveBook(book, treeId)}><Icon name="download" />
            {fr ? 'Télécharger' : 'Download research'}</button></div>
        </div>
        {notice && <p role="status" className="desk-notice">{notice}</p>}
        <section className="desk-person">
          <Portrait person={person} />
          <div><h3>{displayName(person) || (fr ? 'Sans nom' : 'Unnamed person')}</h3>
            {data && <p>{fr ? 'Événements sans citation' : 'Uncited events'} · {facts.filter(f => !f.cited).length}
              {missing && (fr ? ' · Parents à vérifier' : ' · Parentage to review')}</p>}</div>
        </section>
        <nav className="desk-nav section-tabs" data-sections={tabs.length} aria-label={fr ? 'Recherche' : 'Research'}>
          {tabs.map(([key, name]) => <button key={key} type="button" aria-pressed={view === key}
            onClick={() => switchTo(key)} aria-label={key === 'log' ? name : undefined}>
            {key === 'log' ? <><span className="desk-log-full">{name}</span>
              <span className="desk-log-short">{fr ? 'Journal' : 'Log'}</span></> : name}
          </button>)}
        </nav>
        {view === 'matches' && !!surname && book.leads.some(l => l.surnames.some(s => fold(s) === surname)) &&
          <button type="button" className="desk-related" onClick={() => switchTo('leads')}>
            <Icon name="sources" />{fr ? 'Voir les recherches pour ce nom' : 'See findings for this surname'}
          </button>}
        {view === 'tasks' ?
          <Suspense fallback={<p className="desk-notice" role="status">{fr ? 'Chargement des tâches…' : 'Loading tasks…'}</p>}>
            <ResearchTasks treeId={treeId} person={person} people={people} families={families}
              data={data} leave={leaveTasks} seed={seed} visit={visit} onProfile={onProfile} onUnion={onUnion} />
          </Suspense> : view === 'claims' ?
          <Suspense fallback={<p className="desk-notice" role="status">{fr ? 'Chargement des assertions…' : 'Loading claims…'}</p>}>
            <EvidenceClaims treeId={treeId} person={person} people={people} data={data} />
          </Suspense> : view === 'searchLog' ?
          <Suspense fallback={<p className="desk-notice" role="status">{fr ? 'Chargement du journal…' : 'Loading search log…'}</p>}>
            <SearchLogPanel treeId={treeId} person={person} people={people} />
          </Suspense> : <>
        <div className="desk-filter">
          <label><Icon name="search" /><input type="search" autoComplete="off" spellCheck={false}
            placeholder={view === 'log' ? (fr ? 'Rechercher une note privée' : 'Search private notes') :
              (fr ? 'Filtrer les résultats' : 'Search these results')}
            aria-label={view === 'log' ? (fr ? 'Rechercher une note privée' : 'Search private notes') :
              (fr ? 'Filtrer les résultats' : 'Search these results')} value={term} onChange={e => setTerm(e.target.value)} /></label>
          {view === 'log' && <select aria-label={fr ? 'Portée du journal privé' : 'Private log scope'}
            value={wholeLog ? 'tree' : 'person'} onChange={e => setWholeLog(e.target.value === 'tree')}>
            <option value="person">{fr ? 'Cette personne' : 'This person'}</option>
            <option value="tree">{fr ? 'Tout l’arbre' : 'Whole tree'}</option>
          </select>}
          {!!options.length && <select aria-label={all} value={filter} onChange={e => setFilter(e.target.value)}>
            <option value="">{all}</option>{options.map(([id, name]) => <option key={id} value={id}>{name}</option>)}
          </select>}
        </div>
        <div className="desk-count"><strong aria-live="polite">{shown.length} {fr ? 'résultat' : 'result'}{shown.length === 1 ? '' : 's'}</strong>
          <p>{summary}</p></div>
        {view === 'matches' && !data ? <div className="desk-empty">{evidence.error ?
          <button type="button" onClick={load}>{fr ? 'Réessayer' : 'Retry loading events'}</button> :
          <p role="status">{fr ? 'Lecture des événements…' : 'Reading events…'}</p>}</div> :
          !shown.length ? <div className="desk-empty"><p>{term || filter ? (fr ? 'Aucun résultat.' : 'No matching results.') :
            view === 'log' ? (fr ? 'Choisissez un état pour commencer votre journal.' : 'Choose a status on a resource to start a log for this person.') :
            (fr ? 'Aucune piste précise. Parcourez le répertoire.' : 'No close matches. Browse the directory by place or collection.')}</p>
            <button type="button" onClick={() => switchTo(term || filter ? view : 'library')}>
              {term || filter ? (fr ? 'Effacer les filtres' : 'Clear filters') : (fr ? 'Répertoire' : 'Browse directory')}</button>
          </div> : shown.slice(0, limit).map((row, i) => {
            const item = row.entry ?? entries.find(e => e.url === row.url && e.title === row.title && e.event === row.event);
            const host = new URL(row.url).hostname.replace(/^www\./, '');
            return <article key={JSON.stringify([view, row.label, row.url, row.title, i])}>
              {row.label && <p className="desk-kicker">{row.label}</p>}
              <h4 lang={starter.some(r => r.title === row.title) ? 'en' : undefined}>{row.title}</h4>
              {row.fact && <p className="desk-evidence">{eventLine(row.fact)}</p>}
              {(view === 'leads' || row.reason) && <p className="desk-reason">
                {[view === 'leads' && row.context, row.reason].filter(Boolean).join(' · ')}</p>}
              {row.text && <p lang={starter.some(r => r.title === row.title) ? 'en' : undefined}>{row.text}</p>}
              {!!row.credits?.length && <details><summary className="record-disclosure">{fr ? 'Provenance' : 'Credits'}{row.languages?.length ? ' · ' + row.languages.join(', ') : ''}</summary>
                {row.credits.map((credit, ix) => <p key={ix}>{credit}</p>)}</details>}
              <div className="desk-actions">
                {(view === 'matches' || view === 'library') &&
                  <button className="desk-share-task" type="button" disabled={busy} onClick={() => switchTo('tasks', row)}>
                    <Icon name="plus" />{fr ? 'Tâche partagée' : 'Shared task'}</button>}
                <a {...external} href={row.url} title={row.url} aria-label={row.title + ' · ' + host + (fr ? ' (nouvel onglet)' : ' (new tab)')}>
                  <Icon name="sources" />{host}</a>
                {(view !== 'leads' || row.reason) && <select disabled={busy} value={item?.status ?? ''} aria-label={(fr ? 'État' : 'Status') + ' · ' + row.title}
                  onChange={e => {
                    const status = e.target.value as Entry['status'];
                    if (!status && item?.note && !window.confirm(fr ? 'Supprimer cette note ?' : 'Remove this research note?')) return;
                    record(row, item, status ? { status } : undefined);
                  }}>
                  <option value="">{item ? (fr ? 'Retirer' : 'Remove from log') : (fr ? 'Journal privé' : 'Private log')}</option>
                  {states.map((s, ix) => <option key={s} value={s}>{labels[ix]}</option>)}
                </select>}
              </div>
              {item && <label className="desk-note">{fr ? 'Note privée' : 'Private note'}
                <textarea autoComplete="off" spellCheck={false} disabled={busy} rows={2} maxLength={3000} value={item.note}
                  placeholder={fr ? 'Page, cote, noms vérifiés…' : 'Page, reference, spellings checked…'}
                  onBlur={() => setActiveNote(undefined)} onChange={e => record(row, item, { note: e.target.value })} />
                {view !== 'log' && <small>{fr ? 'Fichiers · Téléchargez avant de quitter l’arbre.' : 'Use Files to download before leaving this tree.'}</small>}</label>}
            </article>;
          })}
        {shown.length > limit && <button type="button" className="desk-more" onClick={() => setLimit(n => n + 24)}>
          {fr ? 'Afficher plus' : 'Show more'}</button>}
        </>}
      </div>
    </div>
  </dialog>;
}
