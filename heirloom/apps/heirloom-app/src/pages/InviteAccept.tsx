import { useEffect, useState, type FormEvent } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { AuthCard, FormError, inputClass, primaryButtonClass } from '../components/forms';
import { memberRoleDescription, memberRoleLabel } from '../components/tree2d/TreeIdentity';
import { useAuth, type TreeRole } from '../lib/auth';
import { useI18n } from '../lib/i18n';
import { useTitle } from '../lib/useTitle';

interface InvitationInfo {
  treeName: string;
  role: TreeRole;
  expiresAt: string;
}

type InvitationState = { state: 'loading' | 'invalid' | 'error' } | { state: 'ready'; data: InvitationInfo };

export function InviteAccept() {
  const { token = '' } = useParams();
  return <InvitationForm key={token} token={token} />;
}

function InvitationForm({ token }: { token: string }) {
  const { t, lang } = useI18n();
  const fr = lang === 'fr';
  const navigate = useNavigate();
  const { user, loading: authLoading, login, logout, acceptInvitation } = useAuth();
  const [invitation, setInvitation] = useState<InvitationState>({ state: 'loading' });
  const [revision, setRevision] = useState(0);
  const [accountMode, setAccountMode] = useState<'signup' | 'login'>('signup');
  const [displayName, setDisplayName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const invalidLink = fr
    ? 'Ce lien a expiré, a déjà été utilisé ou a été révoqué. Demandez une autre invitation au propriétaire de l’arbre.'
    : 'This link has expired, was already used, or was revoked. Ask the tree owner for a new invitation.';

  useTitle(t('inviteTitle'));

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    async function load() {
      setInvitation({ state: 'loading' });
      try {
        const response = await fetch(`/api/auth/invitations/${encodeURIComponent(token)}`, { credentials: 'include', signal });
        if ([400, 404, 410].includes(response.status)) {
          if (!signal.aborted) setInvitation({ state: 'invalid' });
          return;
        }
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        const data = await response.json() as InvitationInfo;
        if (!signal.aborted) setInvitation((data.role === 'VIEWER' || data.role === 'CONTRIBUTOR') && Number.isFinite(Date.parse(data.expiresAt))
          ? { state: 'ready', data } : { state: 'invalid' });
      } catch {
        if (!signal.aborted) setInvitation({ state: 'error' });
      }
    }
    void load();
    return () => controller.abort();
  }, [token, revision]);

  function changeMode(mode: 'signup' | 'login') {
    if (mode === accountMode) return;
    setAccountMode(mode);
    setError(null);
    setPassword('');
  }

  async function join(event?: FormEvent<HTMLFormElement>) {
    event?.preventDefault();
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      if (!user && accountMode === 'login') {
        try {
          await login(email.trim(), password);
          setPassword('');
        } catch (error) {
          setError(error instanceof Error && error.message === 'Invalid credentials'
            ? (fr ? 'Vérifiez votre adresse courriel et votre mot de passe.' : 'Check your email address and password.')
            : (fr ? 'Connexion impossible. Réessayez.' : 'Could not sign in. Try again.'));
          return;
        }
      }
      const account = !user && accountMode === 'signup'
        ? { email: email.trim(), password, displayName: displayName.trim() || undefined }
        : undefined;
      const { treeId } = await acceptInvitation(token, account);
      navigate(`/trees/${treeId}`, { replace: true });
    } catch (error) {
      const reason = error instanceof Error ? error.message : '';
      if (reason === 'Email already registered') {
        setError(fr ? 'Un compte utilise déjà cette adresse. Connectez-vous pour accepter l’invitation.' :
          'An account already uses this email. Sign in to accept the invitation.');
      } else if (reason === 'Invitation not found or expired' || reason === 'Invitation already used' || reason === 'Invitation is no longer valid') {
        setInvitation({ state: 'invalid' });
      } else {
        setError(fr ? 'Impossible de confirmer votre accès. Vérifiez votre connexion et réessayez.' :
          'Could not confirm your access. Check your connection and try again.');
      }
    } finally {
      setBusy(false);
    }
  }

  if (invitation.state === 'loading' || authLoading) {
    return <AuthCard title={t('inviteTitle')} subtitle={fr ? 'Vérification du lien…' : 'Checking your link…'}>
      <p role="status" className="text-sm text-[var(--muted)]">{fr ? 'Chargement de l’invitation…' : 'Loading invitation…'}</p>
    </AuthCard>;
  }

  if (invitation.state !== 'ready') {
    return <AuthCard title={t('inviteTitle')} subtitle={invitation.state === 'invalid' ? invalidLink :
      (fr ? 'Impossible de vérifier l’invitation pour le moment.' : 'Could not check the invitation right now.')}>
      {invitation.state === 'error' && <button type="button" className={primaryButtonClass} onClick={() => setRevision(value => value + 1)}>
        {fr ? 'Réessayer' : 'Try again'}
      </button>}
      <Link to="/" className="mt-3 inline-block min-h-10 py-2 text-sm font-medium text-[var(--teal)] underline underline-offset-2">{t('backHome')}</Link>
    </AuthCard>;
  }

  const { treeName, expiresAt, role } = invitation.data;
  const expiry = new Intl.DateTimeFormat(fr ? 'fr-CA' : 'en-CA', { dateStyle: 'long', timeStyle: 'short' }).format(new Date(expiresAt));
  const signup = accountMode === 'signup';
  const fieldLabel = 'grid gap-1.5 text-sm font-medium text-[var(--ink)]';
  const errorNotice = <FormError message={error} />;

  return <AuthCard title={t('inviteTitle')} subtitle={fr ? 'Vous avez reçu une invitation à rejoindre un arbre familial.' : 'You’ve been invited to join a family tree.'}>
    <div className="mb-5 grid gap-1.5 rounded-xl border border-[var(--line)] bg-[var(--paper)] p-4">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="font-display text-lg font-semibold text-[var(--ink)] [overflow-wrap:anywhere]">{treeName}</h2>
        <span className="family-status">{memberRoleLabel(role, fr)}</span>
      </div>
      <p className="text-sm leading-relaxed text-[var(--muted)]">
        {memberRoleDescription(role, fr)}
      </p>
      <p className="text-sm leading-relaxed text-[var(--muted)]">
        {fr ? 'Cet arbre peut contenir des renseignements sur des personnes vivantes.' : 'This tree may contain information about living people.'}
      </p>
      <p className="text-sm text-[var(--muted)]">{fr ? 'Invitation valide jusqu’au ' : 'Invitation expires '}
        <time dateTime={expiresAt}>{expiry}</time>.
      </p>
    </div>

    {user ? <div className="grid gap-3">
      <p className="text-sm text-[var(--muted)] [overflow-wrap:anywhere]">
        {t('inviteLoggedInAs')} <strong className="text-[var(--ink)]">{user.displayName ? `${user.displayName} (${user.email})` : user.email}</strong>
      </p>
      {errorNotice}
      <button type="button" disabled={busy} className={primaryButtonClass} onClick={() => void join()}>
        {busy ? t('submitting') : t('inviteJoinButton')}
      </button>
      <button type="button" disabled={busy} className="min-h-10 justify-self-center px-2 text-sm font-medium text-[var(--teal)] underline underline-offset-2" onClick={async () => {
        setError(null);
        setBusy(true);
        try {
          await logout();
          changeMode('login');
        } catch {
          setError(fr ? 'Déconnexion impossible. Réessayez.' : 'Could not sign out. Try again.');
        } finally {
          setBusy(false);
        }
      }}>
        {fr ? 'Se connecter avec un autre compte' : 'Use a different account'}
      </button>
    </div> : <>
      <div role="group" aria-label={fr ? 'Choisir un mode de connexion' : 'Choose how to join'}
        className="mb-4 flex flex-wrap gap-1 rounded-xl border border-[var(--line)] bg-[var(--paper)] p-1">
        <button type="button" aria-pressed={signup} disabled={busy} onClick={() => changeMode('signup')}
          className={`min-h-10 flex-1 rounded-lg px-2 text-sm font-medium ${signup ? 'bg-[var(--soft)] text-[var(--ink)]' : 'text-[var(--muted)]'}`}>
          {fr ? 'Créer un compte' : 'Create account'}
        </button>
        <button type="button" aria-pressed={!signup} disabled={busy} onClick={() => changeMode('login')}
          className={`min-h-10 flex-1 rounded-lg px-2 text-sm font-medium ${!signup ? 'bg-[var(--soft)] text-[var(--ink)]' : 'text-[var(--muted)]'}`}>
          {t('login')}
        </button>
      </div>
      <form className="grid gap-3" onSubmit={event => void join(event)}>
        {signup && <label className={fieldLabel}>
          {t('displayName')}
          <input type="text" autoComplete="name" name="name" maxLength={200} value={displayName} disabled={busy}
            onChange={event => setDisplayName(event.target.value)} className={inputClass} />
        </label>}
        <label className={fieldLabel}>
          {t('email')}
          <input type="email" required autoComplete="email" name="email" value={email} disabled={busy}
            onChange={event => setEmail(event.target.value)} className={inputClass} />
        </label>
        <div>
          <label className={fieldLabel}>
            {t('password')}
            <input type="password" required minLength={signup ? 12 : undefined} maxLength={200} name="password"
              autoComplete={signup ? 'new-password' : 'current-password'} aria-describedby={signup ? 'invite-password-help' : undefined}
              value={password} disabled={busy} onChange={event => setPassword(event.target.value)} className={inputClass} />
          </label>
          {signup && <p id="invite-password-help" className="mt-1.5 text-sm text-[var(--muted)]">
            {fr ? 'Au moins 12 caractères.' : 'At least 12 characters.'}
          </p>}
        </div>
        {errorNotice}
        <button type="submit" disabled={busy} className={primaryButtonClass}>
          {busy ? t('submitting') : signup ? (fr ? 'Créer le compte et rejoindre l’arbre' : 'Create account and join') :
            (fr ? 'Se connecter et rejoindre l’arbre' : 'Sign in and join')}
        </button>
      </form>
    </>}
  </AuthCard>;
}
