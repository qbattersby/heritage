/* Modified 2026-12-28 for the private family browser. AGPL-3.0-only. */
import { useMutation, useQuery } from '@apollo/client/react';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { lazy, Suspense, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { Link, useParams } from 'react-router-dom';
import { Header, Icon, Mark } from '../components/Header';
import { MembersPanel } from '../components/MembersPanel';
import { AddressField } from '../components/tree-edit/AddressField';
import { PersonPanel } from '../components/tree-edit/PersonPanel';
import {
  CREATE_PERSON,
  DELETE_PERSON,
  TREE_CANVAS,
  TREE_SOURCES,
} from '../components/tree-edit/operations';
import { PersonProfile, UnionProfile } from '../components/tree-edit/Profile';
import { writeError } from '../components/tree-edit/editorWrites';
import { fieldClass, revealInDrawer, smallButton } from '../components/tree-edit/ui';
import { UnionPanel } from '../components/tree-edit/UnionPanel';
import { useResearch } from '../components/tree2d/research';
import { TreeIdentity, isReference, treeAccess } from '../components/tree2d/TreeIdentity';
import { HintReview, type Decisions } from '../components/tree2d/HintReview';
import type { Book } from '../components/tree2d/notebook';
import { TreeGuide } from '../components/tree2d/TreeGuide';
import { Finder } from '../components/tree2d/Finder';
import { Pedigree } from '../components/tree2d/Pedigree';
import { Family } from '../components/tree2d/Family';
import { rememberPortrait, returnToTree } from '../components/tree2d/motion';
import '../components/tree2d/transitions.css';
import { Portrait, shortDate, sidebarBirthDate } from '../components/tree2d/PersonCard';
import '../components/tree2d/family.css';
import '../components/tree2d/workspace.css';
import { FanChart } from '../components/tree2d/FanChart';
import { isLibrary, isResearch, isReview, isTimeline, useTreeNavigation } from '../components/tree2d/navigation';
import { TreeCanvas } from '../components/tree2d/TreeCanvas';
import {
  type TreePerson,
  type TreeUnion,
} from '../components/tree2d/layout';
import type { Sex } from '../generated/graphql';
import { icons } from '../lib/icons';
import {
  displayName,
  enumLabel,
  NAME_PREFIXES,
  NAME_SUFFIXES,
  SEXES,
} from '../lib/genealogy';
import { useDirectory } from '../components/tree2d/directory';
import { useAuth } from '../lib/auth';
import { useI18n } from '../lib/i18n';
import { useTitle } from '../lib/useTitle';
import { useNotify } from '../lib/notify';

function PlacesUnavailable() {
  const fr = useI18n().lang === 'fr';
  return <div className="family-loading" role="alert">
    {fr ? 'Lieux est indisponible. Vous pouvez consulter les autres vues ou recharger la page.' :
      'Places couldn’t load. You can use the other views or reload the page to try again.'}
  </div>;
}
// A lost connection while fetching the optional bundle must never take down
// the rest of the tree or discard a draft in this tab.
const Places = lazy(() => import('../components/tree2d/places/Places').catch(() => ({ default: PlacesUnavailable })));

function ToolStatus({ title, onClose, failed }: { title: [string, string]; onClose(): void; failed?: boolean }) {
  const { lang, t } = useI18n();
  const fr = lang === 'fr';
  const dialog = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => {
    const el = dialog.current!;
    el.showModal();
    return () => el.close();
  }, []);
  const name = title[fr ? 1 : 0];
  return <dialog ref={dialog} className="family-search" aria-label={name}
    onCancel={event => { event.preventDefault(); onClose(); }}>
    <div className="family-row">
      <p role={failed ? 'alert' : 'status'}>{failed ?
        name + (fr ? ' indisponible. Enregistrez votre travail avant de recharger la page.' : ' unavailable. Save your work before reloading the page.') :
        (fr ? 'Chargement…' : 'Loading…')}</p>
      <button type="button" onClick={onClose} aria-label={t('close')}><Icon name="close" /></button>
    </div>
  </dialog>;
}
const SourcesPanel = lazy(() => import('../components/tree-edit/SourcesPanel').then(module => ({ default: module.SourcesPanel })).catch(() => ({
  default: function SourcesUnavailable() {
    const { lang } = useI18n();
    return <p role="alert">{lang === 'fr' ? 'Sources indisponibles. Rechargez la page.' : 'Sources unavailable. Reload the page.'}</p>;
  },
})));
const Relationship = lazy(() => import('../components/tree2d/Relationship').catch(() => ({
  default: function Unavailable() {
    const fr = useI18n().lang === 'fr';
    return <p role="alert">{fr ? 'Lien de parenté indisponible.' : 'Relationship calculator unavailable.'}</p>;
  },
})));
const ResearchDesk = lazy(() => import('../components/tree2d/ResearchDesk').then(module => ({ default: module.ResearchDesk })).catch(() => ({
  default: (props: { onClose(): void }) => <ToolStatus title={['Research', 'Recherche']} failed onClose={props.onClose} />,
})));
const Library = lazy(() => import('../components/tree2d/Library').catch(() => ({
  default: (props: { onClose(): void }) => <ToolStatus title={['Bookmarks & dates', 'Signets et dates']} failed onClose={props.onClose} />,
})));
const TreeReview = lazy(() => import('../components/tree2d/TreeReview').catch(() => ({
  default: (props: { onClose(): void }) => <ToolStatus title={['Review tree', 'Vérifier l’arbre']} failed onClose={props.onClose} />,
})));
const Timeline = lazy(() => import('../components/tree2d/timeline/Timeline').catch(() => ({
  default: (props: { onClose(): void }) => <ToolStatus title={['Timeline', 'Chronologie']} failed onClose={props.onClose} />,
})));
const RevisionHistory = lazy(() => import('../components/tree-edit/RevisionHistory').catch(() => ({
  default: (props: { onClose(): void }) => <ToolStatus title={['Revision history', 'Historique']} failed onClose={props.onClose} />,
})));
const TreeSearchModal = lazy(() => import('../components/tree2d/TreeSearchModal').catch(() => ({
  default: (props: { onClose(): void }) => <ToolStatus title={['Search all records', 'Rechercher dans tous les dossiers']} failed onClose={props.onClose} />,
})));

const addLabelClass =
  'flex flex-col gap-1 text-xs font-medium text-stone-500 dark:text-stone-400';

function AddPersonForm({
  treeId,
  onDone,
  onError,
}: {
  treeId: string;
  onDone(id: string): void;
  onError(): void;
}) {
  const { t, lang } = useI18n();
  const [firstName, setFirstName] = useState('');
  const [lastName, setLastName] = useState('');
  const [birthName, setBirthName] = useState('');
  const [sex, setSex] = useState<Sex>('UNKNOWN');
  const [nickname, setNickname] = useState('');
  const [namePrefix, setNamePrefix] = useState('');
  const [nameSuffix, setNameSuffix] = useState('');
  const [notes, setNotes] = useState('');
  const [address, setAddress] = useState('');
  const [email, setEmail] = useState('');
  const [phone, setPhone] = useState('');
  const [createPerson, { loading }] = useMutation(CREATE_PERSON, {
    refetchQueries: ['TreeCanvas'], awaitRefetchQueries: true,
  });

  return (
    <form
      className="flex flex-col gap-2.5"
      onSubmit={(event) => {
        event.preventDefault();
        void createPerson({
          variables: {
            input: {
              treeId,
              firstName: firstName || null,
              lastName: lastName || null,
              birthName: birthName || null,
              namePrefix: namePrefix || null,
              nameSuffix: nameSuffix || null,
              nickname: nickname || null,
              sex,
              notes: notes || null,
              address: address || null,
              email: email || null,
              phone: phone || null,
            },
          },
        })
          .then((result) => {
            const id = result.data?.createPerson.id;
            if (id) onDone(id);
          })
          .catch(onError);
      }}
    >
      <label className={addLabelClass}>
        {t('firstNamesL')}
        <input
          autoFocus
          value={firstName}
          onChange={(e) => setFirstName(e.target.value)}
          className={fieldClass}
        />
      </label>
      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
        <label className={addLabelClass}>
          {t('familyNameL')}
          <input
            value={lastName}
            onChange={(e) => setLastName(e.target.value)}
            className={fieldClass}
          />
        </label>
        <label className={addLabelClass}>
          {t('maidenNameL')}
          <input
            value={birthName}
            onChange={(e) => setBirthName(e.target.value)}
            className={fieldClass}
          />
        </label>
      </div>
      <fieldset className={addLabelClass}>
        <legend className="mb-1">{t('sexL')}</legend>
        <div className="grid grid-cols-2 gap-2">
          {SEXES.map((value) => (
            <button
              key={value}
              type="button"
              aria-pressed={sex === value}
              onClick={() => setSex(value)}
              className={`rounded-lg border px-2 py-2 text-sm font-medium transition ${
                sex === value
                  ? 'border-amber-500 bg-amber-50 text-amber-800 dark:bg-stone-800 dark:text-amber-300'
                  : 'border-stone-200 text-stone-500 hover:border-amber-300 dark:border-stone-700 dark:text-stone-300'
              }`}
            >
              {enumLabel('sex', value, lang)}
            </button>
          ))}
        </div>
      </fieldset>
      <details className="rounded-xl border border-stone-200/70 px-3 py-2 dark:border-stone-700/60">
        <summary className="cursor-pointer select-none text-xs font-medium text-stone-500 marker:text-stone-400 dark:text-stone-400">
          {t('moreInfo')}
        </summary>
        <div className="mt-2 flex flex-col gap-2">
          <input
            placeholder={t('nicknameL')}
            value={nickname}
            onChange={(e) => setNickname(e.target.value)}
            className={fieldClass}
          />
          <div className="flex gap-2">
            <input
              list="add-name-prefix-options"
              placeholder={t('prefixL')}
              value={namePrefix}
              onChange={(e) => setNamePrefix(e.target.value)}
              className={`${fieldClass} flex-1`}
            />
            <input
              list="add-name-suffix-options"
              placeholder={t('suffixL')}
              value={nameSuffix}
              onChange={(e) => setNameSuffix(e.target.value)}
              className={`${fieldClass} flex-1`}
            />
            <datalist id="add-name-prefix-options">
              {NAME_PREFIXES.map((value) => (
                <option key={value} value={value} />
              ))}
            </datalist>
            <datalist id="add-name-suffix-options">
              {NAME_SUFFIXES.map((value) => (
                <option key={value} value={value} />
              ))}
            </datalist>
          </div>
          <textarea
            placeholder={t('notesL')}
            rows={2}
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            className={fieldClass}
          />
        </div>
      </details>
      <details className="rounded-xl border border-stone-200/70 px-3 py-2 dark:border-stone-700/60">
        <summary className="cursor-pointer select-none text-xs font-medium text-stone-500 marker:text-stone-400 dark:text-stone-400">
          {t('contactL')}
        </summary>
        <div className="mt-2 flex flex-col gap-2">
          <AddressField
            value={address}
            onChange={setAddress}
            placeholder={t('addressL')}
            className={fieldClass}
          />
          <input
            type="email"
            placeholder={t('emailL')}
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            className={fieldClass}
          />
          <input
            type="tel"
            placeholder={t('phoneL')}
            value={phone}
            onChange={(e) => setPhone(e.target.value)}
            className={fieldClass}
          />
        </div>
      </details>
      <button type="submit" disabled={loading} className={smallButton}>
        {loading ? t('submitting') : t('createAction')}
      </button>
    </form>
  );
}

export function TreeView() {
  const { id = '' } = useParams();
  return <TreeBrowser key={id} id={id} />;
}

const emptyRoster: TreePerson[] = [];

const gedcomProblemText = {
  FORMAT: { en: 'Check the GEDCOM format and export the file again.', fr: 'Vérifiez le format GEDCOM et exportez de nouveau le fichier.' },
  REFERENCE: { en: 'A record identifier or reference is missing or invalid.', fr: 'Un identifiant ou une référence de fiche est manquant ou invalide.' },
  CITATION: { en: 'A citation is invalid or its source is missing.', fr: 'Une citation est invalide ou sa source est manquante.' },
  FAMILY: { en: 'A family relationship could not be imported.', fr: 'Un lien familial n’a pas pu être importé.' },
  SEX_DUPLICATE: { en: 'A person can have only one SEX field.', fr: 'Une personne ne peut avoir qu’un seul champ SEX.' },
  SEX_UNSUPPORTED: { en: 'The SEX field must use M, F, X or U.', fr: 'Le champ SEX doit utiliser M, F, X ou U.' },
  NO_PEOPLE: { en: 'The file contains no people.', fr: 'Le fichier ne contient aucune personne.' },
};

// Only build the relatives inspector where workspace.css has room to dock it.
// In the horizontal bar the DOM and keyboard order stay the same across views.
const dockViewport = window.matchMedia('(min-width: 976px) and (min-height: 501px)');
function watchDock(update: () => void) {
  dockViewport.addEventListener('change', update);
  return () => dockViewport.removeEventListener('change', update);
}

// Expand in the tab even when the browser doesn't support or permit native
// fullscreen. The document includes editor confirmations rendered in portals.
function useFullScreen() {
  const [expanded, setExpanded] = useState(false);
  const requested = useRef(false);
  function leave() {
    if (!requested.current) return;
    requested.current = false;
    if (document.fullscreenElement === document.documentElement)
      void document.exitFullscreen().catch(() => {});
  }
  useLayoutEffect(() => {
    const changed = () => {
      if (requested.current && !document.fullscreenElement) {
        requested.current = false;
        setExpanded(false);
      }
    };
    document.addEventListener('fullscreenchange', changed);
    return () => {
      document.removeEventListener('fullscreenchange', changed);
      leave();
    };
  }, []);
  useEffect(() => {
    if (!expanded) return;
    const escape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented || document.querySelector('dialog[open], .family-drawer') ||
          (event.target instanceof Element && event.target.closest('[role="dialog"], [role="listbox"]'))) return;
      event.preventDefault();
      event.stopPropagation();
      leave();
      setExpanded(false);
    };
    document.addEventListener('keydown', escape, true);
    return () => document.removeEventListener('keydown', escape, true);
  }, [expanded]);
  async function toggle() {
    setExpanded(!expanded);
    if (expanded) return leave();
    if (!document.fullscreenEnabled || document.fullscreenElement) return;
    requested.current = true;
    try {
      await document.documentElement.requestFullscreen();
      // Exiting the tree while a native request is still in progress.
      if (!requested.current && document.fullscreenElement === document.documentElement)
        await document.exitFullscreen();
    } catch { requested.current = false; }
  }
  return { expanded, toggle };
}

function TreeBrowser({ id }: { id: string }) {
  const { t, lang } = useI18n();
  const fr = lang === 'fr';
  const { user } = useAuth();
  const access = treeAccess(user, id);
  const isAdmin = access === 'ADMIN';
  const canEdit = access !== 'VIEWER';
  const { expanded, toggle } = useFullScreen();
  const canDock = useSyncExternalStore(watchDock, () => dockViewport.matches);

  // A complete graph is a snapshot. Normalizing tens of thousands of IDs
  // into the editor cache blocks the tab, including during profile reads.
  const { data, loading, refetch, error } = useQuery(TREE_CANVAS, {
    variables: { id }, fetchPolicy: 'no-cache',
    // Keep Apollo refetches and the regular GraphQL path for older servers.
    context: user?.canvasVersion === 1 && /^[a-z0-9_-]+$/i.test(id)
      ? { uri: '/api/trees/' + id + '/canvas' } : undefined,
  });
  const [deletePerson] = useMutation(DELETE_PERSON);
  const {
    popup, setPopup, view: requestedView, setView, focus, jump, trail, fanGen, setFanGen, cameraRef,
    selected, select, recent, familyScroll, pedigreeRef, placesRef, setPlaceDrill, forPerson,
    panel: requested, setPanel, closePanel, editingProfile, priorProfile, previousLibrary, previousTasks, previousReview, previousTimeline, setConnection, visitPerson, deleted, isActive, fanCameraRef,
  } = useTreeNavigation(id);
  const view = requestedView === 'places' && !canEdit ? 'family' : requestedView;
  const tree = error ? undefined : data?.tree;
  // A restored bookmark is a navigation hint, never permission to read.
  // Wait for the current grant and validate its requested object first.
  const panel = useMemo(() => {
    if (!tree || !requested) return null;
    if (requested.kind === 'members' && !isAdmin) return null;
    if (!canEdit && ['editPerson', 'editUnion', 'add'].includes(requested.kind)) return null;
    if ('id' in requested) {
      const items = requested.kind === 'union' || requested.kind === 'editUnion' ? tree.unions : tree.persons;
      if (!items.some(item => item.id === requested.id)) return null;
    }
    return requested;
  }, [tree, requested, isAdmin, canEdit]);
  const activeRecord = useRef<{ treeId: string; user: typeof user; panel: typeof panel } | null>(null);
  useLayoutEffect(() => {
    activeRecord.current = { treeId: id, user, panel };
    return () => { activeRecord.current = null; };
  }, [id, user, panel]);
  const needsSources = canEdit && (panel?.kind === 'editPerson' || panel?.kind === 'editUnion');
  const editing = needsSources || panel?.kind === 'add' || (canEdit && panel?.kind === 'sources');
  const { evidence, reset: resetEvidence } = useResearch(id, canEdit && !!tree, editing);
  const loadResearch = evidence?.load;
  useEffect(() => {
    if (view === 'places') loadResearch?.();
  }, [view, loadResearch]);
  const { data: sourcesData, error: sourcesError, refetch: retrySources } = useQuery(TREE_SOURCES, {
    variables: { id }, skip: !needsSources,
  });
  const { message, modal } = useNotify();
  const fail = (reason?: unknown) => message.error(writeError(reason, lang));

  const tools = useRef<HTMLDialogElement>(null);
  const menuAnchor = useRef<HTMLButtonElement>(null);
  const finding = popup === 'find' && !!tree;
  // A decision belongs to this open tree. No names, matches or responses
  // go to local storage, the URL or the server.
  const [decisions, setDecisions] = useState<Decisions>(new Map());
  const [book, setBook] = useState<Book>({ entries: [], leads: [] });
  const [citationRevision, setCitationRevision] = useState(0);
  const [importing, setImporting] = useState(false);
  const [importBlocked, setImportBlocked] = useState(false);
  const importInputRef = useRef<HTMLInputElement>(null);
  const treeHasRecords = importBlocked || !!(tree?.persons.length || tree?.unions.length || sourcesData?.tree.sources.length);
  const importNeedsEmptyTree = fr
    ? 'L’importation GEDCOM exige un arbre vide. Créez un nouvel arbre vide pour importer ce fichier.'
    : 'GEDCOM import requires an empty tree. Create a new empty tree to import your file.';
  const importGedcom = async (file: File) => {
    if (!isAdmin || !isActive() || treeHasRecords || importing) return;
    setImporting(true);
    try {
      const response = await fetch(`/api/trees/${id}/gedcom/import`, {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'text/plain; charset=utf-8' },
        body: await file.text(),
      });
      if (!response.ok) {
        const problem = await response.json().catch(() => null) as {
          code?: string; line?: number; reason?: keyof typeof gedcomProblemText;
        } | null;
        if (response.status === 409 && problem?.code === 'GEDCOM_TREE_NOT_EMPTY') {
          setImportBlocked(true);
          message.error(importNeedsEmptyTree);
          return;
        }
        if (response.status === 400 && problem?.code === 'GEDCOM_INVALID') {
          const { line, reason } = problem;
          const heading = typeof line === 'number' && Number.isSafeInteger(line) && line > 0
            ? (fr ? `Fichier GEDCOM invalide à la ligne ${line}.` : `Invalid GEDCOM at line ${line}.`)
            : (fr ? 'Fichier GEDCOM invalide.' : 'Invalid GEDCOM file.');
          const detail = (reason && gedcomProblemText[reason]?.[lang]) ||
            (fr ? 'Vérifiez le fichier et réessayez.' : 'Check the file and try again.');
          message.error(`${heading} ${detail}`);
          return;
        }
        if (response.status === 413) {
          message.error(fr ? 'Ce fichier GEDCOM est trop volumineux.' : 'This GEDCOM file is too large.');
          return;
        }
        throw new Error(`HTTP ${response.status}`);
      }
      setImportBlocked(true);
      const { persons, unions, sources, citations } = await response.json() as {
        persons: number; unions: number; sources: number; citations: number;
      };
      message.success(fr
        ? `Importation terminée. ${persons} personne${persons > 1 ? 's' : ''}, ${unions} famille${unions > 1 ? 's' : ''}, ${sources} source${sources > 1 ? 's' : ''} et ${citations} citation${citations > 1 ? 's' : ''}.`
        : `Import complete. ${persons} ${persons === 1 ? 'person' : 'people'}, ${unions} ${unions === 1 ? 'family' : 'families'}, ${sources} source${sources === 1 ? '' : 's'} and ${citations} citation${citations === 1 ? '' : 's'}.`);
      resetEvidence();
      await refetch().then(result => {
        if (result.data?.tree.persons.length || result.data?.tree.unions.length) setImportBlocked(false);
      }).catch(() => message.warning(fr ? 'Rechargez la page pour afficher les données importées.' :
        'Reload the page to see the imported records.'));
    } catch {
      message.error(t('gedcomImportFailed'));
    } finally {
      setImporting(false);
    }
  };

  // Bulk removal from the canvas marquee selection
  const removePersons = async (ids: string[]) => {
    if (!isAdmin) return;
    try {
      for (const personId of ids) {
        await deletePerson({ variables: { id: personId } });
      }
      if ((panel?.kind === 'person' || panel?.kind === 'editPerson') && ids.includes(panel.id)) setPanel(null);
    } catch {
      fail();
    } finally {
      resetEvidence();
      await refetch();
    }
  };

  useTitle(t('treesTitle'));
  const treeUnions = useMemo<TreeUnion[]>(
    () =>
      tree?.unions.map((union) => ({
        id: union.id,
        type: union.type,
        dissolved: union.dissolved,
        date: union.date,
        partnerIds: union.partners.map((p) => p.id),
        childIds: union.children.map((c) => c.person.id),
      })) ?? [],
    [tree?.unions],
  );
  const roster = tree?.persons ?? emptyRoster;
  // Identity/photo saves return the changed fields. Fold them into the open
  // directory without refetching the graph or changing layout coordinates.
  type Patch = Pick<TreePerson, 'id' | 'firstName' | 'lastName' | 'sex' | 'photoMediaId'>;
  const [changes, setChanges] = useState(() => new Map<string, Patch>());
  const matches = (p: TreePerson, patch: Patch) => p.firstName === patch.firstName &&
    p.lastName === patch.lastName && p.sex === patch.sex && p.photoMediaId === patch.photoMediaId;
  const others = useMemo(() => {
    if (!changes.size) return roster;
    return roster.map(p => {
      const patch = changes.get(p.id);
      return patch && !matches(p, patch) ? { ...p, ...patch } : p;
    });
  }, [roster, changes]);
  useLayoutEffect(() => {
    if (!changes.size || !tree) return;
    const stillPending = new Map<string, Patch>();
    for (const p of roster) {
      const patch = changes.get(p.id);
      if (patch && !matches(p, patch)) stillPending.set(p.id, patch);
    }
    if (stillPending.size < changes.size) setChanges(stillPending);
  }, [roster, changes, tree]);
  function updated(change: Patch) {
    setChanges(previous => new Map(previous).set(change.id, change));
  }
  const sources = sourcesError ? undefined : sourcesData?.tree.sources;

  // Kinship of every person relative to the administrator’s own card.
  const selfId = isAdmin ? tree?.mySelfPersonId ?? null : null;
  const directory = useDirectory(others, treeUnions, selfId, lang);
  const { people, kinship, deepestId, families } = directory;
  const current = people.get(focus ?? '') ?? people.get(selfId ?? '') ?? people.get(deepestId ?? '');
  const history = trail.filter(stop => people.has(stop.id));
  while (history.length && history.at(-1)?.id === current?.id) history.pop();
  const previousPerson = history.at(-1);
  const activeProfile = useRef<HTMLButtonElement>(null);
  const keyboardVisit = useRef<'chart' | 'profile' | null>(null);
  const previewOrigin = useRef<HTMLElement | null>(null);
  const preview = selected && selected !== current?.id ? people.get(selected) : undefined;
  const subject = preview ?? current;
  function clearSelection() {
    // Clear becomes a disabled Back button on the first visit. If the card
    // that opened this preview is gone, keep keyboard focus on the person.
    if (!previewOrigin.current?.isConnected && document.activeElement?.matches('.family-current button:focus-visible'))
      previewOrigin.current = activeProfile.current;
    select(null);
  }
  function visit(pid: string, back = false) {
    previewOrigin.current = null;
    const origin = document.activeElement;
    keyboardVisit.current = origin?.matches(':focus-visible')
      ? origin.matches('.ancestor-node') ? 'chart' : 'profile'
      : null;
    visitPerson(current?.id, pid, back ? history : undefined);
  }
  function profile(pid: string, eventId?: string, source?: Element | null) {
    const visit = { kind: 'person' as const, id: pid, eventId };
    rememberPortrait(visit, source);
    setPanel(visit);
  }
  const gallery = {
    editorTree: canEdit ? id : undefined,
    photoId: popup && typeof popup === 'object' && 'photo' in popup ? popup.photo : null,
    onPhoto: (photo: string | null) => setPopup(photo ? { photo } : null),
  };
  function union(id: string, eventId?: string) { setPanel({ kind: 'union', id, eventId }); }
  function connect(id: string) { setPanel({ kind: 'connect', id }); }
  function choose(pid: string | null) {
    if (pid && ((pid === current?.id && !preview) || (pid === preview?.id && (view === 'family' || view === 'tree')))) {
      const card = preview ? '.person-card[aria-pressed="true"]' : '.person-card[aria-current]';
      profile(pid, undefined, stage.current?.querySelector(card + ' .family-avatar'));
    } else {
      const origin = document.activeElement;
      if (pid && pid !== current?.id) {
        previewOrigin.current = origin instanceof HTMLElement && origin.matches('.person-card:focus-visible') ? origin : null;
      }
      select(pid === current?.id ? null : pid);
    }
  }

  useLayoutEffect(() => {
    const dialog = tools.current;
    if (dialog && tree && popup === 'more') {
      const place = () => {
        const trigger = menuAnchor.current?.getBoundingClientRect();
        if (trigger) dialog.style.setProperty('--menu-origin', trigger.left + 'px');
      };
      place();
      dialog.showModal();
      window.addEventListener('resize', place);
      return () => {
        window.removeEventListener('resize', place);
        dialog.close();
      };
    }
  }, [popup, !!tree, expanded]);

  useLayoutEffect(() => {
    const origin = previewOrigin.current;
    if (!origin || panel) return;
    if (preview) activeProfile.current?.focus({ preventScroll: true });
    else {
      if (origin.isConnected && origin.getClientRects().length) origin.focus({ preventScroll: true });
      previewOrigin.current = null;
    }
  }, [preview, panel]);

  const unnamed = fr ? 'Personne sans nom' : 'Unnamed person';
  const title = panel?.kind === 'members' ? t('membersTitle')
    : panel?.kind === 'sources' ? t('sourcesTitle')
    : panel?.kind === 'add' ? t('addPerson')
    : panel?.kind === 'connect' ? fr ? 'Lien de parenté' : 'Relationship calculator'
    : panel?.kind === 'union' || panel?.kind === 'editUnion' ? t('unionLabel')
    : panel && 'id' in panel ? displayName(people.get(panel.id)) || unnamed : '';

  const drawer = useRef<HTMLElement>(null);
  const returnTo = useRef<HTMLElement | null>(null);
  const revisitEvent = useRef(false);
  useLayoutEffect(() => {
    if (popup || !revisitEvent.current) return;
    revisitEvent.current = false;
    const event = drawer.current?.querySelector<HTMLElement>('.record-event[aria-current="true"]');
    if (!event) return;
    revealInDrawer(event, true);
    event.focus({ preventScroll: true });
  }, [popup]);
  useLayoutEffect(() => {
    const body = drawer.current;
    const header = body?.firstElementChild;
    if (!body || !header) return;
    const measure = () => { body.style.scrollPaddingTop = header.getBoundingClientRect().height + 8 + 'px'; };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(header);
    return () => observer.disconnect();
  }, [panel]);
  useLayoutEffect(() => {
    if (panel) {
      if (!returnTo.current && document.activeElement instanceof HTMLElement) returnTo.current = document.activeElement;
      if (drawer.current) {
        drawer.current.scrollTop = 0;
        drawer.current.focus({ preventScroll: true });
      }
    } else if (returnTo.current || keyboardVisit.current) {
      const previous = returnTo.current;
      // Keep arrows working on the new generation. A held Enter must
      // never activate the Profile button as the chart is replaced.
      const chart = keyboardVisit.current === 'chart'
        ? stage.current?.querySelector<SVGElement | HTMLElement>('.ancestor-root, .ancestor-empty') : null;
      const target = previous?.isConnected && previous !== document.body && previous.getClientRects().length
        ? previous : chart ?? activeProfile.current;
      target?.focus({ preventScroll: true });
      returnTo.current = null;
    }
    keyboardVisit.current = null;
  }, [panel, jump]);

  // Leave Ant confirmation dialogs in their own portal. Within the overlay,
  // keyboard travel must stay on visible controls rather than the canvas behind it.
  function drawerKey(event: React.KeyboardEvent<HTMLElement>) {
    if (event.defaultPrevented || !event.currentTarget.contains(event.target as Node) ||
        (event.target as Element).closest('dialog[open]')) return;
    if (event.key === 'Escape') { closePanel(); return; }
    // A profile leaves the global header active. Only the chart is inert.
    // Editors still keep Tab inside the open form.
    if (event.key !== 'Tab') return;
    if (reading) {
      if (event.shiftKey && !expanded && (event.target as Element).closest('.profile-return')) {
        const menu = event.currentTarget.closest('.heritage')?.querySelector<HTMLButtonElement>('.family-menu');
        if (menu) { event.preventDefault(); menu.focus({ preventScroll: true }); }
      }
      return;
    }
    const controls = Array.from(event.currentTarget.querySelectorAll<HTMLElement>(
      'a[href],button,input,select,textarea,summary,[tabindex]'
    )).filter(el => el.tabIndex >= 0 && !el.matches(':disabled') && el.getClientRects().length);
    const first = controls[0], last = controls[controls.length - 1];
    if (event.target === event.currentTarget || event.target === (event.shiftKey ? first : last)) {
      event.preventDefault();
      (event.shiftKey ? last : first)?.focus();
    }
  }
  function drawerFocus(event: React.FocusEvent<HTMLElement>) {
    const item = event.target;
    if (item === drawer.current || item.closest('dialog, .family-drawer > .family-row')) return;
    requestAnimationFrame(() => {
      if (item.isConnected && document.activeElement === item && item.matches(':focus-visible'))
        revealInDrawer(item);
    });
  }
  const sourceError = sourcesError && <p role="alert">
    {fr ? 'Sources indisponibles. ' : 'Sources unavailable. '}
    <button className="underline" onClick={() => void retrySources().catch(fail)}>
      {fr ? 'Réessayer' : 'Retry'}
    </button>
  </p>;
  const find = () => setPopup('find');
  const findLabel = fr ? 'Rechercher' : 'Find person';
  const connectLabel = fr ? 'Lien de parenté' : 'Show connection';
  const screenLabel = expanded ? fr ? 'Quitter le plein écran' : 'Exit full screen' : fr ? 'Plein écran' : 'Full screen';
  const backLabel = preview ? fr ? 'Effacer la sélection' : 'Clear selection' : t('back');
  const menuLabel = fr ? 'Menu de l’arbre' : 'Tree menu';
  const centerLabel = fr ? 'Centrer' : 'Center';
  const profileLabel = fr ? 'Profil' : 'Profile';
  const lineage = view === 'fan' || view === 'pedigree';
  const portraitView = view === 'tree' || view === 'family';
  const inspected = portraitView && !!preview && canDock && !expanded;
  const centerSelection = preview && <button className="person-center" onClick={() => visit(preview.id)}
    aria-label={centerLabel} aria-description={displayName(preview)}>
    {!inspected && <Icon name="locate" />}<span>{centerLabel}</span>
  </button>;
  const treeMenu = <button type="button" ref={menuAnchor} className="family-more" disabled={!tree}
    aria-label={menuLabel} aria-description={tree?.name} title={menuLabel} aria-haspopup="dialog"
    aria-expanded={popup === 'more'} aria-controls="tree-menu"
    onClick={e => { e.currentTarget.focus({ preventScroll: true }); setPopup('more'); }}>
    <Icon name={expanded ? 'more' : 'down'} />
  </button>;
  const viewNames = { family: fr ? 'Famille' : 'Family', tree: t('treeView'), pedigree: fr ? 'Lignée' : 'Pedigree',
    fan: t('fanView'), places: fr ? 'Lieux' : 'Places' };
  const views = (['family', 'tree', 'pedigree', 'fan', 'places'] as const).filter(mode => mode !== 'places' || canEdit);
  const Ancestors = view === 'fan' ? FanChart : Pedigree;
  const crumb = (
        <div className="family-crumb">
          <Link className="family-home family-brand" to="/trees" aria-label={fr ? 'Arbres familiaux' : 'Family trees'}
            title={fr ? 'Arbres familiaux' : 'Family trees'}>
            {expanded ? <Icon name="left" /> : <><Mark /><span>Heritage</span></>}
          </Link>
          <div className={!expanded && tree ? 'tree-chooser' : undefined}>
            <h1 title={tree?.name}>{tree?.name ?? (fr ? 'Arbre familial' : 'Family tree')}</h1>
            {tree && <TreeIdentity access={access} />}
            {!expanded && tree && treeMenu}
          </div>
        </div>
  );
  const actions = (<>
        {(tree || expanded) && <div className="tree-actions-bar">
          <button className="family-find" disabled={!current} onClick={find} aria-haspopup="dialog" aria-label={findLabel}>
            <Icon name="search" /><span>{findLabel}</span>
          </button>
          {canEdit && !expanded && <button type="button" className="family-hints" disabled={!current || editing}
            aria-haspopup="dialog" aria-label={fr ? 'Indices' : 'Hints'} title={fr ? 'Indices' : 'Hints'}
            onClick={e => { e.currentTarget.focus({ preventScroll: true }); setPopup('hints'); }}><Icon name="hint" /><span>{fr ? 'Indices' : 'Hints'}</span></button>}
          {expanded && treeMenu}
          <button type="button" className="family-screen" onClick={toggle} aria-label={screenLabel} title={screenLabel}>
            <Icon name={expanded ? 'restore' : 'expand'} /><span>{screenLabel}</span>
          </button>
        </div>}
  </>);
  const inspectFamily = inspected ? families.forPerson(preview.id) : undefined;
  const parents = inspectFamily ? [...inspectFamily.parentIds] : [];
  const partners = inspectFamily ? [...new Set(inspectFamily.own.flatMap(group => group.partnerIds))].filter(pid => pid !== preview?.id) : [];
  const children = inspectFamily ? [...new Set(inspectFamily.own.flatMap(group => group.childIds))] : [];
  const reading = panel?.kind === 'person';
  const underlay = panel?.kind === 'editPerson' ? editingProfile : null;
  const reader = reading ? panel : underlay;
  const menuPerson = reader ? people.get(reader.id) : subject;
  // Keep the exact profile mounted behind its editor. On return, remount
  // the reader so it waits for queued writes and fetches current details.
  const edited = useRef<typeof underlay>(null);
  useLayoutEffect(() => {
    if (reading && panel === edited.current) setCitationRevision(value => value + 1);
    edited.current = underlay;
  }, [panel, reading, underlay]);
  useLayoutEffect(() => {
    const header = underlay && drawer.current?.closest('.heritage')?.querySelector('header');
    if (!header) return;
    header.inert = true;
    return () => { header.inert = false; };
  }, [underlay, expanded]);
  const previousProfile = priorProfile && people.has(priorProfile.id) ? priorProfile : null;
  const stage = useRef<HTMLDivElement>(null);
  const leavingProfile = useRef(false);
  useLayoutEffect(() => {
    if (leavingProfile.current && !panel && stage.current) returnToTree(stage.current);
    leavingProfile.current = reading;
  }, [panel, reading]);
  return (<>
    {!expanded && <Header inTree self={selfId ? people.get(selfId) : undefined}
      onSelf={selfId && !editing ? () => profile(selfId) : undefined}>{crumb}{actions}</Header>}
    <main className="family-browser" data-inspecting={inspected || undefined} data-portrait-view={portraitView || undefined} data-view={view} data-empty={!current || undefined} data-fullscreen={expanded || undefined}
      onKeyDown={e => {
        if (e.key === 'Escape' && preview && !panel && !finding && !e.defaultPrevented &&
            !(e.target as Element).closest('dialog[open]')) clearSelection();
      }}>
      <div className="family-heading" inert={!!underlay || (reading && !expanded)}>
        {expanded && crumb}
        {current && <div role="group" aria-label={fr ? 'Affichage' : 'View'} className="family-switch">
          {views.map(mode => (
            <button key={mode} aria-label={viewNames[mode]} aria-pressed={view === mode} onClick={() => setView(mode)}>
              <Icon name={mode} />{viewNames[mode]}
            </button>
          ))}
        </div>}
        {current && <label className="family-view-select">
          <Icon name={view} /><span>{viewNames[view]}</span><Icon name="down" />
          <select aria-label={fr ? 'Affichage' : 'View'} value={view}
            onChange={e => setView(e.currentTarget.value as typeof view)}>
            {views.map(mode => <option key={mode} value={mode}>{viewNames[mode]}</option>)}
          </select>
        </label>}
        {expanded && actions}
      </div>
      {subject && current && <div className="family-row family-current" inert={!!reader} data-preview={!!preview || undefined}
        data-lineage={lineage || undefined}>
        <div className="family-history">
          {inspected && <span className="inspect-label">{fr ? 'Aperçu' : 'Person preview'}</span>}
          <button disabled={!preview && !previousPerson} aria-label={backLabel}
            onClick={() => preview ? clearSelection() : previousPerson && visit(previousPerson.id, true)}
            aria-description={preview ? displayName(preview) : previousPerson ? displayName(people.get(previousPerson.id)) : undefined}>
            <Icon name={preview ? 'close' : 'left'} />
          </button>
          {selfId && people.has(selfId) && <button className="family-self"
            aria-label={fr ? 'Moi' : 'Me'} aria-description={fr ? 'Revenir à ma fiche dans l’arbre' : 'Center on me'}
            onClick={() => visit(selfId)}><Icon name="home" /><span>{fr ? 'Moi' : 'Me'}</span></button>}
        </div>
        <div className="person-heading" aria-live="polite" aria-atomic="true">
          <Portrait key={subject.id} person={subject} />
          <div>
            <strong title={displayName(subject)}>{displayName(subject) || unnamed}</strong>
            <small>{preview && <span className="sr-only">{fr ? 'Sélection · ' : 'Selected · '}</span>}
              {[inspected ? sidebarBirthDate(subject.birthDate, fr) : shortDate(subject.birthDate, fr),
                kinship.get(subject.id)].filter(Boolean).join(' · ')}</small>
          </div>
        </div>
        {!inspected && <div className="center-slot">{centerSelection}</div>}
        <button ref={activeProfile} className="family-primary" aria-label={profileLabel}
          onClick={e => profile(subject.id, undefined, e.currentTarget.parentElement?.querySelector('.person-heading .family-avatar'))}
          aria-description={displayName(subject)}>{!inspected && <Icon name="user" />}<span>{profileLabel}</span></button>
        {inspected && centerSelection}
        <button className="person-connect" onClick={() => connect(subject.id)} aria-label={connectLabel}>
          <Icon name="connect" /><span>{connectLabel}</span>
        </button>
        {inspected && <div className="inspect-relatives">
          {[{ label: 'Parents', group: parents }, { label: fr ? 'Partenaires' : 'Partners', group: partners },
            { label: fr ? 'Enfants' : 'Children', group: children }].map(({ label, group }) => {
            const nearby = group.slice(0, 3).map(pid => people.get(pid)).filter((p): p is TreePerson => !!p);
            if (!nearby.length) return null;
            return <div key={label}><h3>{label} <span>{group.length}</span></h3>
              {nearby.map(p => {
                const birth = sidebarBirthDate(p.birthDate, fr);
                return <button key={p.id} type="button" onClick={() => profile(p.id)}>
                  <Portrait person={p} />
                  <span className="inspect-identity">
                    <span>{displayName(p) || unnamed}</span>
                    {birth && <small><span className="sr-only">{fr ? 'Naissance ' : 'Born '}</span>{birth}</small>}
                  </span>
                  <Icon name="next" />
                </button>;
              })}
            </div>;
          })}
          {!parents.length && !partners.length && !children.length &&
            <p>{fr ? 'Aucun proche enregistré.' : 'No immediate relatives recorded.'}</p>}
        </div>}
      </div>}
      {menuPerson && evidence && !editing && isLibrary(popup) &&
        <Suspense fallback={<ToolStatus title={['Bookmarks & dates', 'Signets et dates']} onClose={() => setPopup(null)} />}>
          <Library treeId={id} person={menuPerson} people={people} unions={treeUnions} evidence={evidence}
            visit={popup.library} onClose={() => setPopup(null)} onProfile={profile} onUnion={union} />
        </Suspense>}
      {tree && evidence && !editing && isReview(popup) &&
        <Suspense fallback={<ToolStatus title={['Review tree', 'Vérifier l’arbre']} onClose={() => setPopup(null)} />}>
          <TreeReview title={tree.name} people={people} unions={treeUnions} evidence={evidence}
            visit={popup.review} onCompare={review => setPopup({ review })} onClose={() => setPopup(null)} onProfile={profile} onUnion={union} />
        </Suspense>}
      {evidence && !editing && isTimeline(popup) && menuPerson &&
        <Suspense fallback={<ToolStatus title={['Timeline', 'Chronologie']} onClose={() => setPopup(null)} />}>
          <Timeline person={menuPerson} people={people} families={families} unions={treeUnions}
            evidence={evidence} visit={popup.timeline} onClose={() => setPopup(null)} onProfile={profile} onUnion={union} />
        </Suspense>}
      {evidence && !editing && isResearch(popup) && menuPerson &&
        <Suspense fallback={<ToolStatus title={['Research', 'Recherche']} onClose={() => setPopup(null)} />}>
          <ResearchDesk treeId={id} person={menuPerson} people={people} families={families}
            visit={popup.research} onProfile={profile} onUnion={union}
            evidence={evidence} book={book} update={setBook} onClose={() => setPopup(null)} />
        </Suspense>}
      {evidence && !editing && (popup === 'hints' || (popup === 'personHints' && reading)) &&
        <HintReview treeId={id} people={people} evidence={evidence}
          initialPerson={popup === 'personHints' && reading ? panel.id : undefined}
          current={menuPerson?.id} decisions={decisions} onDecide={setDecisions}
          onRefresh={() => { resetEvidence(); setCitationRevision(value => value + 1); }}
          onClose={() => setPopup(null)} onView={(pid, event) => {
            if (reading && panel.id === pid && panel.eventId === event) {
              revisitEvent.current = true;
              setPopup(null);
            }
            else profile(pid, event);
          }} />}
      {popup === 'revisions' && canEdit && panel?.kind === 'person' &&
        <Suspense fallback={<ToolStatus title={['Revision history', 'Historique']} onClose={() => setPopup(null)} />}>
          <RevisionHistory key={panel.id} treeId={id} personId={panel.id} name={title}
            onClose={() => setPopup(null)} onRecordChange={() => {
              const active = activeRecord.current;
              if (!active || active.treeId !== id || active.user !== user) return;
              resetEvidence();
              setChanges(previous => {
                const remaining = new Map(previous);
                remaining.delete(panel.id);
                return remaining;
              });
              if (active.panel?.kind === 'person' && active.panel.id === panel.id)
                setCitationRevision(value => value + 1);
              void refetch().catch(fail);
            }} />
        </Suspense>}
      {finding && <Finder directory={directory} evidence={evidence} recent={recent}
        onChoose={visit} onFullSearch={() => setPopup('search')} onClose={() => setPopup(null)} />}
      {popup === 'search' && tree &&
        <Suspense fallback={<ToolStatus title={['Search all records', 'Rechercher dans tous les dossiers']} onClose={() => setPopup(null)} />}>
          <TreeSearchModal
            treeId={id}
            canEdit={canEdit}
            onClose={() => setPopup(null)}
            onPerson={(pid, evId) => profile(pid, evId)}
            onUnion={(uid, evId) => { if (evId) union(uid, evId); else setPanel({ kind: 'union', id: uid }); }}
            onSources={() => setPanel({ kind: 'sources' })}
            onResearch={() => setPopup({ research: {} })}
          />
        </Suspense>}
      {popup === 'guide' && tree && <TreeGuide access={access} view={view} onFind={current ? find : undefined} reference={isReference(tree.name)}
        onClose={() => setPopup(null)} />}
      <dialog ref={tools} className="family-search tree-menu" id="tree-menu" aria-labelledby="manage-tree"
        onCancel={() => setPopup(null)}
        onClick={e => { if (e.target === tools.current) setPopup(null); }}>
        <div>
          <div className="family-row">
            <h2 id="manage-tree">{tree?.name}</h2>
            <button onClick={() => setPopup(null)} aria-label={t('close')} title={t('close')}><Icon name="close" /></button>
          </div>
          <div className="family-results" onClick={e => { if ((e.target as Element).closest('a')) setPopup(null); }}>
            <button type="button" aria-haspopup="dialog" onClick={() => setPopup('guide')}>
              {fr ? 'Guide de l’arbre' : 'Tree guide'}<Icon name="guide" />
            </button>
            <button type="button" aria-haspopup="dialog" onClick={() => setPopup('search')}>
              {fr ? 'Rechercher dans tous les dossiers' : 'Search all records'}<Icon name="search" />
            </button>
            {canEdit && menuPerson && <button type="button" aria-haspopup="dialog" disabled={editing}
              onClick={() => setPopup({ library: {} })}>
              {fr ? 'Signets et dates' : 'Bookmarks & dates'}<Icon name="bookmark" />
            </button>}
            {canEdit && menuPerson && <button type="button" aria-haspopup="dialog" disabled={editing}
              onClick={() => setPopup({ timeline: {} })}>
              {fr ? 'Chronologie' : 'Timeline'}<Icon name="timeline" />
            </button>}
            {canEdit && menuPerson && <button aria-haspopup="dialog" disabled={editing} onClick={() => setPopup({ research: {} })}>
              {fr ? 'Recherche' : 'Research'}<Icon name="guide" />
            </button>}
            {canEdit && menuPerson && <button type="button" aria-haspopup="dialog" disabled={editing}
              onClick={() => setPopup({ review: {} })}>
              {fr ? 'Vérifier l’arbre' : 'Review tree'}<Icon name="check" />
            </button>}
            {canEdit && <button className={expanded ? undefined : 'compact-hints'} disabled={!current || editing} onClick={() => setPopup('hints')}>
              {fr ? 'Indices' : 'Hints'}<Icon name="hint" />
            </button>}
            {menuPerson && <button onClick={() => connect(menuPerson.id)}>{connectLabel} · {displayName(menuPerson)}<Icon name="connect" /></button>}
            <hr />
            {canEdit && <button onClick={() => setPanel({ kind: 'add' })}>{t('addPerson')}<Icon name="plus" /></button>}
            <button onClick={() => setPanel({ kind: 'sources' })}>{t('sourcesTitle')}<Icon name="sources" /></button>
            {isAdmin && <button onClick={() => setPanel({ kind: 'members' })}>{t('membersTitle')}<Icon name="family" /></button>}
            <hr />
            {isAdmin && <a href={`/api/trees/${id}/gedcom`} download>{t('gedcomExport')}<Icon name="download" /></a>}
            {isAdmin && <button type="button" disabled={importing || treeHasRecords}
              aria-describedby={treeHasRecords ? 'gedcom-empty-tree-help' : undefined} onClick={() => {
              setPopup(null);
              importInputRef.current?.click();
            }}>{importing ? t('submitting') : t('gedcomImport')}<Icon name="upload" /></button>}
            {isAdmin && treeHasRecords && <p id="gedcom-empty-tree-help" className="px-3 pb-2 text-xs" style={{ color: 'var(--muted)' }}>
              {importNeedsEmptyTree}
            </p>}
            <a href="/heritage-source.tar.gz" download>{fr ? 'Code source' : 'Source code'}<Icon name="code" /></a>
          </div>
        </div>
      </dialog>
      {isAdmin && <input ref={importInputRef} type="file" accept=".ged,.gedcom,text/plain" className="hidden"
        disabled={importing || treeHasRecords} onChange={event => {
          const file = event.currentTarget.files?.[0];
          event.currentTarget.value = '';
          if (!file || !tree || treeHasRecords || importing) return;
          modal.confirm({
            title: fr ? 'Confirmer l’importation GEDCOM' : 'Confirm GEDCOM import',
            content: fr ? `Importer « ${file.name} » dans l’arbre vide « ${tree.name} » ?` :
              `Import “${file.name}” into the empty tree “${tree.name}”?`,
            okText: fr ? 'Importer' : 'Import',
            cancelText: t('cancel'),
            autoFocusButton: 'cancel',
            keyboard: true,
            centered: true,
            onOk: () => importGedcom(file),
          });
        }} />}

      <div className="family-stage" ref={stage} inert={!!reader}>
        {error ? (
          <div role="alert" className="grid h-full place-items-center">
            <div className="p-4 text-center">
              <p>{fr ? 'Impossible de charger cet arbre.' : 'Could not load this tree.'}</p>
              <button className="family-primary mt-3" onClick={() => void refetch().catch(fail)}>
                {fr ? 'Réessayer' : 'Retry'}
              </button>
            </div>
          </div>
        ) : loading && !tree ? (
          <div role="status" className="family-loading">
            <span aria-hidden="true" />
            {fr ? 'Chargement des personnes et des liens familiaux…' : 'Loading people and relationships…'}
          </div>
        ) : tree && current ? (
          view === 'family' ? (
            <Family key={current.id} people={people} kinship={kinship} families={families}
              focusId={current.id} selectedId={preview?.id ?? null} onSelect={choose} scroll={familyScroll} />
          ) : view === 'fan' || view === 'pedigree' ? (
            <Ancestors key={jump + current.id} people={people} families={families} evidence={evidence}
              dialog={popup === 'list' || popup === 'options' ? popup : null} setDialog={setPopup}
              focusId={current.id} onFocus={visit} onSelect={choose} selectedId={preview?.id ?? null}
              maxGen={fanGen} onGeneration={setFanGen} fanCameraRef={view === 'fan' ? fanCameraRef : pedigreeRef} />
          ) : view === 'places' && evidence ? (
            <Suspense fallback={<div className="family-loading" role="status">{fr ? 'Chargement des lieux…' : 'Loading places…'}</div>}>
              <Places key={jump} people={people} families={families} unions={treeUnions} evidence={evidence}
                dialog={popup === 'about' || popup === 'filters' ? popup : null} setDialog={setPopup}
                focusId={current.id} selectedId={preview?.id ?? null} onSelect={select} onProfile={profile} onUnion={union}
                cameraRef={placesRef} setPlaceDrill={setPlaceDrill} forPerson={forPerson} />
            </Suspense>
          ) : (
            <TreeCanvas
              persons={others}
              roster={roster}
              unions={treeUnions}
              kinship={kinship}
              selfId={selfId}
              focusId={current.id}
              focusRequest={jump}
              cameraRef={cameraRef}
              treeId={id}
              selectedId={preview?.id ?? null}
              selectedUnionId={panel?.kind === 'union' || panel?.kind === 'editUnion' ? panel.id : null}
              readOnly={!isAdmin}
              isAdmin={isAdmin}
              onRemovePersons={removePersons}
              onSelect={choose}
              onSelectUnion={union}
            />
          )
        ) : (
          tree && (
            <div className="family-loading">
              <p>
                <FontAwesomeIcon icon={icons.seedling} className="mr-1.5" />
                {fr ? 'Cet arbre ne contient encore personne.' : 'No people in this tree yet.'}
              </p>
              {canEdit && <button type="button" className="family-primary" onClick={() => setPanel({ kind: 'add' })}>
                {t('addPerson')}
              </button>}
            </div>
          )
        )}
      </div>

      {panel && (panel.kind !== 'editPerson' || underlay) && (
        <aside className={reader ? 'family-drawer profile-page' : 'family-drawer'} role="dialog"
          inert={!!underlay} aria-hidden={underlay ? true : undefined} ref={underlay ? undefined : drawer} tabIndex={-1}
          aria-label={reader ? title : undefined} aria-labelledby={!reader ? 'drawer-title' : undefined}
          onKeyDown={drawerKey} onFocus={drawerFocus}>
          <div className="family-row">
            {previousLibrary && canEdit ? <button type="button" className="profile-return" onClick={previousLibrary}
              aria-label={fr ? 'Retour aux signets et dates' : 'Back to bookmarks and dates'}>
              <Icon name="left" />{fr ? 'Signets et dates' : 'Bookmarks & dates'}
            </button> : previousTasks && canEdit ? <button type="button" className="profile-return" onClick={previousTasks}
              aria-label={fr ? 'Retour aux tâches' : 'Back to tasks'}>
              <Icon name="left" />{fr ? 'Tâches' : 'Tasks'}
            </button> : previousReview && canEdit ? <button type="button" className="profile-return" onClick={previousReview}
              aria-label={fr ? 'Retour aux vérifications' : 'Back to review'}>
              <Icon name="left" />{fr ? 'Vérifications' : 'Review'}
            </button> : previousTimeline && canEdit ? <button type="button" className="profile-return" onClick={previousTimeline}
              aria-label={fr ? 'Retour à la chronologie' : 'Back to timeline'}>
              <Icon name="left" />{fr ? 'Chronologie' : 'Timeline'}
            </button> : reader && <button className="profile-return" type="button"
              onClick={previousProfile ? previousProfile.back : () => setPanel(null)}>
              <Icon name="left" />
              {previousProfile ? (fr ? 'Profil précédent' : 'Previous profile') : (fr ? 'Retour à l’arbre' : 'Back to tree')}
            </button>}
            {reader ? <span className="profile-trail"><span>{fr ? 'Profil de ' : 'Profile of '}</span>{title}</span>
              : <h2 id="drawer-title">{title}</h2>}
            {canEdit && reader && <button type="button" className="profile-history"
              aria-label={fr ? 'Historique des modifications' : 'Revision history'} aria-haspopup="dialog"
              title={fr ? 'Historique des modifications' : 'Revision history'}
              onClick={event => {
                event.currentTarget.focus({ preventScroll: true });
                setPopup('revisions');
              }}>
              <Icon name="revisions" /><span>{fr ? 'Historique' : 'Revisions'}</span>
            </button>}
            {reader && !expanded && <button type="button" className="profile-screen"
              onClick={toggle} aria-label={screenLabel} title={screenLabel}><Icon name="expand" /></button>}
            <button type="button" onClick={() => setPanel(null)} aria-label={t('close')}>
              <FontAwesomeIcon icon={icons.xmark} />
            </button>
          </div>
          {panel.kind === 'editUnion' && sourceError}
          {reader && <PersonProfile key={reader.id + ':' + citationRevision} id={reader.id} treeId={id} visit={reader}
            gallery={underlay ? { ...gallery, photoId: null } : gallery} people={people} families={families} catalogue={evidence?.data}
            eventId={reader.eventId} relationship={kinship.get(reader.id)}
            openPerson={(pid, source) => profile(pid, undefined, source)} openUnion={union} onConnect={connect} onCenter={visit}
            onHints={canEdit ? () => setPopup('personHints') : undefined}
            onResearch={canEdit ? () => setPopup({ research: {} }) : undefined}
            onPlaces={canEdit ? pid => setView('places', pid) : undefined}
            onEdit={canEdit ? () => setPanel({ kind: 'editPerson', id: reader.id }) : undefined} />}
          {panel.kind === 'union' && <UnionProfile key={panel.id} id={panel.id} treeId={id} catalogue={evidence?.data}
            eventId={panel.eventId} openPerson={pid => profile(pid)} openUnion={union}
            onEdit={canEdit ? () => setPanel({ kind: 'editUnion', id: panel.id }) : undefined} />}
          {panel.kind === 'connect' && <Suspense fallback={<p role="status">{fr ? 'Chargement…' : 'Loading…'}</p>}>
            <Relationship target={panel.id} directory={directory}
              picking={popup === 'pick' || popup === 'pickTarget' ? popup : null} setPicking={setPopup}
              recent={recent} onPair={setConnection}
              from={panel.from && people.has(panel.from) ? panel.from :
                selfId && selfId !== panel.id ? selfId : current?.id !== panel.id ? current?.id : previousPerson?.id}
              onProfile={profile} onUnion={union} />
          </Suspense>}
          {isAdmin && panel.kind === 'members' && <MembersPanel treeId={id} />}
          {panel.kind === 'sources' && <Suspense fallback={<p role="status">{fr ? 'Chargement…' : 'Loading…'}</p>}>
            <SourcesPanel treeId={id} readOnly={!canEdit} isAdmin={isAdmin} openPerson={profile} openUnion={union} />
          </Suspense>}
          {canEdit && panel.kind === 'add' && (
            <AddPersonForm
              treeId={id}
              onError={fail}
              onDone={pid => { if (isActive()) profile(pid); }}
            />
          )}
          {canEdit && panel.kind === 'editUnion' && (
            <UnionPanel
              key={panel.id}
              unionId={panel.id}
              sources={sources}
              isAdmin={isAdmin}
              onError={fail}
              onSelectPerson={profile}
              onDeleted={deleted}
            />
          )}
        </aside>
      )}
      {canEdit && panel?.kind === 'editPerson' && (
        <aside className="family-drawer person-editor" role="dialog" aria-modal={!!underlay}
          ref={drawer} tabIndex={-1} aria-labelledby="drawer-title" onKeyDown={drawerKey} onFocus={drawerFocus}>
          <div className="family-row">
            <h2 id="drawer-title">{title}</h2>
            <button type="button" onClick={closePanel} aria-label={t('close')}
              title={fr ? 'Retour au profil' : 'Back to profile'}>
              <FontAwesomeIcon icon={icons.xmark} />
            </button>
          </div>
          {sourceError}
          <PersonPanel
            key={panel.id}
            gallery={gallery}
            personId={panel.id}
            onUpdated={updated}
            treeId={id}
            selfPersonId={selfId}
            persons={others}
            unions={treeUnions}
            sources={sources}
            isAdmin={isAdmin}
            onError={fail}
            onOpenUnion={(unionId) => setPanel({ kind: 'union', id: unionId })}
            onOpenPerson={profile}
            onDeleted={deleted}
          />
        </aside>
      )}
    </main>
  </>);
}
