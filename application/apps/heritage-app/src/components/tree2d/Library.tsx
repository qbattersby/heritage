// Heritage. AGPL-3.0-only.
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useAuth } from '../../lib/auth';
import { displayName, enumLabel } from '../../lib/genealogy';
import { useI18n } from '../../lib/i18n';
import { Icon } from '../Header';
import { Portrait, birthLabel } from './PersonCard';
import type { TreePerson, TreeUnion } from './layout';
import type { EvidenceAccess, ResearchEvent } from './research';
import { exactDate } from './timeline/years';
import './research-desk.css';
import './section-tabs.css';
import './record-library.css';

type Tab = 'saved' | 'recent' | 'dates';
type Mark = { personId?: string; unionId?: string; eventId?: string };
type Changed = { id: string; updatedAt: string };
type Row = { name: string; label: string; id: string; family: boolean; event?: ResearchEvent; stamp?: string; editedAt?: string };
export type LibraryVisit = { tab?: Tab; month?: number; top?: number; focus?: string; limit?: number };
type Props = {
  treeId: string; person: TreePerson; people: Map<string, TreePerson>; unions: TreeUnion[];
  evidence: EvidenceAccess; visit: LibraryVisit; onClose(): void;
  onProfile(id: string, event?: string): void; onUnion(id: string, event?: string): void;
};
const kind = (row: Row) => row.event ? 'event' : row.family ? 'union' : 'person';
const key = (row: Row) => kind(row) + '/' + (row.event?.id ?? row.id);

export default function Library({ treeId, person, people, unions, evidence, visit, onClose, onProfile, onUnion }: Props) {
  const { lang, t } = useI18n();
  const fr = lang === 'fr';
  const { user } = useAuth();
  const { data, load } = evidence;
  const tabs = { saved: fr ? 'Signets' : 'Bookmarks', recent: fr ? 'Modifications' : 'Recent changes', dates: fr ? 'Calendrier' : 'Calendar' };
  const [tab, setTab] = useState<Tab>(visit.tab ?? 'saved');
  const [month, setMonth] = useState(visit.month ?? 0);
  const [limit, setLimit] = useState(visit.limit ?? 30);
  const [choice, choose] = useState('');
  const [marks, setMarks] = useState<Mark[]>();
  const [latest, setLatest] = useState<Changed[]>();
  const [retry, reload] = useState(0);
  const [error, setError] = useState(false);
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState('');
  const dialog = useRef<HTMLDialogElement>(null);
  const body = useRef<HTMLDivElement>(null);
  const selected = useRef<HTMLButtonElement>(null);
  const restored = useRef(false);
  const endpoint = '/api/trees/' + encodeURIComponent(treeId) + '/';
  useLayoutEffect(() => {
    const el = dialog.current!;
    el.showModal();
    return () => el.close();
  }, []);
  useEffect(() => {
    setError(false);
    if (tab === 'dates') return;
    const controller = new AbortController();
    let mounted = true;
    const timeout = setTimeout(() => controller.abort(), 15000);
    void fetch(endpoint + (tab === 'recent' ? 'recent' : 'bookmarks'), {
      signal: controller.signal, cache: 'no-store', redirect: 'error',
    }).then(async response => {
      if (!response.ok) throw Error();
      const result = await response.json();
      if (mounted) (tab === 'recent' ? setLatest : setMarks)(result);
    }).catch(() => { if (mounted) setError(true); }).finally(() => clearTimeout(timeout));
    return () => { mounted = false; controller.abort(); clearTimeout(timeout); };
  }, [tab, endpoint, retry]);
  useEffect(() => { if (tab !== 'recent') load(); }, [tab, retry, load]);
  const ready = tab === 'recent' ? !!latest : !!data && (tab === 'dates' || !!marks);
  const failed = error || (tab !== 'recent' && evidence.error);
  useLayoutEffect(() => {
    if (!ready || restored.current) return;
    restored.current = true;
    body.current!.scrollTop = visit.top ?? 0;
    if (selected.current) selected.current.focus({ preventScroll: true });
    else if (!dialog.current?.contains(document.activeElement)) dialog.current?.querySelector("button")?.focus();
  }, [ready, visit]);

  const months = useMemo(() => Array.from({ length: 12 }, (_, m) =>
    new Date(2000, m, 1).toLocaleDateString(lang, { month: 'long' })), [lang]);
  const { rows, options } = useMemo(() => {
    const name = (id: string) => displayName(people.get(id)) || (fr ? 'Sans nom' : 'Unnamed');
    const profile = (id: string): Row => ({ id, family: false, name: name(id),
      label: [fr ? 'Profil' : 'Profile', birthLabel(people.get(id)?.birthDate, fr)].filter(Boolean).join(' · ') });
    const options: Row[] = [], rows: Row[] = [];
    if (tab === 'recent') {
      const fmt = new Intl.DateTimeFormat(lang, { dateStyle: 'medium', timeStyle: 'short' });
      for (const item of latest ?? []) if (people.has(item.id))
        rows.push({ ...profile(item.id), editedAt: item.updatedAt,
          label: fmt.format(new Date(item.updatedAt)).replace(/ (AM|PM)$/, '\u00a0$1') });
      return { rows, options };
    }
    if (!data) return { rows, options };
    const wanted = new Set(marks?.map(m => m.eventId));
    const index = new Map<string, Row>();
    const shortDate = new Intl.DateTimeFormat(lang, { day: "numeric", month: "short" });
    const dates: { row: Row; order: number }[] = [];
    function add(base: Row, events: ResearchEvent[], current: boolean) {
      if (tab === 'saved' && current) options.push(base);
      if (base.family) index.set(key(base), base);
      for (const event of events) {
        if (tab === 'dates') {
          if (event.type !== (base.family ? 'MARRIAGE' : 'BIRTH')) continue;
          const date = exactDate(event.dateValue);
          if (!date?.day || (month && date.month !== month)) continue;
          const title = base.family ? (fr ? 'Anniversaire de mariage' : 'Wedding anniversary') : (fr ? 'Anniversaire' : 'Birthday');
          const stamp = shortDate.format(new Date(2000, date.month - 1, date.day));
          dates.push({ row: { ...base, event, stamp, label: title + ' · ' + date.year }, order: date.month * 100 + date.day });
        } else if (current || wanted.has(event.id)) {
          const label = [enumLabel('eventType', event.type, lang), event.dateValue, event.place].filter(Boolean).join(' · ');
          const row = { ...base, event, label };
          index.set(key(row), row);
          if (current) options.push(row);
        }
      }
    }
    for (const owner of data.people.values()) if (people.has(owner.id)) add(profile(owner.id), owner.events, owner.id === person.id);
    for (const u of unions) {
      const title = u.partnerIds.map(name).join(' & ') || (fr ? 'Union sans partenaire' : 'Union without partners');
      add({ id: u.id, family: true, name: title, label: fr ? 'Famille' : 'Family' },
        data.unions.get(u.id)?.events ?? [], u.partnerIds.includes(person.id));
    }
    if (tab === 'dates') {
      dates.sort((a, b) => a.order - b.order || a.row.name.localeCompare(b.row.name, lang));
      for (const date of dates) rows.push(date.row);
    } else for (const m of marks ?? []) {
      const row = m.personId && people.has(m.personId) ? profile(m.personId) :
        index.get(m.eventId ? 'event/' + m.eventId : 'union/' + m.unionId);
      if (row) rows.push(row);
    }
    return { rows, options };
  }, [data, person, people, unions, marks, latest, tab, month, lang, fr]);
  const target = options.find(row => key(row) === choice) ?? options[0];
  const bookmarked = target && rows.some(row => key(row) === key(target));
  async function change(row: Row, saved: boolean) {
    if (!user || saving || !marks) return;
    setSaving(true); setNotice('');
    const id = row.event?.id ?? row.id;
    const field = row.event ? 'eventId' : row.family ? 'unionId' : 'personId';
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 15000);
    try {
      const response = await fetch(endpoint + 'bookmarks', {
        method: 'POST', redirect: 'error', signal: controller.signal, headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ actor: user.id, kind: kind(row), id, saved }),
      });
      if (!response.ok) throw Error();
      const rest = marks.filter(m => m[field] !== id);
      setMarks(saved ? [{ [field]: id }, ...rest] : rest);
      if (!dialog.current?.contains(document.activeElement)) body.current?.querySelector("select")?.focus({ preventScroll: true });
      setNotice(saved ? (fr ? 'Signet ajouté.' : 'Bookmark added.') : (fr ? 'Signet retiré.' : 'Bookmark removed.'));
    } catch { setNotice(fr ? 'Modification non confirmée. Rouvrez les signets.' : 'Change unconfirmed. Reopen bookmarks to check.'); }
    finally { clearTimeout(timeout); setSaving(false); }
  }
  function open(row: Row) {
    Object.assign(visit, { tab, month, limit, focus: key(row), top: body.current!.scrollTop });
    (row.family ? onUnion : onProfile)(row.id, row.event?.id);
  }
  return <dialog ref={dialog} className="research-desk record-library" aria-labelledby="library-heading"
    onCancel={e => { e.preventDefault(); onClose(); }}>
    <div className="desk-shell">
      <header className="desk-heading">
        <h2 id="library-heading"><Icon name="bookmark" />{fr ? 'Signets et dates' : 'Bookmarks & dates'}</h2>
        <button aria-label={t('close')} onClick={onClose}><Icon name="close" /></button>
      </header>
      <div className="desk-content" ref={body}>
        <div className="desk-nav section-tabs" role="group" aria-labelledby="library-heading">{(Object.keys(tabs) as Tab[]).map(id =>
          <button key={id} aria-pressed={tab === id} disabled={saving} onClick={() => {
            if (id !== tab) { setMarks(undefined); setLatest(undefined); }
            setTab(id); setNotice(''); setLimit(30); body.current!.scrollTop = 0;
          }}>{tabs[id]}</button>)}</div>
        {failed ? <div className="desk-empty" role="alert">{fr ? 'Données indisponibles.' : 'Records unavailable.'}
          <button onClick={() => reload(n => n + 1)}>{fr ? 'Réessayer' : 'Try again'}</button></div>
        : !ready ? <p role="status" className="desk-empty">{fr ? 'Chargement…' : 'Loading…'}</p>
        : <>
          {tab === 'saved' && target && <>
            <div className="desk-person"><Portrait person={person} /><div><h3>{displayName(person)}</h3>
              <p>{fr ? 'Vous seul voyez vos signets.' : 'Only you can see your bookmarks.'}</p></div></div>
            <div className="desk-filter">
              <select aria-label={fr ? 'Fiche à ajouter' : 'Record to bookmark'} value={key(target)} onChange={e => { choose(e.target.value); setNotice(''); }}>
                {options.map(row => <option key={key(row)} value={key(row)}>{row.label}{row.family && ' · ' + row.name}</option>)}
              </select>
              <button className="library-save" disabled={saving || bookmarked} onClick={() => change(target, true)}>
                <Icon name={bookmarked ? 'check' : 'plus'} />{bookmarked ? (fr ? 'Ajouté' : 'Bookmarked') : (fr ? 'Ajouter' : 'Add bookmark')}
              </button>
            </div>
            <span role="status" className="library-status">{notice}</span>
          </>}
          {tab === 'dates' && <div className="desk-filter">
            <select aria-label={fr ? 'Mois' : 'Month'} value={month} onChange={e => { setMonth(+e.target.value); setLimit(30); }}>
              <option value="0">{fr ? 'Tous les mois' : 'All months'}</option>
              {months.map((m, i) => <option key={i} value={i+1}>{m}</option>)}
            </select>
            <p>{fr ? 'Naissances et mariages avec une date complète.' : 'Birthdays and weddings with a full recorded date.'}</p>
          </div>}
          {tab === 'recent' && <p className="library-caption">{fr ? 'Les 50 dernières fiches modifiées, événements personnels compris.' : 'Up to 50 recently changed profiles, including personal event edits.'}</p>}
          {!rows.length && <p className="desk-empty">{tab === 'saved' ? (fr ? 'Ajoutez un profil, une famille ou un événement pour le retrouver ici.' :
            'Bookmark a profile, family or event to return to it here.') : (fr ? 'Aucune fiche.' : 'No matching records.')}</p>}
          {rows.slice(0, limit).map(row => <div className="library-row" key={key(row)}>
            <button className="library-link" ref={visit.focus === key(row) ? selected : null} onClick={() => open(row)}>
              {row.stamp ? <span className="library-date">{row.stamp}</span> : row.family ? <Icon name="family" /> : <Portrait person={people.get(row.id)!} />}
              {row.editedAt ? <span>
                <span className="library-identity"><strong>{row.name}</strong>
                  {people.get(row.id)?.birthDate && <small>{birthLabel(people.get(row.id)?.birthDate, fr)}</small>}
                </span>
                <time dateTime={row.editedAt}>{row.label}</time>
              </span> : <span><strong>{row.name}</strong><small>{row.label}</small></span>}
              <Icon name="next" />
            </button>
            {tab === 'saved' && <button disabled={saving} aria-label={(fr ? 'Retirer' : 'Remove') + ' · ' + row.name + ' · ' + row.label}
              onClick={() => change(row, false)}>{fr ? 'Retirer' : 'Remove'}</button>}
          </div>)}
          {rows.length > limit && <button className="desk-more" onClick={() => setLimit(limit + 30)}>{fr ? 'Voir plus' : 'Show more'}</button>}
        </>}
      </div>
    </div>
  </dialog>;
}
