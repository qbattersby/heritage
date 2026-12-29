// Heritage. Added 2026-12-29. AGPL-3.0-only.
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { useI18n } from '../lib/i18n';
import { FormError, fieldLabelClass, inputClass } from './forms';
import { accountButtonClass } from './passkey-client';
import './backup-account.css';

const backupPath = '/api/auth/administration/backups';

type BackupStatus = {
  state: 'idle' | 'running' | 'complete' | 'failed';
  lastCompletedAt: string | null;
};

const text = {
  en: {
    heading: 'Backups',
    summary: 'Back up the entire installation, including the database with all trees and accounts, original media files, and the matching Heritage source code.',
    gedcom: 'To export a single tree, use GEDCOM export from that tree’s menu.',
    storage: 'The latest successful backup stays in a protected Docker volume on your server. Each successful backup replaces the previous one.',
    collect: 'Run this command from your Heritage folder on the server to save a private copy as a file.',
    create: 'Create backup',
    confirm: 'Confirm backup',
    confirmHelp: 'Enter your current password to start. You can leave this page while Heritage runs the backup.',
    replace: 'Once complete, this backup replaces your previous quick backup.',
    password: 'Current password',
    cancel: 'Cancel',
    starting: 'Starting backup…',
    checking: 'Checking backup status…',
    running: 'Creating backup…',
    complete: 'Backup complete',
    failed: 'Backup failed. Check your server and try again.',
    last: 'Last successful backup',
    empty: 'No successful backup yet.',
    retry: 'Check status again',
    readError: 'Backup status is unavailable right now.',
    retrying: 'Heritage will check again in a moment.',
    unconfirmed: 'Heritage couldn’t confirm that the backup started. Check the backup status before trying again.',
    access: 'Your session no longer has administrator access. Sign in again to continue.',
    wrongPassword: 'Check your current password and try again.',
    cooldown: 'Please wait a few minutes before trying again.',
    unavailable: 'Your server couldn’t start the backup. Check your server and try again.',
  },
  fr: {
    heading: 'Sauvegardes',
    summary: 'Sauvegardez toute l’installation, y compris la base de données avec tous les arbres et les comptes, les fichiers médias originaux et le code source de la version installée de Heritage.',
    gedcom: 'Pour exporter un seul arbre, utilisez l’exportation GEDCOM dans le menu de cet arbre.',
    storage: 'La dernière sauvegarde réussie est conservée dans un volume Docker protégé sur votre serveur. Chaque sauvegarde réussie remplace la précédente.',
    collect: 'Exécutez cette commande depuis le dossier Heritage sur votre serveur pour en conserver une copie dans un fichier privé.',
    create: 'Créer une sauvegarde',
    confirm: 'Confirmer la sauvegarde',
    confirmHelp: 'Saisissez votre mot de passe actuel pour commencer. Vous pouvez quitter cette page pendant la sauvegarde.',
    replace: 'Une fois terminée, cette sauvegarde remplacera la sauvegarde rapide précédente.',
    password: 'Mot de passe actuel',
    cancel: 'Annuler',
    starting: 'Démarrage de la sauvegarde…',
    checking: 'Vérification de l’état de la sauvegarde…',
    running: 'Sauvegarde en cours…',
    complete: 'Sauvegarde terminée',
    failed: 'La sauvegarde a échoué. Vérifiez votre serveur et réessayez.',
    last: 'Dernière sauvegarde réussie',
    empty: 'Aucune sauvegarde réussie pour le moment.',
    retry: 'Revérifier l’état',
    readError: 'L’état de la sauvegarde est temporairement indisponible.',
    retrying: 'Heritage réessaiera dans un instant.',
    unconfirmed: 'Heritage n’a pas pu confirmer le démarrage de la sauvegarde. Vérifiez son état avant de réessayer.',
    access: 'Votre session ne dispose plus des droits d’administration. Reconnectez-vous pour continuer.',
    wrongPassword: 'Vérifiez votre mot de passe actuel et réessayez.',
    cooldown: 'Patientez quelques minutes avant de réessayer.',
    unavailable: 'Votre serveur n’a pas pu lancer la sauvegarde. Vérifiez votre serveur et réessayez.',
  },
};

type SubmitError = 'wrongPassword' | 'access' | 'cooldown' | 'unavailable';
type ReadError = 'access' | 'readError';

const requestOptions: RequestInit = { credentials: 'same-origin', cache: 'no-store', redirect: 'error' };

function readBackupStatus(response: Response): Promise<BackupStatus> {
  return response.json().then(data => {
    if (!data || !['idle', 'running', 'complete', 'failed'].includes(data.state) ||
      (data.lastCompletedAt !== null && (typeof data.lastCompletedAt !== 'string' || !Number.isFinite(Date.parse(data.lastCompletedAt))))) {
      throw new Error('Invalid backup status');
    }
    return { state: data.state, lastCompletedAt: data.lastCompletedAt };
  });
}

export default function BackupAccount({ email, instance }: { email: string; instance?: string }) {
  const { lang } = useI18n();
  const labels = text[lang];
  const dialog = useRef<HTMLDialogElement>(null);
  const password = useRef<HTMLInputElement>(null);
  const statusLine = useRef<HTMLDivElement>(null);
  const [backup, setBackup] = useState<BackupStatus | null>(null);
  const [readError, setReadError] = useState<ReadError | null>(null);
  const [readRequest, setReadRequest] = useState<{ running: boolean; previousCompletion?: string | null } | null>({ running: false });
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<SubmitError | null>(null);
  const unconfirmed = readRequest?.previousCompletion !== undefined;

  useEffect(() => {
    if (!readRequest) return;
    const controller = new AbortController();
    const { signal } = controller;
    const { previousCompletion } = readRequest;
    let rechecks = previousCompletion !== undefined ? 2 : 0;
    let retryRunning = readRequest.running;
    let poll: number | undefined;

    async function read() {
      try {
        const response = await fetch(backupPath, { ...requestOptions, signal });
        if (signal.aborted) return;
        if (response.status === 401 || response.status === 403) {
          setBackup(null);
          setReadError('access');
          setReadRequest(null);
          return;
        }
        if (!response.ok) throw new Error('Backup status unavailable');
        const status = await readBackupStatus(response);
        if (signal.aborted) return;
        retryRunning = status.state === 'running';
        setBackup(status);
        setReadError(null);
        // A lost POST may be followed by a read of the previous successful backup.
        if (previousCompletion !== undefined && (retryRunning || (status.lastCompletedAt &&
          (previousCompletion === null || Date.parse(status.lastCompletedAt) > Date.parse(previousCompletion))))) {
          setReadRequest(retryRunning ? { running: true } : null);
          return;
        }
      } catch {
        if (signal.aborted) return;
        setReadError('readError');
      }
      if (retryRunning || rechecks-- > 0) poll = window.setTimeout(() => void read(), 2000);
    }

    if (retryRunning) poll = window.setTimeout(() => void read(), 2000);
    else void read();
    return () => {
      controller.abort();
      window.clearTimeout(poll);
    };
  }, [readRequest]);

  function resetDialog() {
    if (password.current) password.current.value = '';
    setSubmitError(null);
  }

  function refreshAfterSubmit(running: boolean, previousCompletion?: string | null) {
    setReadRequest({ running, previousCompletion });
    dialog.current?.close();
    statusLine.current?.focus();
  }

  async function startBackup(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const field = password.current;
    if (submitting || !field) return;
    const currentPassword = field.value;
    field.value = '';
    setSubmitting(true);
    setSubmitError(null);
    try {
      const response = await fetch(backupPath, {
        ...requestOptions,
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ currentPassword }),
      });
      if (response.status === 202) {
        const status = await readBackupStatus(response);
        setBackup(status);
        refreshAfterSubmit(status.state === 'running');
      } else if (response.status === 409) {
        setBackup(previous => ({ state: 'running', lastCompletedAt: previous?.lastCompletedAt ?? null }));
        refreshAfterSubmit(true);
      } else if (response.status === 401 || response.status === 403) {
        const body = response.status === 403 ? await response.json().catch(() => null) : null;
        if (body?.code === 'CURRENT_PASSWORD') setSubmitError('wrongPassword');
        else {
          setBackup(null);
          setSubmitError('access');
          setReadError('access');
          setReadRequest(null);
        }
      } else if (response.status >= 500) {
        throw new Error('Backup start could not be verified');
      } else {
        setSubmitError(response.status === 429 ? 'cooldown' : 'unavailable');
      }
    } catch {
      setBackup(null);
      refreshAfterSubmit(false, backup?.lastCompletedAt ?? null);
    } finally {
      setSubmitting(false);
      if (dialog.current?.open) field.focus();
    }
  }

  const running = backup?.state === 'running';
  const lastCompletedAt = backup?.lastCompletedAt;
  const date = lastCompletedAt && new Intl.DateTimeFormat(lang === 'fr' ? 'fr-CA' : 'en-CA', {
    dateStyle: 'medium', timeStyle: 'short',
  }).format(new Date(lastCompletedAt));
  const stateLabel = backup && !unconfirmed && backup.state !== 'idle' ? labels[backup.state] : !backup && !readError ? labels.checking : null;
  const collect = './heritage collect' + (instance && instance !== 'main' && /^[a-z][a-z0-9-]{0,29}$/.test(instance)
    ? ` --instance ${instance}` : '');

  return <section className="account-backup" aria-labelledby="backup-heading" lang={lang}>
    <h2 id="backup-heading">{labels.heading}</h2>
    <div className="account-backup-overview">
      <div className="account-backup-copy">
        <p>{labels.summary}</p>
        <p>{labels.gedcom}</p>
      </div>
      <div className="account-backup-controls">
        <div className="account-backup-status" data-state={backup?.state} role="status" aria-atomic="true" tabIndex={-1} ref={statusLine}>
          {stateLabel && <p className="account-backup-phase">{stateLabel}</p>}
          {lastCompletedAt && <p>{labels.last} <time dateTime={lastCompletedAt}>{date}</time></p>}
          {backup && !lastCompletedAt && <p>{labels.empty}</p>}
          {readError && <p>{labels[readError]} {running && readError === 'readError' && labels.retrying}</p>}
          {unconfirmed && <p>{labels.unconfirmed}</p>}
        </div>
        {(readError === 'readError' || unconfirmed) && !running && <button type="button" className={accountButtonClass} onClick={() => {
          setReadError(null);
          setReadRequest({ running: false, previousCompletion: readRequest?.previousCompletion });
          statusLine.current?.focus();
        }}>{labels.retry}</button>}
        {(readError !== 'readError' || running) && <button type="button" className="family-primary account-backup-start"
          disabled={!backup || running || !!readError || submitting} onClick={() => dialog.current?.showModal()}>{labels.create}</button>}
      </div>
    </div>
    <div className="account-backup-storage">
      <p>{labels.storage}</p>
      <p>{labels.collect}</p>
      <code>{collect}</code>
    </div>
    <dialog className="account-backup-dialog" ref={dialog} aria-labelledby="backup-confirm-heading" aria-describedby="backup-confirm-help"
      onClose={resetDialog} onCancel={event => { if (submitting) event.preventDefault(); }}>
      <form method="post" onSubmit={event => void startBackup(event)}>
        <h2 id="backup-confirm-heading">{labels.confirm}</h2>
        <p id="backup-confirm-help">{labels.confirmHelp}</p>
        {lastCompletedAt && <p>{labels.replace}</p>}
        <input type="text" name="username" autoComplete="username" value={email} readOnly hidden />
        <label className={fieldLabelClass}>{labels.password}
          <input type="password" name="currentPassword" className={inputClass} autoComplete="current-password"
            aria-invalid={submitError === 'wrongPassword' || undefined} readOnly={submitting} maxLength={200} required ref={password} />
        </label>
        <FormError message={submitError ? labels[submitError] : null} />
        <div className="account-backup-dialog-actions">
          <button type="button" className={accountButtonClass} onClick={() => dialog.current?.close()} disabled={submitting}>{labels.cancel}</button>
          <button type="submit" className="family-primary" disabled={submitting}>{submitting ? labels.starting : labels.create}</button>
        </div>
      </form>
    </dialog>
  </section>;
}
