/* Modified 2026-12-29. AGPL-3.0-only. */
import { useApolloClient, useMutation } from '@apollo/client/react';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { Pedigree, Sex, UnionType } from '../../generated/graphql';
import { displayName, enumLabel, PEDIGREES, SEXES, UNION_TYPES } from '../../lib/genealogy';
import { icons } from '../../lib/icons';
import { useI18n } from '../../lib/i18n';
import { personSearch, year } from '../tree2d/directory';
import type { TreePerson, TreeUnion } from '../tree2d/layout';
import { DirectoryPicker } from './DirectoryPicker';
import {
  FamilyReview, LINK_RELATIVE, REVISE_FAMILY, snapshot,
  type LinkInput, type RelativeKind, type Review, type ReviseInput,
} from './FamilyReview';
import { fieldClass, revealInDrawer, Section } from './ui';

const roles = {
  PARENT: ['relParent', 'relFather', 'relMother', icons.parent],
  SIBLING: ['relSibling', 'relBrother', 'relSister', icons.sibling],
  PARTNER: ['relSpouse', 'relHusband', 'relWife', icons.spouse],
  CHILD: ['relChild', 'relSon', 'relDaughter', icons.childRelative],
} as const;
const kinds = Object.keys(roles) as RelativeKind[];
const refresh = ['PersonDetail', 'TreeCanvas', 'UnionDetail'];

type Draft = { kind: RelativeKind; existingId?: string };
type FamilyData = {
  treeId: string;
  personId: string;
  persons: TreePerson[];
  unions: TreeUnion[];
};
type Directory = {
  people: Map<string, TreePerson>;
  name(id: string): string;
  parents: TreeUnion[];
  own: TreeUnion[];
};

function Relationship({ label, value, onChange }: {
  label: string;
  value: Pedigree | '';
  onChange(value: Pedigree): void;
}) {
  const { lang } = useI18n();
  return (
    <label>{label}
      <select value={value} onChange={e => onChange(e.target.value as Pedigree)}>
        <option value="">{lang === 'fr' ? 'Choisir…' : 'Choose…'}</option>
        {PEDIGREES.map(type =>
          <option key={type} value={type}>{enumLabel('pedigree', type, lang)}</option>)}
      </select>
    </label>
  );
}

function LinkForm({
  draft, directory, treeId, personId, persons, unions, busy, cancel, submit, review,
}: FamilyData & {
  draft: Draft;
  directory: Directory;
  busy: boolean;
  cancel(): void;
  submit(input: LinkInput): Promise<boolean>;
  review(value: Review): void;
}) {
  const { t, lang } = useI18n();
  const fr = lang === 'fr';
  const { kind } = draft;
  const { parents, own, name, people } = directory;
  const known = kind === 'PARENT' || kind === 'SIBLING' ? parents : own;
  const choices = kind === 'PARTNER' ? known.filter(u => u.partnerIds.length < 2) : known;
  const [groupId, setGroupId] = useState(() => {
    // A new partner is never silently attached to an existing child's family.
    if (!choices.length) return 'new';
    if (choices.length !== 1 || kind === 'PARTNER') return '';
    if (kind === 'PARENT' && choices[0].partnerIds.length >= 2) return '';
    return choices[0].id;
  });
  const [existing, setExisting] = useState(Boolean(draft.existingId));
  const [targetId, setTargetId] = useState(draft.existingId ?? '');
  const [sex, setSex] = useState<Sex>();
  const [firstName, setFirstName] = useState('');
  const [lastName, setLastName] = useState('');
  const [pedigree, setPedigree] = useState<Pedigree | ''>('');
  const [anchorPedigree, setAnchorPedigree] = useState<Pedigree | ''>('');
  const [unionType, setUnionType] = useState<UnionType | ''>('');
  const [retry, setRetry] = useState<LinkInput>();
  const form = useRef<HTMLDivElement>(null);
  const newFamily = groupId === 'new';
  const group = choices.find(u => u.id === groupId);
  const asChild = kind === 'CHILD' || kind === 'SIBLING';
  const needsAnchor = newFamily && (kind === 'PARENT' || kind === 'SIBLING');
  const needsType = newFamily && kind === 'PARTNER';
  const exclude = new Set([personId, ...group?.partnerIds ?? [], ...group?.childIds ?? []]);
  const selected = targetId && !exclude.has(targetId) ? people.get(targetId) : undefined;
  const ready = (newFamily || group) && (existing ? selected : sex && (firstName.trim() || lastName.trim())) &&
    (!asChild || pedigree) && (!needsAnchor || anchorPedigree) && (!needsType || unionType);
  const shared = !asChild && group?.childIds.some(id => id !== personId);
  const names = (ids: string[]) => ids.map(name).join(', ');
  const list = (u: TreeUnion) => [
    names(u.partnerIds) || (fr ? 'Parents non précisés' : 'Parents unspecified'), u.date,
    u.childIds.length ? (fr ? 'Enfants · ' : 'Children · ') + names(u.childIds) : '',
  ].filter(Boolean).join(' · ');
  const solo = fr ? 'Avec ce parent seulement' : 'With this parent only';
  const choice = (u: TreeUnion) => {
    // Lead with the other parent. Repeating the profile name first would
    // hide the difference between choices in a narrow native select.
    if (kind !== 'CHILD') return list(u);
    const others = u.partnerIds.filter(id => id !== personId);
    return [others.length ? names(others) : solo, u.date, names(u.childIds)].filter(Boolean).join(' · ');
  };
  const subject = name(personId);
  const person = existing ? (selected && name(selected.id)) : displayName({ firstName, lastName });
  const otherFamilies = existing && selected && asChild
    ? unions.filter(u => u.childIds.includes(selected.id) && u.id !== groupId) : [];
  useLayoutEffect(() => {
    if (!form.current) return;
    form.current.querySelector<HTMLElement>('select, button')?.focus({ preventScroll: true });
    revealInDrawer(form.current, true);
  }, []);
  const send = async (input: LinkInput) => {
    if (!await submit(input)) setRetry(input);
  };
  const link = () => {
    if (!ready || busy || retry) return;
    // Freeze IDs and group members before confirmation. A failed response
    // can only retry this exact action; cancelling discards the draft.
    const input: LinkInput = {
      ...snapshot(treeId, group ?? { id: crypto.randomUUID(), partnerIds: [], childIds: [] }),
      anchorId: personId, personId: existing ? targetId : crypto.randomUUID(),
      kind, newPerson: !existing, newFamily,
      ...(!existing && { firstName: firstName.trim(), lastName: lastName.trim(), sex }),
      ...(asChild && pedigree && { pedigree }),
      ...(needsAnchor && anchorPedigree && { anchorPedigree }),
      ...(needsType && unionType && { unionType }),
    };
    if (shared && group) {
      review({
        heading: fr ? 'Ajouter ce parent à toute la famille ?' : 'Add this parent to the whole family?',
        details: [
          fr ? `${person} deviendra le parent de tous ces enfants.` : `${person} will become a parent of all these children.`,
          names(group.childIds),
          fr ? 'La filiation de chaque enfant reste inchangée.' : 'Each child keeps their recorded relationship type.',
        ],
        action: fr ? 'Ajouter à toute la famille' : 'Add to whole family',
        onAccept: () => void send({ ...input, confirmedShared: true }),
      });
    } else void send(input);
  };

  return (
    <div className="relative-editor" ref={form} onKeyDown={e => {
      if (e.key === 'Escape' && !e.nativeEvent.isComposing) {
        e.stopPropagation();
        if (!busy) cancel();
      }
    }}>
      <fieldset disabled={busy || !!retry} aria-label={fr ? 'Ajouter un proche' : 'Add a relative'}>
        {!!choices.length && (
          <label>{fr ? 'Famille' : 'Family group'}
            <select value={groupId} onChange={e => setGroupId(e.target.value)}>
              <option value="">{fr ? 'Choisir la famille…' : 'Choose a family…'}</option>
              {choices.map((u, i) => (
                <option key={u.id} value={u.id} disabled={kind === 'PARENT' && u.partnerIds.length >= 2}>
                  {i + 1}. {choice(u)}
                </option>
              ))}
              {(kind !== 'CHILD' || !choices.some(u => u.partnerIds.length === 1)) &&
                <option value="new">{kind === 'CHILD' ? solo :
                  (fr ? 'Fonder une autre famille' : 'Start a separate family')}</option>}
            </select>
          </label>
        )}
        <div className="relationship-actions">
          <button type="button" aria-pressed={!existing} onClick={() => setExisting(false)}>
            {fr ? 'Nouvelle personne' : 'New person'}
          </button>
          <button type="button" aria-pressed={existing} onClick={() => setExisting(true)}>
            {fr ? 'Personne existante' : 'Existing person'}
          </button>
        </div>
        {existing ? (
          <DirectoryPicker items={persons} getSearch={personSearch} label={t('addExistingParent')}
            placeholder={fr ? 'Nom ou année de naissance' : 'Name or birth year'} format={p => name(p.id)}
            selected={selected} exclude={exclude} onSelect={setTargetId}
            className={fieldClass + ' min-w-0 truncate text-left'} />
        ) : (
          <>
            <div className="relationship-actions">
              {SEXES.map(value => {
                const gendered = value === 'MALE' || value === 'FEMALE';
                const icon = value === 'MALE' ? icons.male : value === 'FEMALE' ? icons.female : icons.user;
                return (
                  <button key={value} type="button" aria-pressed={sex === value} onClick={() => setSex(value)}>
                    {value !== 'NON_BINARY' && <FontAwesomeIcon icon={icon} />}
                    {gendered && kind !== 'PARTNER' ? t(roles[kind][value === 'MALE' ? 1 : 2]) :
                      enumLabel('sex', value, lang)}
                  </button>
                );
              })}
            </div>
            <label>{fr ? 'Prénoms du proche' : 'Relative’s first names'}
              <input autoComplete="off" value={firstName} maxLength={500} onChange={e => setFirstName(e.target.value)} />
            </label>
            <label>{fr ? 'Nom de famille du proche' : 'Relative’s family name'}
              <input autoComplete="off" value={lastName} maxLength={200} onChange={e => setLastName(e.target.value)} />
            </label>
          </>
        )}
        {asChild && <Relationship label={fr ? 'Filiation' : 'Relationship'} value={pedigree} onChange={setPedigree} />}
        {needsAnchor && <Relationship label={kind === 'PARENT' ? (fr ? 'Filiation' : 'Relationship') :
          (fr ? 'Filiation de ' : 'Relationship for ') + subject} value={anchorPedigree} onChange={setAnchorPedigree} />}
        {needsType && (
          <label>{t('unionTypeL')}
            <select value={unionType} onChange={e => setUnionType(e.target.value as UnionType)}>
              <option value="">{fr ? 'Choisir…' : 'Choose…'}</option>
              {UNION_TYPES.map(u => <option value={u} key={u}>{enumLabel('unionType', u, lang)}</option>)}
            </select>
          </label>
        )}
        <div className="relationship-overview" role="status">
          <p><strong>{subject}</strong> · {t(roles[kind][0])}{person ? ' · ' + person : ''}</p>
          {group && <p>{list(group)}</p>}
          {!group && !newFamily && <p>{fr ? 'Choisissez la famille concernée.' : 'Choose which family this applies to.'}</p>}
          {newFamily && !!known.length && <p>{fr ? 'Les autres familles resteront inchangées.' :
            'The other families will stay unchanged.'}</p>}
          {shared && <p>{fr ? 'Ce parent sera associé à tous les enfants de cette famille.' :
            'This parent will be linked to every child in this family.'}</p>}
          {otherFamilies.length > 0 && <p>{fr ? 'Cet enfant restera aussi dans ces familles.' :
            'This child will also stay in these families.'} {otherFamilies.map(list).join(' • ')}</p>}
        </div>
      </fieldset>
      {retry && <p role="alert">{fr ?
        'Enregistrement non confirmé. Réessayez le même lien ou annulez et vérifiez la famille avant de recommencer.' :
        'Save unconfirmed. Retry this same link or cancel and check the family before starting again.'}</p>}
      <div className="relationship-actions">
        <button type="button" disabled={busy} onClick={cancel}>{t('cancel')}</button>
        <button type="button" className="family-primary" disabled={busy || (!ready && !retry)}
          onClick={() => retry ? void send(retry) : link()}>
          {busy ? t('submitting') : retry ? (fr ? 'Réessayer le lien' : 'Retry relationship') :
            (fr ? 'Enregistrer le lien' : 'Save relationship')}
        </button>
      </div>
    </div>
  );
}

export function Relatives(props: FamilyData & {
  isAdmin: boolean;
  busy: boolean;
  setBusy(value: boolean): void;
  save(write: () => Promise<unknown>): Promise<void>;
  onOpenPerson(id: string): void;
  onOpenUnion(id: string): void;
}) {
  const { treeId, personId, persons, unions, isAdmin, busy, setBusy, save, onOpenPerson, onOpenUnion } = props;
  const { t, lang } = useI18n();
  const fr = lang === 'fr';
  const client = useApolloClient();
  const [link] = useMutation(LINK_RELATIVE);
  const [revise] = useMutation(REVISE_FAMILY);
  const [draft, setDraft] = useState<Draft>();
  const [review, setReview] = useState<Review>();
  const [picked, setPicked] = useState('');
  const opener = useRef<HTMLButtonElement | null>(null);
  const parentButton = useRef<HTMLButtonElement | null>(null);
  const active = useRef(false);
  const locking = useRef(false);
  useLayoutEffect(() => {
    active.current = true;
    return () => { active.current = false; };
  }, []);
  const directory = useMemo<Directory>(() => {
    const people = new Map(persons.map(p => [p.id, p]));
    const name = (id: string) => {
      const p = people.get(id);
      return [displayName(p) || (fr ? 'Sans nom' : 'Unnamed'), p && year(p)].filter(Boolean).join(' · ');
    };
    return { people, name, parents: unions.filter(u => u.childIds.includes(personId)),
      own: unions.filter(u => u.partnerIds.includes(personId)) };
  }, [persons, unions, personId, fr]);
  const { name, parents, people } = directory;
  const selected = people.get(picked);
  const start = (button: HTMLButtonElement, next: Draft) => {
    opener.current = button;
    setDraft(next);
  };
  const close = () => {
    setDraft(undefined);
    setPicked('');
    requestAnimationFrame(() => {
      if (active.current) (opener.current?.isConnected ? opener.current : parentButton.current)?.focus();
    });
  };
  const submit = async (input: LinkInput | ReviseInput) => {
    if (locking.current || (!('kind' in input) && !isAdmin)) return false;
    locking.current = true;
    setBusy(true);
    let saved = false;
    try {
      await save(async () => {
        try {
          if ('kind' in input) {
            const result = await link({ variables: { input } });
            if (result.data?.linkRelative !== input.personId) throw Error('Missing relationship');
          } else {
            const result = await revise({ variables: { input } });
            if (!result.data?.reviseFamily) throw Error('Missing family update');
          }
        } finally {
          await client.refetchQueries({ include: refresh });
        }
        saved = true;
        if (!active.current) return;
        if ('kind' in input && input.newPerson) onOpenPerson(input.personId);
        else close();
      });
      return saved;
    } finally {
      locking.current = false;
      if (active.current) setBusy(false);
    }
  };
  const remove = (group: TreeUnion, partnerId?: string) => {
    const others = group.partnerIds.filter(id => id !== partnerId).map(name);
    const siblings = group.childIds.filter(id => id !== personId).map(name);
    setReview({
      heading: partnerId ? (fr ? 'Retirer ce parent pour cet enfant ?' : 'Remove this parent for this child?') :
        (fr ? 'Détacher cet enfant ?' : 'Detach this child?'),
      details: [
        (fr ? 'Enfant · ' : 'Child · ') + name(personId),
        (fr ? 'Retirer le lien avec ' : 'Remove the link to ') +
          (partnerId ? name(partnerId) : group.partnerIds.map(name).join(', ') || (fr ? 'cette famille' : 'this family')),
        ...(partnerId && others.length ? [(fr ? 'Conserver le lien avec ' : 'Keep the link to ') + others.join(', ')] : []),
        ...(siblings.length ? [(fr ? 'Autres enfants inchangés · ' : 'Other children unchanged · ') + siblings.join(', ')] : []),
        fr ? 'La famille d’origine et les fiches personnelles sont conservées.' :
          'The original family record and each person’s profile will stay in the tree.',
      ],
      action: partnerId ? (fr ? 'Retirer ce parent' : 'Remove parent') : (fr ? 'Détacher cet enfant' : 'Detach child'),
      onAccept: () => void submit({ ...snapshot(treeId, group), childId: personId, partnerId,
        action: partnerId ? 'REMOVE_PARENT' : 'REMOVE_CHILD' }),
    });
  };

  return (
    <>
      <Section title={t('quickRelatives')}>
        <div className="grid grid-cols-2 gap-2">
          {kinds.map(kind => (
            <button key={kind} type="button" ref={kind === 'PARENT' ? parentButton : undefined}
              disabled={busy} aria-expanded={draft?.kind === kind}
              onClick={e => draft?.kind === kind ? close() : start(e.currentTarget, { kind })}
              className={`flex items-center gap-2 rounded-xl border px-3 py-2 text-sm font-medium transition disabled:opacity-40 ${
                draft?.kind === kind
                  ? 'border-amber-500 bg-amber-50 text-amber-800 dark:bg-stone-800 dark:text-amber-300'
                  : 'border-stone-200 text-stone-600 hover:border-amber-300 hover:bg-amber-50 dark:border-stone-700 dark:text-stone-300 dark:hover:bg-stone-800'
              }`}>
              <FontAwesomeIcon icon={roles[kind][3]} className="text-stone-400" />
              {t(roles[kind][0])}
            </button>
          ))}
        </div>
        {draft && <LinkForm key={draft.kind} {...props} draft={draft} directory={directory}
          cancel={close} submit={submit} review={setReview} />}
      </Section>
      <Section title={t('parentsLabel')}>
        {!parents.length && <p className="text-sm">{t('noParentsYet')}</p>}
        {parents.map(group => (
          <div key={group.id} className="mb-2 rounded-xl border border-stone-200 p-2 dark:border-stone-700">
            {group.partnerIds.map(id => (
              <div key={id} className="flex items-center justify-between gap-2">
                <button type="button" onClick={() => onOpenPerson(id)} className="min-w-0 flex-1 truncate text-left text-sm">
                  {name(id)}
                </button>
                {isAdmin && <button type="button" disabled={busy} onClick={() => remove(group, id)}
                  aria-label={[t('removeAction'), name(id)].join(' ')} className="rounded-lg hover:text-red-600">
                  <FontAwesomeIcon icon={icons.xmark} />
                </button>}
              </div>
            ))}
            <div className="relationship-actions">
              <button type="button" onClick={() => onOpenUnion(group.id)}>{fr ? 'Voir la famille' : 'View family'}</button>
              {isAdmin && <button type="button" disabled={busy} onClick={() => remove(group)}>{t('detachParents')}</button>}
            </div>
          </div>
        ))}
        {!draft && persons.length > 1 && (!parents.length || parents.some(g => g.partnerIds.length < 2)) && (
          <div className="mt-2 flex items-start gap-2">
            <DirectoryPicker items={persons} getSearch={personSearch} label={t('addExistingParent')}
              placeholder={fr ? 'Nom ou année de naissance' : 'Name or birth year'}
              format={p => name(p.id)} selected={selected}
              exclude={new Set([personId, ...parents.flatMap(g => g.partnerIds)])} disabled={busy}
              onSelect={setPicked} className={fieldClass + ' min-w-0 flex-1 truncate text-left'} />
            <button type="button" aria-label={fr ? 'Ajouter ce parent' : 'Add selected parent'}
              disabled={busy || !selected}
              onClick={e => start(e.currentTarget, { kind: 'PARENT', existingId: selected?.id })}
              className="rounded-xl border border-stone-200 px-3 py-1.5 text-sm dark:border-stone-700">
              <FontAwesomeIcon icon={icons.plus} />
            </button>
          </div>
        )}
      </Section>
      {review && <FamilyReview review={{ ...review, onAccept: () => { setReview(undefined); review.onAccept(); } }}
        onCancel={() => setReview(undefined)} />}
    </>
  );
}
