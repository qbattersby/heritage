// Heritage. Modified 2026-12-29. AGPL-3.0-only.
import { useState } from 'react';
import { Link } from 'react-router-dom';
import BackupAccount from '../components/BackupAccount';
import PasskeyAccount from '../components/PasskeyAccount';
import { accountButtonClass } from '../components/passkey-client';
import { FormError, fieldLabelClass, inputClass, primaryButtonClass } from '../components/forms';
import { useAuth } from '../lib/auth';
import { useI18n } from '../lib/i18n';
import { useTitle } from '../lib/useTitle';

function PasswordControls() {
  const { lang, t } = useI18n();
  const fr = lang === 'fr';
  const [action, setAction] = useState<'password' | 'sessions' | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const change = fr ? 'Modifier le mot de passe' : 'Change password';
  const revoke = fr ? 'Déconnecter tous les appareils' : 'Sign out everywhere';
  const changing = action === 'password';

  return <section aria-labelledby="password-heading" className="grid gap-3">
    <h2 id="password-heading">{fr ? 'Mot de passe et appareils' : 'Password and devices'}</h2>
    <p>{fr ? 'En cas de perte d’un appareil, déconnectez tous les appareils et supprimez sa clé d’accès.' :
      'If you lose a device, sign out everywhere and remove its passkey.'}</p>
    {!action ? <div className="account-buttons">
      <button className={accountButtonClass} type="button" onClick={() => setAction('password')}>{change}</button>
      <button className={accountButtonClass} type="button" onClick={() => setAction('sessions')}>{revoke}</button>
    </div> : <form className="grid gap-3" onSubmit={async event => {
      event.preventDefault();
      if (busy) return;
      const data = new FormData(event.currentTarget);
      const currentPassword = data.get('current');
      const newPassword = data.get('next');
      if (changing && newPassword === currentPassword) {
        setError(fr ? 'Choisissez un autre mot de passe.' : 'Choose a different password.');
        return;
      }
      if (changing && newPassword !== data.get('confirm')) {
        setError(fr ? 'Les mots de passe ne correspondent pas.' : 'New passwords do not match.');
        return;
      }
      setBusy(true);
      setError(null);
      try {
        const response = await fetch(changing ? '/api/auth/password' : '/api/auth/sessions/revoke', {
          method: 'POST', credentials: 'same-origin', redirect: 'error',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(changing ? { currentPassword, newPassword } : { currentPassword }),
        });
        if (response.status === 403)
          setError(fr ? 'Vérifiez votre mot de passe actuel.' : 'Check your current password.');
        else if (response.status === 429)
          setError(fr ? 'Veuillez réessayer dans quelques minutes.' : 'Try again in a few minutes.');
        else if (response.ok && (await response.json()).ok)
          window.location.replace('/login');
        else throw Error();
      } catch {
        setError(fr ? 'Impossible de confirmer ce changement. Reconnectez-vous et vérifiez votre compte.' :
          'We couldn’t confirm the change. Sign in again to check your account.');
      } finally { setBusy(false); }
    }}>
      <label className={fieldLabelClass}>{fr ? 'Mot de passe actuel' : 'Current password'}
        <input type="password" className={inputClass} autoComplete="current-password" name="current" required maxLength={200} autoFocus />
      </label>
      {changing && <>
        <label className={fieldLabelClass}>{fr ? 'Nouveau mot de passe' : 'New password'}
          <input type="password" className={inputClass} autoComplete="new-password" name="next" required
            minLength={12} maxLength={200} aria-describedby="password-rule" />
        </label>
        <p id="password-rule">{fr ? 'Au moins 12 caractères.' : 'At least 12 characters.'}</p>
        <label className={fieldLabelClass}>{fr ? 'Confirmer le nouveau mot de passe' : 'Confirm new password'}
          <input type="password" className={inputClass} autoComplete="new-password" name="confirm" required minLength={12} maxLength={200} />
        </label>
      </>}
      <p>{fr ? 'Tous les appareils seront déconnectés, y compris celui-ci.' :
        'This signs you out on all devices, including this one.'}</p>
      <FormError message={error} />
      <button className={primaryButtonClass} type="submit" disabled={busy}>
        {busy ? t('submitting') : changing ? change : revoke}
      </button>
      <button className={accountButtonClass} type="button" disabled={busy}
        onClick={() => { setAction(null); setError(null); }}>{fr ? 'Annuler' : 'Cancel'}</button>
    </form>}
  </section>;
}

export function Account() {
  const { lang } = useI18n();
  const fr = lang === 'fr';
  const { user, status } = useAuth();
  useTitle(fr ? 'Compte' : 'Account');
  if (!user) return null;
  return <main className="heritage-profile">
    <div className="profile-intro">
      <div>
        <h1>{fr ? 'Compte' : 'Account'}</h1>
        <p>{user.displayName && <strong>{user.displayName} · </strong>}{user.email}</p>
      </div>
      <Link to="/trees">{fr ? 'Mes arbres' : 'My trees'}</Link>
    </div>
    <div className="account-security">
      {status?.passkeysEnabled ? <PasskeyAccount /> : <section>
        <h2>{fr ? 'Clés d’accès' : 'Passkeys'}</h2>
        <p>{fr ? 'Les clés d’accès ne sont pas disponibles sur cette installation.' :
          'Passkeys are unavailable on this installation.'}</p>
      </section>}
      <PasswordControls />
      {user.role === 'ADMIN' && <BackupAccount email={user.email} instance={status?.instance} />}
    </div>
  </main>;
}
