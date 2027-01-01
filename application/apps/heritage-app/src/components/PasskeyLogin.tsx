// Added 2026-12-29. AGPL-3.0-only.
import {
  browserSupportsWebAuthn, startAuthentication,
  type PublicKeyCredentialRequestOptionsJSON,
} from '@simplewebauthn/browser';
import { useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { loginDestination, useAuth } from '../lib/auth';
import { useI18n } from '../lib/i18n';
import { fieldLabelClass, FormError, inputClass } from './forms';
import { accountButtonClass, PasskeyRequestError, postPasskey } from './passkey-client';

export default function PasskeyLogin({ expanded, setExpanded, email, setEmail }: {
  expanded: boolean; setExpanded: (shown: boolean) => void;
  email: string; setEmail: (value: string) => void;
}) {
  const { status, refreshSession } = useAuth();
  const { lang } = useI18n();
  const fr = lang === 'fr';
  const navigate = useNavigate();
  const destination = loginDestination(useLocation().state);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const label = fr ? 'Se connecter avec une clé d’accès' : 'Sign in with a passkey';

  if (!status?.passkeysEnabled || status.setupRequired || !browserSupportsWebAuthn()) return null;

  return (
    <div className={expanded ? undefined : 'passkey-entry'}>
      {!expanded ? (
        <button type="button" className={`w-full ${accountButtonClass}`} onClick={() => setExpanded(true)}>
          {label}
        </button>
      ) : (
        <form className="grid gap-3" onSubmit={async (event) => {
          event.preventDefault();
          if (busy) return;
          setBusy(true);
          setError(null);
          try {
            const optionsJSON = await postPasskey<PublicKeyCredentialRequestOptionsJSON>('/login/options', { email: email.trim() });
            const credential = await startAuthentication({ optionsJSON });
            await postPasskey('/login/verify', { credential });
            if (!await refreshSession()) throw new Error('Session unavailable');
            navigate(destination, { replace: true });
          } catch (cause) {
            setError(cause instanceof PasskeyRequestError && cause.status === 429
              ? (fr ? 'Trop de tentatives. Réessayez dans quelques minutes.' : 'Too many attempts. Try again in a few minutes.')
              : (fr ? 'Connexion par clé d’accès impossible. Vous pouvez utiliser votre mot de passe.' : 'Could not sign in with a passkey. You can use your password.'));
          } finally {
            setBusy(false);
          }
        }}>
          <label className={fieldLabelClass}>
            {fr ? 'Adresse courriel pour la clé d’accès' : 'Email address for your passkey'}
            <input type="email" autoComplete="username" className={inputClass} required maxLength={254}
              autoFocus value={email} onChange={event => setEmail(event.target.value)} />
          </label>
          <FormError message={error} />
          <button type="submit" className={accountButtonClass} disabled={busy}>
            {busy ? (fr ? 'Connexion…' : 'Signing in…') : label}
          </button>
          <button type="button" className={accountButtonClass} disabled={busy}
            onClick={() => { setError(null); setExpanded(false); }}>
            {fr ? 'Utiliser le mot de passe' : 'Use password instead'}
          </button>
        </form>
      )}
    </div>
  );
}
