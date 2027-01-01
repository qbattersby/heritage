import { useState } from 'react';
import { Navigate, useLocation, useNavigate } from 'react-router-dom';
import { AuthCard, FormError, fieldLabelClass, inputClass, primaryButtonClass } from '../components/forms';
import PasskeyLogin from '../components/PasskeyLogin';
import { AuthRequestError, loginDestination, useAuth } from '../lib/auth';
import { useI18n } from '../lib/i18n';
import { useTitle } from '../lib/useTitle';

export function Login() {
  const { t, lang } = useI18n();
  const fr = lang === 'fr';
  const { user, loading, status, statusError, refreshStatus, login } = useAuth();
  useTitle(t('login'));
  const navigate = useNavigate();
  const destination = loginDestination(useLocation().state);
  const [email, setEmail] = useState('');
  const [passkey, setPasskey] = useState(false);
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  if (user) return <Navigate to={destination} replace />;
  if (status?.setupRequired) return <Navigate to="/signup" replace />;

  return (
    <AuthCard title={t('signInTitle')} subtitle={t('signInSubtitle')}>
      {loading || (!status && !statusError) ? <p role="status" className="text-sm text-[var(--muted)]">
        {fr ? 'Vérification de l’accès…' : 'Checking access…'}
      </p> : <>
        {statusError && <div className="mb-4 grid gap-1">
          <FormError message={fr ? 'L’état de l’installation est indisponible.' : 'Could not check the setup status.'} />
          <button className="min-h-10 justify-self-start text-sm font-medium text-[var(--teal)] underline underline-offset-2"
            type="button" onClick={() => void refreshStatus()}>{fr ? 'Réessayer' : 'Try again'}</button>
        </div>}
        {!(passkey && status?.passkeysEnabled) && <form className="grid gap-3" onSubmit={async event => {
          event.preventDefault();
          if (busy) return;
          setBusy(true);
          setError(null);
          try {
            await login(email.trim(), password);
            navigate(destination, { replace: true });
          } catch (error) {
            setError(error instanceof AuthRequestError && error.status === 401
              ? (fr ? 'Vérifiez votre adresse courriel et votre mot de passe.' : 'Check your email address and password.')
              : (fr ? 'Connexion impossible. Réessayez.' : 'Could not sign in. Try again.'));
          } finally {
            setBusy(false);
          }
        }}>
          <label className={fieldLabelClass}>
            {t('email')}
            <input type="email" required name="email" autoComplete="username" value={email} disabled={busy}
              onChange={event => setEmail(event.target.value)} className={inputClass} />
          </label>
          <label className={fieldLabelClass}>
            {t('password')}
            <input type="password" required maxLength={200} name="password" autoComplete="current-password" value={password} disabled={busy}
              onChange={event => setPassword(event.target.value)} className={inputClass} />
          </label>
          <FormError message={error} />
          <button type="submit" disabled={busy} className={primaryButtonClass}>{busy ? t('submitting') : t('login')}</button>
        </form>}
        {status?.passkeysEnabled && <PasskeyLogin expanded={passkey} setExpanded={setPasskey}
          email={email} setEmail={setEmail} />}
      </>}
    </AuthCard>
  );
}
