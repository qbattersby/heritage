/* Heritage. AGPL-3.0-only. */
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useI18n } from '../../lib/i18n';
import { enumLabel } from '../../lib/genealogy';
import { useAuth } from '../../lib/auth';
import { Icon } from '../Header';
import { PendingDraftError, queuePersonCorrection, settleEdits } from './editorWrites';
import './revision-history.css';

type Entry = {
  id: number; createdAt: string; actorName: string | null; actorRef: string; mine: boolean;
  undoOf: number | null; eventType: string | null; canUndo: boolean;
  changes: { field: string; before: string | null; after: string | null }[];
};
type Page = { entries: Entry[]; more: boolean };
type Props = { treeId: string; personId: string; name: string; onClose(): void; onRecordChange(): void };

export default function RevisionHistory({ treeId, personId, name, onClose, onRecordChange }: Props) {
  const { t, lang } = useI18n();
  const { user } = useAuth();
  const fr = lang === 'fr';
  const dialog = useRef<HTMLDialogElement>(null);
  const scroll = useRef<HTMLDivElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const [page, setPage] = useState<Page>();
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const busy = loading || saving;
  const [confirm, setConfirm] = useState<number>();
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const endpoint = '/api/trees/' + encodeURIComponent(treeId) + '/people/' + encodeURIComponent(personId) + '/revisions';
  const options = { credentials: 'same-origin', cache: 'no-store', redirect: 'error' } as const;
  const labels: Record<string, string> = {
    firstName: fr ? 'Prénoms' : 'Given names', lastName: t('lastNameL'), birthName: t('maidenNameL'),
    namePrefix: t('prefixL'), nameSuffix: t('suffixL'), nickname: t('nicknameL'), sex: t('sexL'),
    religion: t('religionL'), notes: t('notesL'), address: t('addressL'), email: t('emailL'),
    phone: t('phoneL'), dateValue: t('dateL'), place: t('placeL'), description: t('descriptionL'),
    dateSort: fr ? 'Date de tri' : 'Sort date', type: fr ? 'Type d’événement' : 'Event type',
  };
  function show(field: string, value: string | null) {
    if (value == null) return <em>{fr ? 'Vide' : 'Empty'}</em>;
    if (field === 'sex' || field === 'religion') return enumLabel(field, value, lang);
    if (field === 'type') return enumLabel('eventType', value, lang);
    return field === 'dateSort' ? value.slice(0, 10) : value;
  }

  async function load(older?: Page, signal?: AbortSignal) {
    setLoading(true);
    setError('');
    setConfirm(undefined);
    try {
      if (!user) throw Error();
      await settleEdits(user);
      const response = await fetch(endpoint + (older ? '?before=' + older.entries.at(-1)!.id : ''), { ...options, signal });
      if (!response.ok) throw Error();
      const result: Page = await response.json();
      if (signal?.aborted) return;
      setPage(older ? { ...result, entries: [...older.entries, ...result.entries] } : result);
    } catch {
      if (signal?.aborted) return;
      setPage(undefined);
      setError(fr ? 'Historique indisponible. Vérifiez votre accès et votre connexion.' :
        'History unavailable. Check your access and connection.');
    } finally {
      if (!signal?.aborted) setLoading(false);
    }
  }

  useLayoutEffect(() => {
    const el = dialog.current!;
    el.showModal();
    return () => el.close();
  }, []);
  useEffect(() => {
    const task = new AbortController();
    void load(undefined, task.signal);
    return () => task.abort();
  }, [endpoint, user]);

  async function restore(id: number) {
    if (busy || confirm !== id || !user) return;
    setSaving(true);
    setNotice('');
    setConfirm(undefined);
    try {
      await queuePersonCorrection(user, personId, async () => {
        const result = await fetch(endpoint + '/' + id + '/undo', {
          ...options, method: 'POST', signal: AbortSignal.timeout(20000),
          headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ actor: user.id }),
        });
        if (!result.ok) throw result;
      });
      onRecordChange();
      if (!dialog.current?.open) return;
      setNotice(fr ? 'Valeurs précédentes rétablies. Une nouvelle révision a été enregistrée.' :
        'Previous values restored. This change is now in the history.');
      setSaving(false);
      await load();
    } catch (reason) {
      setPage(undefined);
      const conflict = reason instanceof Response && reason.status === 409;
      if (conflict) onRecordChange();
      if (!dialog.current?.open) return;
      if (reason instanceof PendingDraftError) {
        setError(fr ? 'Enregistrez ou annulez vos modifications en attente dans l’éditeur.' :
          'Save or discard pending changes in the editor before restoring.');
        return;
      }
      if (reason instanceof Response && (reason.status === 401 || reason.status === 403)) {
        setError(fr ? 'Votre accès a changé. Rechargez la page pour vérifier votre compte.' :
          'Your access changed. Reload the page to check your account.');
        return;
      }
      setError(conflict
        ? fr ? 'Ce dossier a changé. Consultez la dernière révision.' : 'This record changed. Review the latest revision.'
        : fr ? 'Rétablissement non confirmé. Vérifiez l’historique.' : 'Restore unconfirmed. Check the history before trying again.');
    } finally {
      setSaving(false);
      scroll.current?.scrollTo(0, 0);
      heading.current?.focus({ preventScroll: true });
    }
  }
  const stamp = new Intl.DateTimeFormat(fr ? 'fr-CA' : 'en-CA', { dateStyle: 'medium', timeStyle: 'medium' });
  return <dialog className="revision-history" ref={dialog} aria-labelledby="revision-heading"
    onCancel={event => { event.preventDefault(); if (!saving) onClose(); }}>
    <header>
      <h2 id="revision-heading" tabIndex={-1} ref={heading}>{fr ? 'Historique des modifications' : 'Revision history'}</h2>
      <button type="button" disabled={saving} onClick={onClose} aria-label={t('close')}><Icon name="close" /></button>
    </header>
    <div className="revision-scroll" ref={scroll}>
      <h3>{name}</h3>
      <p>{fr ? 'Les éditeurs de cet arbre peuvent consulter les anciennes valeurs du profil et des événements personnels.' :
        'Tree editors can see previous values for this profile and its personal events.'}</p>
      {notice && <div className="revision-status" role="status">{notice}</div>}
      {error && <div className="revision-status" role="alert">{error}
        <button type="button" onClick={() => void load()}>{fr ? 'Actualiser' : 'Refresh history'}</button>
      </div>}
      {page && !page.entries.length && <div className="revision-status">
        {fr ? 'Aucune correction enregistrée pour cette personne.' : 'No corrections recorded for this person yet.'}
      </div>}
      {page?.entries.map(entry => {
        const author = entry.mine ? (fr ? 'Vous' : 'You') : entry.actorName || (fr ? 'Membre ' : 'Editor ') + entry.actorRef;
        const changes = entry.changes.filter(c => c.field !== 'dateSort' || !entry.changes.some(row => row.field === 'dateValue'));
        return <article key={entry.id}>
          <div className="revision-meta">
            <strong>{entry.eventType ? enumLabel('eventType', entry.eventType, lang) : fr ? 'Profil' : 'Profile'}
              {entry.undoOf && (fr ? ' · Rétablissement' : ' · Restored')}
            </strong>
            <span>{author} · <time dateTime={entry.createdAt}>{stamp.format(new Date(entry.createdAt))}</time></span>
          </div>
          {changes.map(({ field, before, after }) => <div key={field} className="revision-change">
            <h4>{labels[field] || field}</h4>
            <dl>
              <div><dt>{fr ? 'Avant' : 'Before'}</dt><dd>{show(field, before)}</dd></div>
              <div><dt>{fr ? 'Après' : 'After'}</dt><dd>{show(field, after)}</dd></div>
            </dl>
          </div>)}
          {entry.canUndo && <div className="revision-actions">
            {confirm === entry.id ? <>
              <p role="status">{fr ? 'Rétablir les valeurs précédentes dans une nouvelle révision ?' :
                'Restore the previous values in a new revision?'}</p>
              <button type="button" onClick={() => setConfirm(undefined)}>{t('cancel')}</button>
              <button type="button" className="revision-primary" onClick={() => void restore(entry.id)}>
                {fr ? 'Rétablir' : 'Restore previous values'}
              </button>
            </> : <button type="button" disabled={busy} onClick={() => setConfirm(entry.id)}>
              <Icon name="back" />{fr ? 'Annuler cette modification' : 'Undo correction'}
            </button>}
          </div>}
        </article>;
      })}
      {busy && <p role="status">{fr ? 'Chargement…' : 'Loading…'}</p>}
      {page?.more && <button type="button" className="revision-more" disabled={busy} onClick={() => void load(page)}>
        {fr ? 'Voir les révisions précédentes' : 'Show older revisions'}
      </button>}
    </div>
  </dialog>;
}
