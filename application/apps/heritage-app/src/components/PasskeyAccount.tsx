// Added 2026-12-29. AGPL-3.0-only.
import {
  browserSupportsWebAuthn, startRegistration,
  type PublicKeyCredentialCreationOptionsJSON,
} from '@simplewebauthn/browser';
import { useEffect, useState } from 'react';
import { useAuth } from '../lib/auth';
import { useI18n } from '../lib/i18n';
import { fieldLabelClass, FormError, inputClass } from './forms';
import { accountButtonClass, passkeyRequest, PasskeyRequestError, postPasskey } from './passkey-client';

interface Passkey {
  id: string;
  label: string;
  createdAt: string;
  lastUsedAt: string | null;
}

export default function PasskeyAccount() {
  const { status, user } = useAuth();
  if (!status?.passkeysEnabled || !user) return null;
  return <PasskeyManagement key={user.id} />;
}

function PasskeyManagement() {
  const { lang } = useI18n();
  const fr = lang === 'fr';
  const supported = browserSupportsWebAuthn();
  const [keys, setKeys] = useState<Passkey[] | null>(null);
  const [readFailed, setReadFailed] = useState(false);
  const [readVersion, setReadVersion] = useState(0);
  const [action, setAction] = useState<'add' | Passkey | null>(null);
  const [label, setLabel] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<number | null>(null);
  const [completed, setCompleted] = useState<'added' | 'removed' | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    setReadFailed(false);
    void passkeyRequest<Passkey[]>('', { signal: controller.signal })
      .then(items => { if (!controller.signal.aborted) setKeys(items); })
      .catch(() => { if (!controller.signal.aborted) setReadFailed(true); });
    return () => controller.abort();
  }, [readVersion]);

  const adding = action === 'add';
  const add = fr ? 'Ajouter une clé d’accès' : 'Add a passkey';
  const remove = fr ? 'Supprimer' : 'Remove';
  const dates = new Intl.DateTimeFormat(fr ? 'fr-CA' : 'en-CA', { dateStyle: 'medium' });
  const chooseAction = (next: typeof action) => {
    setAction(next);
    setLabel('');
    setPassword('');
    setError(null);
    setCompleted(null);
  };
  let message = null;
  if (error === 401) message = fr ? 'Vérifiez votre mot de passe actuel et réessayez.' : 'Check your current password and try again.';
  else if (error === 429) message = fr ? 'Trop de tentatives. Réessayez dans quelques minutes.' : 'Too many attempts. Try again in a few minutes.';
  else if (error === 409) message = fr ? 'Cette clé existe déjà ou la limite de clés est atteinte.' : 'This passkey is already registered or you have reached the passkey limit.';
  else if (error !== null) message = fr ? 'Impossible de modifier les clés d’accès. Réessayez.' : 'Could not change your passkeys. Try again.';

  return (
    <section aria-labelledby="passkey-heading" className="grid gap-3 rounded-2xl border border-stone-200 p-5 dark:border-stone-700">
      <h2 id="passkey-heading" className="font-display text-xl font-semibold">{fr ? 'Clés d’accès' : 'Passkeys'}</h2>
      <p className="text-sm text-[var(--muted)]">
        {fr
          ? 'Connectez-vous avec le déverrouillage de votre appareil ou une clé de sécurité. Vous pouvez aussi utiliser votre mot de passe.'
          : 'Sign in with your device unlock or a security key. You can still use your password.'}
      </p>
      {readFailed ? (
        <>
          <FormError message={fr ? 'Impossible de charger les clés d’accès.' : 'Could not load your passkeys.'} />
          <button type="button" className={`justify-self-start ${accountButtonClass}`} onClick={() => setReadVersion(value => value + 1)}>
            {fr ? 'Réessayer' : 'Try again'}
          </button>
        </>
      ) : keys === null ? (
        <p className="text-sm text-[var(--muted)]" role="status">{fr ? 'Chargement…' : 'Loading…'}</p>
      ) : keys.length === 0 ? (
        <p className="text-sm text-[var(--muted)]">{fr ? 'Aucune clé d’accès enregistrée.' : 'No passkeys registered.'}</p>
      ) : (
        <ul className="divide-y divide-stone-200 dark:divide-stone-700">
          {keys.map(key => (
            <li key={key.id} className="flex items-center justify-between gap-3 py-2">
              <div className="min-w-0">
                <p className="break-words text-sm font-medium">{key.label}</p>
                <p className="text-xs text-[var(--muted)]">
                  {key.lastUsedAt
                    ? (fr ? 'Dernière utilisation le ' : 'Last used ') + dates.format(new Date(key.lastUsedAt))
                    : (fr ? 'Ajoutée le ' : 'Added ') + dates.format(new Date(key.createdAt))}
                </p>
              </div>
              <button type="button" className={accountButtonClass} disabled={busy}
                aria-label={`${remove} ${key.label}`} onClick={() => chooseAction(key)}>
                {remove}
              </button>
            </li>
          ))}
        </ul>
      )}
      {!supported && <p className="text-sm text-[var(--muted)]">
        {fr ? 'Ce navigateur ne permet pas d’ajouter une clé d’accès.' : 'This browser cannot add a passkey.'}
      </p>}
      {action === null && supported && keys !== null && keys.length < 10 && (
        <button type="button" className={`justify-self-start ${accountButtonClass}`} onClick={() => chooseAction('add')}>{add}</button>
      )}
      {completed && <p className="text-sm text-[var(--ink)]" role="status">
        {completed === 'added'
          ? (fr ? 'Clé d’accès ajoutée.' : 'Passkey added.')
          : (fr ? 'Clé d’accès supprimée.' : 'Passkey removed.')}
      </p>}
      {action !== null && (
        <form className="grid gap-3 rounded-xl bg-[var(--sand)] p-3" onSubmit={async (event) => {
          event.preventDefault();
          if (busy) return;
          setBusy(true);
          setError(null);
          try {
            if (action === 'add') {
              const optionsJSON = await postPasskey<PublicKeyCredentialCreationOptionsJSON>('/register/options', {
                label: label.trim(), password,
              });
              setPassword('');
              const credential = await startRegistration({ optionsJSON });
              await postPasskey('/register/verify', { credential });
              setCompleted('added');
            } else {
              await passkeyRequest('/' + action.id, { method: 'DELETE', body: JSON.stringify({ password }) });
              setCompleted('removed');
            }
            setAction(null);
            setLabel('');
            setPassword('');
            setReadVersion(value => value + 1);
          } catch (cause) {
            setError(cause instanceof PasskeyRequestError ? cause.status : 0);
          } finally {
            setBusy(false);
          }
        }}>
          {adding ? (
            <label className={fieldLabelClass}>
              {fr ? 'Nom de la clé d’accès' : 'Passkey name'}
              <input className={inputClass} required maxLength={80} autoFocus disabled={busy}
                value={label} onChange={event => setLabel(event.target.value)} />
            </label>
          ) : (
            <p className="break-words text-sm font-medium">
              {fr ? 'Supprimer cette clé d’accès ?' : 'Remove this passkey?'} <strong>{action.label}</strong>
            </p>
          )}
          <label className={fieldLabelClass}>
            {fr ? 'Mot de passe actuel' : 'Current password'}
            <input className={inputClass} type="password" autoComplete="current-password" required maxLength={1024}
              autoFocus={!adding} disabled={busy} value={password} onChange={event => setPassword(event.target.value)} />
          </label>
          <FormError message={message} />
          <div className="flex flex-wrap gap-2">
            <button type="submit" className={accountButtonClass} disabled={busy || (adding && !label.trim())}>
              {busy ? (fr ? 'En cours…' : 'Working…') : adding ? add : remove}
            </button>
            <button type="button" className={accountButtonClass} disabled={busy} onClick={() => chooseAction(null)}>
              {fr ? 'Annuler' : 'Cancel'}
            </button>
          </div>
        </form>
      )}
    </section>
  );
}
