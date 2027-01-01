import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { useAuth, type TreeRole } from '../lib/auth';
import { useI18n } from '../lib/i18n';
import { useNotify } from '../lib/notify';
import { inputClass } from './forms';
import { memberRoleDescription, memberRoleLabel } from './tree2d/TreeIdentity';

interface Member {
  userId: string;
  email: string;
  displayName: string | null;
  suspended: boolean;
  role: TreeRole;
}

interface InvitationLink {
  expiresAt: string;
  url: string;
  role: TreeRole;
}

interface Invitation extends InvitationLink {
  id: string;
}

async function api<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(path, { credentials: 'include', ...init });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  return response.json() as Promise<T>;
}

const secondaryButton = 'min-h-10 rounded-lg border border-[var(--edge)] px-3 py-1.5 text-sm font-medium focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 disabled:opacity-50';
const dangerButton = `${secondaryButton} text-red-700 dark:text-red-300`;
const card = 'rounded-xl border border-[var(--line)] bg-[var(--panel)] p-3';

function CopyInvitation({ invitation, children }: { invitation: InvitationLink; children?: ReactNode }) {
  const { t, lang } = useI18n();
  const fr = lang === 'fr';
  const linkField = useRef<HTMLInputElement>(null);
  const fieldId = useId();
  const expiry = new Intl.DateTimeFormat(fr ? 'fr-CA' : 'en-CA', {
    dateStyle: 'medium', timeStyle: 'short',
  }).format(new Date(invitation.expiresAt));
  const url = new URL(invitation.url, window.location.origin).href;
  const [notice, setNotice] = useState('');

  async function copy() {
    if (Date.parse(invitation.expiresAt) <= Date.now()) {
      setNotice(fr ? 'Ce lien a expiré. Créez une nouvelle invitation.' : 'This link has expired. Create a new invitation.');
      return;
    }
    try {
      await navigator.clipboard.writeText(url);
      setNotice(t('copied'));
    } catch {
      linkField.current?.focus();
      linkField.current?.select();
      setNotice(fr ? 'Le lien est sélectionné. Copiez-le manuellement.' : 'The link is selected. Copy it manually.');
    }
  }

  return <div className={`${card} grid gap-2.5`}>
    <div className="flex flex-wrap items-center justify-between gap-2">
      <label htmlFor={fieldId} className="text-sm font-medium">{fr ? 'Lien d’invitation' : 'Invitation link'}</label>
      <span className="family-status">{memberRoleLabel(invitation.role, fr)}</span>
    </div>
    <input id={fieldId} ref={linkField} type="text" value={url} readOnly className={`${inputClass} min-w-0`} />
    <p className="text-sm text-[var(--muted)]">
      {fr ? 'Expiration le ' : 'Expires '}<time dateTime={invitation.expiresAt}>{expiry}</time>
    </p>
    <div className="flex flex-wrap gap-2">
      <button className={secondaryButton} type="button" onClick={() => void copy()}>{fr ? 'Copier le lien' : 'Copy link'}</button>
      {children}
    </div>
    <p role="status" className="empty:hidden text-sm text-[var(--muted)]">{notice}</p>
  </div>;
}

export function MembersPanel({ treeId }: { treeId: string }) {
  const { t, lang } = useI18n();
  const fr = lang === 'fr';
  const { user, status } = useAuth();
  const { modal } = useNotify();
  const [members, setMembers] = useState<Member[] | null>(null);
  const [invitations, setInvitations] = useState<Invitation[] | null>(null);
  const [revision, setRevision] = useState(0);
  const [loadFailed, setLoadFailed] = useState(false);
  const [recent, setRecent] = useState<InvitationLink | null>(null);
  const [role, setRole] = useState<TreeRole>('VIEWER');
  const [expiresInDays, setExpiresInDays] = useState('7');
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const invitedMembers = members?.filter(member => member.userId !== user?.id);
  const refresh = () => setRevision(value => value + 1);

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    setLoadFailed(false);
    void api<Member[]>(`/api/auth/members/${treeId}`, { signal }).then(value => {
      if (!signal.aborted) setMembers(value);
    }).catch(() => { if (!signal.aborted) setLoadFailed(true); });
    void api<Invitation[]>(`/api/auth/invitations/pending/${treeId}`, { signal }).then(value => {
      if (!signal.aborted) {
        setInvitations(value);
        setRecent(link => link && value.some(invitation => invitation.url === link.url) ? null : link);
      }
    }).catch(() => { if (!signal.aborted) setLoadFailed(true); });
    return () => controller.abort();
  }, [treeId, revision]);

  async function change(action: () => Promise<void>, success: string, failure: string) {
    if (busy) return;
    setBusy(true);
    setError('');
    setNotice('');
    try {
      await action();
      setNotice(success);
      refresh();
    } catch {
      setError(failure);
    } finally {
      setBusy(false);
    }
  }

  function removeMember(member: Member) {
    const name = member.displayName || member.email;
    modal.confirm({
      title: fr ? 'Retirer l’accès à cet arbre ?' : 'Remove access to this tree?',
      content: fr ? `${name} perdra l’accès à cet arbre.` : `${name} will lose access to this tree.`,
      okText: fr ? 'Retirer l’accès' : 'Remove access',
      cancelText: t('cancel'), autoFocusButton: 'cancel', keyboard: true,
      okButtonProps: { danger: true }, centered: true,
      onOk: () => change(async () => {
        await api(`/api/auth/members/${treeId}/${member.userId}`, { method: 'DELETE' });
        setMembers(value => value?.filter(item => item.userId !== member.userId) ?? null);
      }, fr ? 'Accès retiré.' : 'Access removed.',
      fr ? 'Impossible de confirmer le retrait de l’accès. Actualisez la liste, puis réessayez au besoin.' :
        'Could not confirm access was removed. Refresh the list and try again if needed.'),
    });
  }

  function revoke(invitation: Invitation) {
    modal.confirm({
      title: fr ? 'Révoquer cette invitation ?' : 'Revoke this invitation?',
      content: fr ? 'Ce lien cessera de fonctionner.' : 'This link will stop working.',
      okText: t('revoke'), cancelText: t('cancel'), autoFocusButton: 'cancel', keyboard: true,
      okButtonProps: { danger: true }, centered: true,
      onOk: () => change(async () => {
        await api(`/api/auth/invitations/${invitation.id}`, { method: 'DELETE' });
        setInvitations(value => value?.filter(item => item.id !== invitation.id) ?? null);
      }, fr ? 'Invitation révoquée.' : 'Invitation revoked.',
      fr ? 'Impossible de confirmer la révocation. Actualisez la liste, puis réessayez au besoin.' :
        'Could not confirm the invitation was revoked. Refresh the list and try again if needed.'),
    });
  }

  return <div className="grid gap-5 text-[var(--ink)]">
    {status?.invitationsEnabled === false ? <p className={card}>
      {fr ? 'Les invitations sont désactivées sur ce serveur. Vous pouvez toujours retirer un accès.' :
        'Invitations are disabled on this server. You can still remove existing access.'}
    </p> : <form aria-labelledby="invite-member-heading" className={`${card} grid gap-3`} onSubmit={event => {
      event.preventDefault();
      void change(async () => {
        const link = await api<InvitationLink>('/api/auth/invitations', {
          method: 'POST', headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ treeId, role, expiresInDays: Number(expiresInDays) }),
        });
        setRecent(link);
      }, fr ? 'Invitation créée.' : 'Invitation created.',
      fr ? 'Impossible de confirmer la création du lien. Actualisez la liste avant de réessayer.' :
        'Could not confirm the link was created. Refresh the list before trying again.');
    }}>
      <h3 id="invite-member-heading" className="text-base font-semibold">{fr ? 'Inviter à cet arbre' : 'Invite someone to this tree'}</h3>
      <div className="flex flex-wrap gap-3">
        <label className="grid min-w-32 flex-1 gap-1 text-sm font-medium">
          {fr ? 'Rôle dans l’arbre' : 'Tree access'}
          <select className={inputClass} value={role} disabled={busy} aria-describedby="invite-member-access"
            onChange={event => setRole(event.target.value === 'CONTRIBUTOR' ? 'CONTRIBUTOR' : 'VIEWER')}>
            <option value="VIEWER">{memberRoleLabel('VIEWER', fr)}</option>
            <option value="CONTRIBUTOR">{memberRoleLabel('CONTRIBUTOR', fr)}</option>
          </select>
        </label>
        <label className="grid min-w-28 flex-1 gap-1 text-sm font-medium">
          {fr ? 'Validité (jours)' : 'Expires in (days)'}
          <input className={inputClass} type="number" min={1} max={90} step={1} required disabled={busy}
            value={expiresInDays} onChange={event => setExpiresInDays(event.target.value)} />
        </label>
      </div>
      <p id="invite-member-access" className="text-sm leading-relaxed text-[var(--muted)]">{memberRoleDescription(role, fr)}</p>
      <p id="invite-member-link-help" className="text-sm leading-relaxed text-[var(--muted)]">
        {fr ? 'L’accès inclut les renseignements sur les personnes vivantes. Envoyez ce lien à une seule personne de confiance. La première personne qui l’utilise avec un compte obtient l’accès.' :
          'This access includes information about living people. Send the single-use link to one trusted person. The first person to redeem it with an account gets access.'}
      </p>
      <button type="submit" className="family-primary justify-self-start disabled:opacity-50" disabled={busy}
        aria-describedby="invite-member-access invite-member-link-help">
        {busy ? t('submitting') : fr ? 'Créer un lien d’invitation' : 'Create invitation link'}
      </button>
    </form>}

    <p role="status" className="empty:hidden text-sm text-[var(--muted)]">{notice}</p>
    {(error || loadFailed) && <div className={`${card} grid gap-2`}>
      <p role="alert" className="text-sm text-red-700 dark:text-red-300">
        {error || (fr ? 'Impossible de charger tous les accès et les invitations.' : 'Could not load all members and invitations.')}
      </p>
    </div>}

    <section aria-labelledby="pending-invites-heading" className="grid gap-2">
      <div className="flex flex-wrap items-center justify-between gap-x-2">
        <h3 id="pending-invites-heading" className="font-semibold">{t('pendingInvites')}</h3>
        <button className="min-h-10 text-sm font-medium text-[var(--teal)] underline underline-offset-2 disabled:opacity-50"
          type="button" disabled={busy} onClick={() => { setError(''); refresh(); }}>
          {fr ? 'Actualiser la liste' : 'Refresh list'}
        </button>
      </div>
      {!invitations && !recent && !loadFailed && <p role="status" className="text-sm text-[var(--muted)]">{fr ? 'Chargement des invitations…' : 'Loading invitations…'}</p>}
      {invitations?.length === 0 && !recent && <p className="text-sm text-[var(--muted)]">{fr ? 'Aucune invitation en attente.' : 'No pending invitations.'}</p>}
      {recent && !invitations?.some(item => item.url === recent.url) && <CopyInvitation key={recent.url} invitation={recent} />}
      {!!invitations?.length && <ul className="grid gap-2">
        {invitations.map(invitation => {
          const revokeButton = <button type="button" disabled={busy} className={dangerButton} onClick={() => revoke(invitation)}>{t('revoke')}</button>;
          return <li key={invitation.id}>
            <CopyInvitation invitation={invitation}>{revokeButton}</CopyInvitation>
          </li>;
        })}
      </ul>}
    </section>

    <section aria-labelledby="current-members-heading" className="grid gap-2">
      <h3 id="current-members-heading" className="font-semibold">{fr ? 'Rôles individuels dans cet arbre' : 'Individual tree roles'}</h3>
      <p className="text-sm leading-relaxed text-[var(--muted)]">
        {fr ? 'Tous les administrateurs actifs ont accès à cet arbre. Les comptes suspendus conservent leur rôle, mais ne peuvent pas se connecter.' :
          'All active administrators have access to this tree. Suspended accounts keep their roles but cannot sign in.'}
      </p>
      <p className="text-sm leading-relaxed text-[var(--muted)]">
        {fr ? 'Pour gérer les comptes et modifier les rôles, ouvrez ' : 'To manage accounts and change roles, open '}
        <Link to="/administration" className="font-medium text-[var(--teal)] underline underline-offset-2">
          {fr ? 'Personnes et accès' : 'People & access'}
        </Link>.
      </p>
      {!members && !loadFailed && <p role="status" className="text-sm text-[var(--muted)]">{fr ? 'Chargement des membres…' : 'Loading members…'}</p>}
      {invitedMembers?.length === 0 && <p className="text-sm text-[var(--muted)]">{fr ? 'Aucun membre n’a de rôle individuel dans cet arbre.' : 'No members have individual roles in this tree.'}</p>}
      {!!invitedMembers?.length && <ul className="grid gap-2">
        {invitedMembers.map(member => <li key={member.userId} className={`${card} flex flex-wrap items-center justify-between gap-2`}>
          <div className="min-w-0 [overflow-wrap:anywhere]">
            <p className="text-sm font-medium">{member.displayName || member.email}</p>
            {member.displayName && <p className="text-sm text-[var(--muted)]">{member.email}</p>}
            <p className="text-sm text-[var(--muted)]">
              {memberRoleLabel(member.role, fr)}
              {member.suspended && <> · <strong>{fr ? 'Compte suspendu' : 'Account suspended'}</strong></>}
            </p>
          </div>
          <button type="button" className={dangerButton} disabled={busy} onClick={() => removeMember(member)}
            aria-label={fr ? `Retirer l’accès de ${member.displayName || member.email}` : `Remove access for ${member.displayName || member.email}`}>
            {fr ? 'Retirer l’accès' : 'Remove access'}
          </button>
        </li>)}
      </ul>}
    </section>
  </div>;
}
