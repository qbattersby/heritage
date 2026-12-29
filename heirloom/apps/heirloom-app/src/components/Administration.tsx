// Added 2026-12-29. AGPL-3.0-only.
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { useAuth, type AuthUser, type TreeRole } from '../lib/auth';
import { useI18n } from '../lib/i18n';
import { Icon } from './Header';
import './administration.css';

const endpoint = '/api/auth/administration';

interface AdminUser extends AuthUser {
  suspendedAt: string | null;
  memberships: { treeId: string; role: TreeRole }[];
}

interface Overview {
  currentUserId: string;
  users: AdminUser[];
  trees: { id: string; name: string }[];
}

type SiteAction = 'promote' | 'demote' | 'suspend' | 'reactivate' | 'revoke-sessions';
type Action =
  | { kind: 'site'; user: AdminUser; action: SiteAction }
  | { kind: 'tree'; user: AdminUser; treeId: string; treeName: string; role: TreeRole | 'NONE'; existing: boolean };

class AdminError extends Error {
  constructor(readonly status: number, readonly code?: string) { super('Administration request failed'); }
}

async function adminRequest<T>(path = '', init?: RequestInit): Promise<T> {
  const response = await fetch(endpoint + path, {
    credentials: 'same-origin', cache: 'no-store', redirect: 'error', ...init,
  });
  if (!response.ok) {
    const body = await response.json().catch(() => null) as { code?: string } | null;
    throw new AdminError(response.status, body?.code);
  }
  return response.json() as Promise<T>;
}

const copy = {
  en: {
    title: 'People & access',
    subtitle: 'Manage who can sign in and what they can do in Heritage.',
    treesLink: 'Family trees',
    accounts: 'Accounts',
    admins: 'Active administrators',
    trees: 'Family trees',
    find: 'Search accounts',
    searchPlaceholder: 'Name or email',
    noMatches: 'No accounts match your search.',
    you: 'Your account',
    active: 'Active',
    suspended: 'Suspended',
    member: 'Member',
    admin: 'Administrator',
    viewer: 'Viewer',
    editor: 'Editor',
    viewInfo: 'Can browse records in an assigned tree.',
    editInfo: 'Can add and update records in a tree. Administrators handle record deletion and tree settings.',
    adminInfo: 'Can manage every tree, account, and invitation.',
    roleGuide: 'Access levels',
    invite: 'Invite someone new',
    inviteInfo: 'Open a family tree and choose Members from the Tree menu to create a one-time invitation. You can change their access here after they join.',
    invitesOff: 'Invitations are disabled on this installation.',
    treeAccess: 'Tree access',
    treeAccessAdmin: 'An active administrator has full access to all trees. Individual tree roles apply if they become a member.',
    treeAccessEmpty: 'This account has no individual tree roles.',
    tree: 'Tree',
    role: 'Role',
    selectTree: 'Choose a tree',
    addTree: 'Add tree access',
    changeRole: 'Change role',
    changeTree: 'Save tree role',
    grantTree: 'Grant tree access',
    remove: 'Remove access',
    selectRole: 'Choose the new role for this tree.',
    grantInfo: 'This account will be able to access this tree.',
    removeInfo: 'This removes the individual role for this tree.',
    controls: 'Account controls',
    ownAccount: 'Manage your sign-in methods in Account.',
    account: 'Account',
    promote: 'Promote to administrator',
    demote: 'Change to member',
    suspend: 'Suspend account',
    reactivate: 'Reactivate account',
    'revoke-sessions': 'Sign out all devices',
    promoteInfo: 'This account will have full control of Heritage. They’ll need to sign in again.',
    demoteInfo: 'This account keeps its individual tree roles. Their devices will be signed out and unused invitations cancelled.',
    suspendInfo: 'This account cannot sign in until reactivated. Their devices will be signed out and unused invitations cancelled.',
    reactivateInfo: 'This account can sign in again with the role and tree access shown here.',
    sessionsInfo: 'This signs the account out on every device. They can sign in again.',
    password: 'Current password',
    passwordHelp: 'Confirm with the password for your own account.',
    wrongPassword: 'Check your current password and try again.',
    timeout: 'Too many attempts. Try again in a few minutes.',
    lastAdmin: 'Keep at least one active administrator.',
    ownError: 'Choose another account.',
    updateError: 'Could not complete the change. Refresh and try again.',
    loading: 'Loading accounts…',
    loadError: 'Could not load the account directory.',
    retry: 'Try again',
    saved: 'Changes saved.',
    cancel: 'Cancel',
    saving: 'Saving…',
  },
  fr: {
    title: 'Personnes et accès',
    subtitle: 'Gérez qui peut se connecter à Heritage et les actions que chaque personne peut effectuer.',
    treesLink: 'Arbres familiaux',
    accounts: 'Comptes',
    admins: 'Administrateurs actifs',
    trees: 'Arbres familiaux',
    find: 'Rechercher des comptes',
    searchPlaceholder: 'Nom ou courriel',
    noMatches: 'Aucun compte ne correspond à votre recherche.',
    you: 'Votre compte',
    active: 'Actif',
    suspended: 'Suspendu',
    member: 'Membre',
    admin: 'Administrateur',
    viewer: 'Lecteur',
    editor: 'Éditeur',
    viewInfo: 'Peut consulter les fiches d’un arbre auquel il a accès.',
    editInfo: 'Peut ajouter et modifier des fiches dans un arbre. Les administrateurs gèrent les suppressions et les paramètres des arbres.',
    adminInfo: 'Peut gérer tous les arbres, les comptes et les invitations.',
    roleGuide: 'Niveaux d’accès',
    invite: 'Inviter une personne',
    inviteInfo: 'Ouvrez un arbre familial et choisissez Membres dans le menu Arbre pour créer une invitation à usage unique. Vous pourrez modifier son accès ici après son inscription.',
    invitesOff: 'Les invitations sont désactivées sur cette installation.',
    treeAccess: 'Accès aux arbres',
    treeAccessAdmin: 'Un administrateur actif a accès à tous les arbres. Les rôles individuels s’appliquent si son compte devient membre.',
    treeAccessEmpty: 'Ce compte n’a aucun rôle individuel dans les arbres.',
    tree: 'Arbre',
    role: 'Rôle',
    selectTree: 'Choisir un arbre',
    addTree: 'Ajouter un accès',
    changeRole: 'Modifier le rôle',
    changeTree: 'Enregistrer le rôle',
    grantTree: 'Accorder l’accès',
    remove: 'Retirer l’accès',
    selectRole: 'Choisissez le nouveau rôle pour cet arbre.',
    grantInfo: 'Ce compte pourra accéder à cet arbre.',
    removeInfo: 'Le rôle individuel pour cet arbre sera retiré.',
    controls: 'Gestion du compte',
    ownAccount: 'Gérez vos méthodes de connexion dans la page Compte.',
    account: 'Compte',
    promote: 'Promouvoir au rôle d’administrateur',
    demote: 'Passer au rôle de membre',
    suspend: 'Suspendre le compte',
    reactivate: 'Réactiver le compte',
    'revoke-sessions': 'Déconnecter tous les appareils',
    promoteInfo: 'Ce compte aura le contrôle complet de Heritage. Une nouvelle connexion sera nécessaire.',
    demoteInfo: 'Ce compte conserve ses rôles individuels. Ses appareils seront déconnectés et ses invitations inutilisées seront annulées.',
    suspendInfo: 'Ce compte ne pourra plus se connecter avant d’être réactivé. Ses appareils seront déconnectés et ses invitations inutilisées seront annulées.',
    reactivateInfo: 'Ce compte pourra se reconnecter avec le rôle et les accès affichés ici.',
    sessionsInfo: 'Le compte sera déconnecté sur tous ses appareils. Il pourra se reconnecter.',
    password: 'Mot de passe actuel',
    passwordHelp: 'Confirmez avec le mot de passe de votre propre compte.',
    wrongPassword: 'Vérifiez votre mot de passe actuel et réessayez.',
    timeout: 'Trop de tentatives. Réessayez dans quelques minutes.',
    lastAdmin: 'Conservez au moins un administrateur actif.',
    ownError: 'Choisissez un autre compte.',
    updateError: 'Impossible d’effectuer la modification. Actualisez la page et réessayez.',
    loading: 'Chargement des comptes…',
    loadError: 'Impossible de charger le répertoire des comptes.',
    retry: 'Réessayer',
    saved: 'Modifications enregistrées.',
    cancel: 'Annuler',
    saving: 'Enregistrement…',
  },
};

type Labels = typeof copy.en;
const accountName = (user: AdminUser) => user.displayName?.trim() || user.email;
const normalize = (value: string) => value.toLowerCase().normalize('NFD').replace(/\p{Diacritic}/gu, '');

function Avatar({ user }: { user: AdminUser }) {
  const name = accountName(user);
  const initials = (user.displayName?.trim() ? name.split(/\s+/u).slice(0, 2) : [name])
    .map(part => Array.from(part)[0]).join('').toLocaleUpperCase();
  return <span className="admin-avatar" aria-hidden="true">{initials}</span>;
}

function RoleOptions({ labels }: { labels: Labels }) {
  return <>
    <option value="VIEWER">{labels.viewer}</option>
    <option value="CONTRIBUTOR">{labels.editor}</option>
  </>;
}

export default function Administration() {
  const { lang } = useI18n();
  const { status, refreshSession } = useAuth();
  const labels = copy[lang];
  const [data, setData] = useState<Overview | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);
  const [version, setVersion] = useState(0);
  const [selectedId, setSelectedId] = useState('');
  const [search, setSearch] = useState('');
  const [action, setAction] = useState<Action | null>(null);
  const [saved, setSaved] = useState(false);
  const [focusDetails, setFocusDetails] = useState(false);
  const detailsHeading = useRef<HTMLHeadingElement>(null);

  useEffect(() => {
    const controller = new AbortController();
    void adminRequest<Overview>('', { signal: controller.signal }).then(value => {
      if (!controller.signal.aborted) {
        setData(value);
        setLoadFailed(false);
      }
    }).catch(error => {
      if (controller.signal.aborted) return;
      setData(null);
      setLoadFailed(true);
      if (error instanceof AdminError && [401, 403].includes(error.status)) void refreshSession().catch(() => {});
    });
    return () => controller.abort();
  }, [version, refreshSession]);

  const current = data?.currentUserId;
  const users = data?.users ?? [];
  const selected = users.find(user => user.id === (selectedId || current));
  const query = normalize(search.trim());
  const directory = users.filter(user => normalize(accountName(user)).includes(query) || normalize(user.email).includes(query))
    .sort((a, b) => Number(b.id === current) - Number(a.id === current) ||
      accountName(a).localeCompare(accountName(b), lang) || a.email.localeCompare(b.email, lang));
  const activeAdmins = users.filter(user => user.role === 'ADMIN' && user.suspendedAt === null).length;

  useEffect(() => {
    if (focusDetails && detailsHeading.current) {
      detailsHeading.current.focus();
      setFocusDetails(false);
    }
  }, [focusDetails, selected]);

  function choose(next: Action) {
    setSaved(false);
    setAction(next);
  }

  async function apply(currentPassword: string, role?: TreeRole) {
    if (!action) return;
    const userPath = '/users/' + encodeURIComponent(action.user.id);
    const path = userPath + (action.kind === 'site' ? '/' + action.action : '/trees/' + encodeURIComponent(action.treeId));
    const body = action.kind === 'site'
      ? { currentPassword }
      : action.role === 'NONE' ? { role: 'NONE' } : { role: role ?? action.role, currentPassword };
    try {
      await adminRequest(path, {
        method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
      });
    } catch (error) {
      if (error instanceof AdminError && error.status === 401) void refreshSession().catch(() => {});
      throw error;
    }
  }

  return <main className="admin-page">
    <header className="admin-intro">
      <Link className="admin-back" to="/trees"><Icon name="left" />{labels.treesLink}</Link>
      <h1>{labels.title}</h1>
      <p>{labels.subtitle}</p>
    </header>
    {saved && <p className="admin-notice" role="status"><Icon name="check" />{labels.saved}</p>}
    {loadFailed ? <div className="admin-load">
      <p role="alert">{labels.loadError}</p>
      <button className="admin-button" type="button" onClick={() => { setLoadFailed(false); setVersion(value => value + 1); }}>
        {labels.retry}
      </button>
    </div> : data === null ? <p className="admin-load" role="status">{labels.loading}</p> : <>
      <dl className="admin-summary">
        <div><dt>{labels.accounts}</dt><dd>{users.length}</dd></div>
        <div><dt>{labels.admins}</dt><dd>{activeAdmins}</dd></div>
        <div><dt>{labels.trees}</dt><dd>{data.trees.length}</dd></div>
      </dl>
      <div className="admin-workspace">
        <section className="admin-panel admin-directory" aria-labelledby="admin-accounts">
          <div className="admin-section-header">
            <h2 id="admin-accounts">{labels.accounts}</h2>
            <label className="admin-search">
              <span className="sr-only">{labels.find}</span>
              <Icon name="search" />
              <input type="search" placeholder={labels.searchPlaceholder} value={search}
                onChange={event => setSearch(event.target.value)} />
            </label>
          </div>
          {directory.length ? <ul className="admin-people">
            {directory.map(user => <li key={user.id}>
              <button type="button" aria-current={user.id === selected?.id || undefined}
                onClick={() => { setSelectedId(user.id); setFocusDetails(true); }}>
                <Avatar user={user} />
                <span className="admin-identity">
                  <strong>{accountName(user)}</strong>
                  {user.displayName?.trim() && <small>{user.email}</small>}
                  <span className="admin-person-role">
                    {user.role === 'ADMIN' ? labels.admin : labels.member}
                    {user.id === current && <> · {labels.you}</>}
                    {user.suspendedAt && <> · {labels.suspended}</>}
                  </span>
                </span>
                <Icon name="next" />
              </button>
            </li>)}
          </ul> : <p className="admin-empty" role="status">{labels.noMatches}</p>}
        </section>
        {selected && <AccountDetails key={selected.id} user={selected} own={selected.id === current}
          trees={data.trees} labels={labels} heading={detailsHeading} choose={choose} />}
      </div>
      <div className="admin-help">
        <section className="admin-panel admin-role-guide" aria-labelledby="admin-access-levels">
          <h2 id="admin-access-levels">{labels.roleGuide}</h2>
          <dl>
            <div><dt>{labels.viewer}</dt><dd>{labels.viewInfo}</dd></div>
            <div><dt>{labels.editor}</dt><dd>{labels.editInfo}</dd></div>
            <div><dt>{labels.admin}</dt><dd>{labels.adminInfo}</dd></div>
          </dl>
        </section>
        <section className="admin-panel admin-invite" aria-labelledby="admin-invite">
          <h2 id="admin-invite">{labels.invite}</h2>
          <p>{status?.invitationsEnabled === false ? labels.invitesOff : labels.inviteInfo}</p>
          {status?.invitationsEnabled !== false && <Link className="admin-button" to="/trees">
            <Icon name="tree" />{labels.treesLink}
          </Link>}
        </section>
      </div>
    </>}
    {action && <ConfirmDialog labels={labels} action={action} apply={apply}
      close={() => setAction(null)} complete={() => {
        setAction(null);
        setSaved(true);
        setFocusDetails(true);
        setVersion(value => value + 1);
      }} />}
  </main>;
}

function AccountDetails({ user, own, trees, labels, heading, choose }: {
  user: AdminUser;
  own: boolean;
  trees: Overview['trees'];
  labels: Labels;
  heading: React.RefObject<HTMLHeadingElement | null>;
  choose(action: Action): void;
}) {
  const [newTreeId, setNewTreeId] = useState('');
  const [newRole, setNewRole] = useState<TreeRole>('VIEWER');
  const memberships = new Map(user.memberships.map(membership => [membership.treeId, membership.role]));
  const availableTrees = trees.filter(tree => !memberships.has(tree.id));
  const newTree = availableTrees.find(tree => tree.id === newTreeId);

  function openTreeChange(tree: Overview['trees'][number], role: TreeRole | 'NONE', existing: boolean) {
    choose({ kind: 'tree', user, treeId: tree.id, treeName: tree.name, role, existing });
  }

  function openAccountChange(action: SiteAction) {
    choose({ kind: 'site', user, action });
  }

  return <section className="admin-panel admin-details" aria-labelledby="admin-person">
    <div className="admin-profile">
      <Avatar user={user} />
      <div className="admin-identity">
        <h2 ref={heading} id="admin-person" tabIndex={-1}>{accountName(user)}</h2>
        {user.displayName?.trim() && <p>{user.email}</p>}
      </div>
      <div className="admin-badges">
        {own && <span className="admin-badge" data-kind="own">{labels.you}</span>}
        <span className="admin-badge" data-kind={user.role === 'ADMIN' ? 'administrator' : undefined}>
          {user.role === 'ADMIN' ? labels.admin : labels.member}
        </span>
        <span className="admin-badge" data-kind={user.suspendedAt ? 'suspended' : 'active'}>
          {user.suspendedAt ? labels.suspended : labels.active}
        </span>
      </div>
    </div>

    <section className="admin-detail-section" aria-labelledby="admin-tree-access">
      <h3 id="admin-tree-access">{labels.treeAccess}</h3>
      {user.role === 'ADMIN' && <p>{labels.treeAccessAdmin}</p>}
      {memberships.size === 0 ? <p>{labels.treeAccessEmpty}</p> : <ul className="admin-memberships">
        {trees.map(tree => {
          const role = memberships.get(tree.id);
          if (!role) return null;
          return <li key={tree.id}>
            <span className="admin-membership"><Icon name="tree" /><strong>{tree.name}</strong>
              <span className="admin-badge" data-kind={role === 'CONTRIBUTOR' ? 'administrator' : undefined}>
                {role === 'CONTRIBUTOR' ? labels.editor : labels.viewer}
              </span>
            </span>
            <span className="admin-actions">
              <button className="admin-button" type="button" aria-label={labels.changeRole + ' · ' + tree.name}
                onClick={() => openTreeChange(tree, role, true)}>{labels.changeRole}</button>
              <button className="admin-button" type="button" aria-label={labels.remove + ' · ' + tree.name}
                onClick={() => openTreeChange(tree, 'NONE', true)}>{labels.remove}</button>
            </span>
          </li>;
        })}
      </ul>}
      {availableTrees.length > 0 && <form className="admin-grant" onSubmit={event => {
        event.preventDefault();
        if (newTree) openTreeChange(newTree, newRole, false);
      }}>
        <label><span id="admin-grant-tree-label">{labels.tree}</span>
          <select aria-labelledby="admin-grant-tree-label" required value={newTree?.id ?? ''}
            onChange={event => setNewTreeId(event.target.value)}>
            <option value="">{labels.selectTree}</option>
            {availableTrees.map(tree => <option key={tree.id} value={tree.id}>{tree.name}</option>)}
          </select>
        </label>
        <label><span id="admin-grant-role-label">{labels.role}</span>
          <select aria-labelledby="admin-grant-role-label" value={newRole} onChange={event => setNewRole(event.target.value as TreeRole)}>
            <RoleOptions labels={labels} />
          </select>
        </label>
        <button type="submit" className="family-primary" disabled={!newTree}>
          <Icon name="plus" />{labels.addTree}
        </button>
      </form>}
    </section>

    <section className="admin-detail-section" aria-labelledby="admin-controls">
      <h3 id="admin-controls">{labels.controls}</h3>
      {own ? <><p>{labels.ownAccount}</p><Link className="admin-button" to="/account">{labels.account}</Link></>
        : <div className="admin-actions">
          {user.role === 'ADMIN' && <button className="admin-button" onClick={() => openAccountChange('demote')}>{labels.demote}</button>}
          {user.role === 'MEMBER' && !user.suspendedAt && <button className="admin-button"
            onClick={() => openAccountChange('promote')}>{labels.promote}</button>}
          {!user.suspendedAt && <button className="admin-button" onClick={() => openAccountChange('revoke-sessions')}>{labels['revoke-sessions']}</button>}
          <button className="admin-button" data-danger={!user.suspendedAt || undefined}
            onClick={() => openAccountChange(user.suspendedAt ? 'reactivate' : 'suspend')}>
            {user.suspendedAt ? labels.reactivate : labels.suspend}
          </button>
        </div>}
    </section>
  </section>;
}

function ConfirmDialog({ labels, action, apply, close, complete }: {
  labels: Labels;
  action: Action;
  apply(password: string, role?: TreeRole): Promise<void>;
  close(): void;
  complete(): void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [password, setPassword] = useState('');
  const [role, setRole] = useState<TreeRole>(action.kind === 'tree' && action.role !== 'NONE' ? action.role : 'VIEWER');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<keyof Labels | null>(null);
  const remove = action.kind === 'tree' && action.role === 'NONE';
  const edit = action.kind === 'tree' && action.existing && !remove;
  const title = action.kind === 'site' ? labels[action.action] : remove ? labels.remove : edit ? labels.changeRole : labels.grantTree;
  const effects = {
    promote: labels.promoteInfo, demote: labels.demoteInfo, suspend: labels.suspendInfo,
    reactivate: labels.reactivateInfo, 'revoke-sessions': labels.sessionsInfo,
  };
  const explanation = action.kind === 'site' ? effects[action.action] : remove ? labels.removeInfo : edit ? labels.selectRole : labels.grantInfo;

  useEffect(() => { dialog.current?.showModal(); }, []);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      await apply(password, action.kind === 'tree' && !remove ? role : undefined);
      dialog.current?.close();
      complete();
    } catch (cause) {
      setPassword('');
      if (cause instanceof AdminError && cause.code === 'CURRENT_PASSWORD') setError('wrongPassword');
      else if (cause instanceof AdminError && cause.code === 'LAST_ADMIN') setError('lastAdmin');
      else if (cause instanceof AdminError && cause.code === 'OWN_ACCOUNT') setError('ownError');
      else if (cause instanceof AdminError && cause.status === 429) setError('timeout');
      else setError('updateError');
    } finally {
      setBusy(false);
    }
  }

  return <dialog className="admin-dialog" ref={dialog} aria-labelledby="admin-confirm-title" aria-describedby="admin-confirm-explanation"
    onClose={close} onCancel={event => { if (busy) event.preventDefault(); }}>
    <form onSubmit={event => void submit(event)}>
      <h2 id="admin-confirm-title">{title}</h2>
      <p className="admin-dialog-target">
        <strong>{accountName(action.user)}</strong>
        {action.kind === 'tree' && <> · {action.treeName}</>}
      </p>
      <p id="admin-confirm-explanation">{explanation}</p>
      {edit && <label><span id="admin-confirm-role-label">{labels.role}</span>
        <select aria-labelledby="admin-confirm-role-label" value={role}
          onChange={event => setRole(event.target.value as TreeRole)} disabled={busy}>
          <RoleOptions labels={labels} />
        </select>
      </label>}
      {!remove && <label><span id="admin-confirm-password-label">{labels.password}</span>
        <input type="password" autoComplete="current-password" required maxLength={200}
          aria-labelledby="admin-confirm-password-label" aria-describedby="admin-password-help"
          value={password} onChange={event => setPassword(event.target.value)}
          readOnly={busy} />
        <small id="admin-password-help">{labels.passwordHelp}</small>
      </label>}
      {error && <p className="admin-error" role="alert">{labels[error]}</p>}
      <div className="admin-dialog-buttons">
        <button type="button" className="admin-button" onClick={() => dialog.current?.close()} disabled={busy}>{labels.cancel}</button>
        <button type="submit" className="family-primary" disabled={busy || (edit && action.role === role)}>
          {busy ? labels.saving : edit ? labels.changeTree : title}
        </button>
      </div>
    </form>
  </dialog>;
}
