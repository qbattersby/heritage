/* Heirloom standalone. AGPL-3.0-only. */
import { useI18n } from '../../lib/i18n';
import type { AuthUser, TreeRole } from '../../lib/auth';

export type TreeAccess = 'ADMIN' | TreeRole;

export function treeAccess(user: AuthUser | null, treeId: string): TreeAccess {
  if (user?.role === 'ADMIN') return 'ADMIN';
  return user?.treeRoles?.[treeId] === 'CONTRIBUTOR' ? 'CONTRIBUTOR' : 'VIEWER';
}

export function memberRoleLabel(role: TreeRole, fr: boolean) {
  return role === 'CONTRIBUTOR' ? (fr ? 'Éditeur' : 'Editor') : (fr ? 'Lecteur' : 'Viewer');
}

export function memberRoleDescription(role: TreeRole, fr: boolean) {
  if (role === 'CONTRIBUTOR') return fr
    ? 'Ajout et modification de fiches, d’événements et de sources dans cet arbre. Les éditeurs peuvent aussi téléverser des photos, ajouter des liens familiaux et utiliser Indices et Lieux. Les administrateurs gèrent les suppressions et le partage.'
    : 'Add and edit people, events, and sources in this tree. Editors can also upload photos, add family links, and use Hints and Places. Administrators manage deletions and sharing.';
  return fr
    ? 'Accès en lecture seule aux fiches, aux coordonnées, aux photos et aux sources de cet arbre.'
    : 'Read-only access to this tree’s records, contact details, photos, and sources.';
}

export function TreeIdentity({ access }: { access: TreeAccess }) {
  const fr = useI18n().lang === 'fr';
  return <span className="tree-identity">
    {access === 'ADMIN' ? (fr ? 'Modifiable' : 'Editable') : access === 'CONTRIBUTOR' ? memberRoleLabel(access, fr)
      : (fr ? 'Lecture seule' : 'Read-only')}
  </span>;
}

// Standalone trees do not carry a reference-library designation.
export function isReference(_name: string) { return false; }
