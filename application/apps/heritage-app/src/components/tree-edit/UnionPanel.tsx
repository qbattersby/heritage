/* Modified 2026-12-29. AGPL-3.0-only. */
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { useMutation, useQuery } from '@apollo/client/react';
import { useState } from 'react';
import type { Pedigree, UpdateUnionInput } from '../../generated/graphql';
import { enumLabel, PEDIGREES, UNION_TYPES } from '../../lib/genealogy';
import { icons } from '../../lib/icons';
import { useI18n } from '../../lib/i18n';
import { FamilyReview, REVISE_FAMILY, type Review, type ReviseInput } from './FamilyReview';
import { useEditorWrites } from './editorWrites';
import { EventList } from './EventList';
import {
  SET_PEDIGREE,
  UNION_DETAIL,
  UPDATE_UNION,
} from './operations';
import { fieldClass, ghostButton, personName, ReadStatus, SaveStatus, Section } from './ui';

const REFETCH = ['UnionDetail', 'TreeCanvas', 'PersonDetail'];

// Relationships are built with the person panel's quick-relative buttons; this
// panel only edits the union itself (type, date, and corrections).
export function UnionPanel({
  unionId,
  sources,
  isAdmin,
  onError,
  onSelectPerson,
  onDeleted,
}: {
  unionId: string;
  sources?: { id: string; title: string }[];
  isAdmin: boolean;
  onError(error?: unknown): void;
  onSelectPerson(id: string): void;
  onDeleted(): void;
}) {
  const { t, lang } = useI18n();
  const fr = lang === 'fr';
  const [review, setReview] = useState<Review>();
  const [busy, setBusy] = useState(false);
  const { waiting, removing, save, edit, flush, remove, status, retry, draft, discard } =
    useEditorWrites('union', unionId, onError, onDeleted);
  const { data, loading, refetch } = useQuery(UNION_DETAIL, {
    variables: { id: unionId },
    skip: waiting,
    fetchPolicy: 'network-only',
  });
  const [updateUnion] = useMutation(UPDATE_UNION, { refetchQueries: REFETCH });
  const [revise] = useMutation(REVISE_FAMILY);
  const [pedigree] = useMutation(SET_PEDIGREE, { refetchQueries: REFETCH, awaitRefetchQueries: true });

  const [form, setForm] = useState<Record<string, string>>({});
  const union = data?.union;

  if (waiting || !union) return <ReadStatus loading={waiting || loading} retry={refetch} />;
  const current = { notes: union.notes ?? '', type: union.type, ...draft, ...form };
  const saveUnion = (input: UpdateUnionInput) => updateUnion({
    variables: { id: unionId, input },
    refetchQueries: input.type ? REFETCH : ['UnionDetail'],
  });
  const reviewLinks = (action: 'REMOVE_PARTNER' | 'REMOVE_CHILD' | 'DELETE_FAMILY', id?: string) => {
    const deleting = action === 'DELETE_FAMILY';
    const partner = union.partners.find(p => p.id === id);
    const child = union.children.find(c => c.personId === id);
    const input: ReviseInput = {
      treeId: union.treeId, unionId, action, partnerId: partner?.id, childId: child?.personId,
      expectedChildren: union.children.map(c => c.personId),
      expectedPartners: union.partners.map(p => p.id),
      confirmedShared: !child,
    };
    const details = [
      'Parents · ' + (union.partners.map(personName).join(', ') || '—'),
      ...(union.children.length ? [
        (fr ? 'Enfants · ' : 'Children · ') + union.children.map(c => personName(c.person)).join(', '),
      ] : []),
    ];
    if (deleting) details.push(fr ?
      'Les liens familiaux et les événements de cette union seront supprimés. Les fiches personnelles seront conservées.' :
      'This removes all links and events in this family. Individual profiles will stay in the tree.');
    if (partner && union.children.length) details.push(fr ?
      'Ce parent sera retiré pour tous les enfants. Pour corriger un seul lien, modifiez la fiche de l’enfant.' :
      'This removes the parent for every child. To correct one child’s link, edit that child’s profile.');
    if (child) details.push(fr ? 'Les autres enfants resteront liés à cette famille.' :
      'The other children will stay in this family.');
    const write = async () => {
      const result = await revise({ variables: { input }, refetchQueries: deleting ? ['TreeCanvas', 'PersonDetail'] : REFETCH,
        awaitRefetchQueries: !deleting });
      if (!result.data?.reviseFamily) throw Error('Missing family update');
    };
    setReview({
      heading: deleting ? t('confirmDeleteUnion') :
        (fr ? 'Retirer ' : 'Remove ') + personName(partner ?? child?.person) + (fr ? ' de cette famille ?' : ' from this family?'),
      details,
      action: deleting ? t('deleteUnionAction') : t('removeAction'),
      onAccept: () => {
        setReview(undefined);
        if (deleting) remove(write);
        else {
          setBusy(true);
          void save(write).finally(() => setBusy(false));
        }
      },
    });
  };

  return (
    <fieldset className="min-w-0 record-editor" disabled={removing || busy}>
      <SaveStatus status={status} retry={() => retry(saveUnion)}
        discard={() => { discard(); setForm({}); }} />
      <div className="flex flex-col gap-2">
        <select
          aria-label={t('unionTypeL')}
          value={current.type}
          onChange={e => {
            const type = e.target.value;
            setForm(previous => ({ ...previous, type }));
            edit('type', current.type, type, saveUnion);
            flush();
          }}
          className={fieldClass}
        >
          {UNION_TYPES.map((value) => (
            <option key={value} value={value}>
              {enumLabel('unionType', value, lang)}
            </option>
          ))}
        </select>
        <textarea
          aria-label={t('notesL')}
          placeholder={t('notesL')}
          rows={2}
          value={current.notes}
          onChange={e => {
            const value = e.target.value;
            edit('notes', current.notes, value, saveUnion, 1500);
            setForm(previous => ({ ...previous, notes: value }));
          }}
          onBlur={flush}
          className={fieldClass}
        />
      </div>

      <Section title={t('partnersLabel')}>
        <div className="flex flex-col gap-1.5">
          {union.partners.map((partner) => (
            <div
              key={partner.id}
              className="flex items-center gap-2 rounded-lg bg-amber-50 px-2.5 py-1.5 text-sm dark:bg-stone-800"
            >
              <button
                type="button"
                onClick={() => onSelectPerson(partner.id)}
                className="min-w-0 flex-1 truncate text-left text-stone-700 hover:underline dark:text-stone-200"
              >
                {personName(partner)}
              </button>
              {isAdmin && (
                <button
                  type="button"
                  aria-label={[t('removeAction'), personName(partner)].join(' ')}
                  onClick={() => reviewLinks('REMOVE_PARTNER', partner.id)}
                  className={ghostButton}
                >
                  {t('removeFromUnion')}
                </button>
              )}
            </div>
          ))}
        </div>
      </Section>

      {union.children.length > 0 && (
        <Section title={t('childrenLabel')}>
          <div className="flex flex-col gap-1.5">
            {union.children.map((child) => (
              <div
                key={child.personId}
                className="flex flex-wrap items-center gap-2 rounded-lg bg-stone-50 px-2.5 py-1.5 text-sm dark:bg-stone-800/70"
              >
                <button
                  type="button"
                  onClick={() => onSelectPerson(child.personId)}
                  className="min-w-0 flex-1 truncate text-left text-stone-700 hover:underline dark:text-stone-200"
                >
                  <FontAwesomeIcon icon={icons.child} className="mr-1.5" />
                  {personName(child.person)}
                </button>
                {isAdmin && (
                  <button
                    type="button"
                    aria-label={[t('removeAction'), personName(child.person)].join(' ')}
                    onClick={() => reviewLinks('REMOVE_CHILD', child.personId)}
                    className={ghostButton}
                  >
                    <FontAwesomeIcon icon={icons.xmark} />
                  </button>
                )}
                {isAdmin && (
                  <select className={fieldClass} value={child.pedigree}
                    aria-label={(fr ? 'Filiation de ' : 'Relationship for ') + personName(child.person)}
                    onChange={e => {
                      const value = e.target.value as Pedigree;
                      setBusy(true);
                      void save(() => pedigree({ variables: { unionId, personId: child.personId, pedigree: value } }))
                        .finally(() => setBusy(false));
                    }}>
                    {PEDIGREES.map(value => <option value={value} key={value}>{enumLabel('pedigree', value, lang)}</option>)}
                  </select>
                )}
              </div>
            ))}
          </div>
        </Section>
      )}

      <EventList
        treeId={union.treeId}
        ownerType="union"
        ownerId={union.id}
        events={union.events as never}
        sources={sources}
        isAdmin={isAdmin}
        onChange={() => {}}
        onError={onError}
      />

      {isAdmin && (
        <button
          type="button"
          onClick={() => reviewLinks('DELETE_FAMILY')}
          className="mt-5 w-full rounded-xl border border-red-200 px-4 py-2 text-sm font-medium text-red-700 transition hover:bg-red-50 dark:border-red-900 dark:text-red-400 dark:hover:bg-red-950"
        >
          {t('deleteUnionAction')}
        </button>
      )}
      {review && <FamilyReview review={review} onCancel={() => setReview(undefined)} />}
    </fieldset>
  );
}
