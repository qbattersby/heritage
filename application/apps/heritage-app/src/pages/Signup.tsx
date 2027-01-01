import { useState } from 'react';
import { Navigate, useNavigate } from 'react-router-dom';
import { AuthCard, FormError, fieldLabelClass, inputClass, primaryButtonClass } from '../components/forms';
import { AuthRequestError, useAuth } from '../lib/auth';
import { useI18n } from '../lib/i18n';
import { useTitle } from '../lib/useTitle';

export function Signup() {
  const { t, lang } = useI18n();
  const fr = lang === 'fr';
  const { user, status, statusError, refreshStatus, signup } = useAuth();
  useTitle(t('signUpTitle'));
  const navigate = useNavigate();
  const [displayName, setDisplayName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [setupCode, setSetupCode] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  if (user) return <Navigate to="/trees" replace />;
  const setupCommand = './heritage setup-code' + (status?.instance && status.instance !== 'main'
    ? ` --instance ${status.instance}` : '');
  if (status && !status.setupRequired) return <Navigate to="/login" replace />;

  return (
    <AuthCard title={t('signUpTitle')} subtitle={t('signUpSubtitle')}>
      {!status ? (statusError ? <div className="grid gap-3">
        <FormError message={fr ? 'Impossible de vérifier l’état de l’installation.' : 'Could not check the setup status.'} />
        <button type="button" className={primaryButtonClass} onClick={() => void refreshStatus()}>{fr ? 'Réessayer' : 'Try again'}</button>
      </div> : <p role="status" className="text-sm text-[var(--muted)]">{fr ? 'Vérification de l’installation…' : 'Checking setup…'}</p>) :
        <form className="grid gap-3" onSubmit={async event => {
          event.preventDefault();
          if (busy) return;
          setBusy(true);
          setError(null);
          try {
            await signup(email.trim(), password, setupCode.trim(), displayName.trim() || undefined);
            navigate('/trees', { replace: true });
          } catch (error) {
            if (error instanceof AuthRequestError && [403, 409].includes(error.status)) await refreshStatus();
            setError(error instanceof AuthRequestError && [400, 401, 403].includes(error.status)
              ? (fr ? 'Vérifiez le code d’installation et les renseignements saisis.' : 'Check the setup code and the information you entered.')
              : (fr ? 'Configuration impossible. Réessayez.' : 'Could not complete setup. Try again.'));
          } finally {
            setBusy(false);
          }
        }}>
          <label className={fieldLabelClass}>
            {t('displayName')}
            <input type="text" name="name" autoComplete="name" maxLength={200} value={displayName} disabled={busy}
              onChange={event => setDisplayName(event.target.value)} className={inputClass} />
          </label>
          <label className={fieldLabelClass}>
            {t('email')}
            <input type="email" required name="email" autoComplete="username" value={email} disabled={busy}
              onChange={event => setEmail(event.target.value)} className={inputClass} />
          </label>
          <div>
            <label className={fieldLabelClass}>
              {t('password')}
              <input type="password" required minLength={12} maxLength={200} name="password" autoComplete="new-password" value={password}
                disabled={busy} aria-describedby="setup-password-help" onChange={event => setPassword(event.target.value)} className={inputClass} />
            </label>
            <p id="setup-password-help" className="mt-1 text-sm text-[var(--muted)]">{fr ? 'Au moins 12 caractères.' : 'At least 12 characters.'}</p>
          </div>
          <div>
            <label className={fieldLabelClass}>
              {fr ? 'Code d’installation' : 'Setup code'}
              <input type="password" required name="setup-code" autoComplete="off" maxLength={128} value={setupCode} disabled={busy}
                aria-describedby="setup-code-help" onChange={event => setSetupCode(event.target.value)} className={inputClass} />
            </label>
            <p id="setup-code-help" className="mt-1 text-sm leading-relaxed text-[var(--muted)]">
              {fr ? <>Exécutez <code>{setupCommand}</code> sur le serveur qui héberge Heritage pour obtenir le code.</> :
                <>Run <code>{setupCommand}</code> on the server hosting Heritage to get the code.</>}
            </p>
          </div>
          <FormError message={error} />
          <button type="submit" disabled={busy} className={primaryButtonClass}>{busy ? t('submitting') : t('signUp')}</button>
        </form>}
    </AuthCard>
  );
}
