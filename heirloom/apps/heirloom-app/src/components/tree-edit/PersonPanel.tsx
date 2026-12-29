/* Modified 2026-12-29. AGPL-3.0-only. */
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { useMutation, useQuery } from '@apollo/client/react';
import { useRef, useState } from 'react';
import type { UpdatePersonInput } from '../../generated/graphql';
import {
  displayName,
  enumLabel,
  NAME_PREFIXES,
  NAME_SUFFIXES,
  SEXES,
} from '../../lib/genealogy';
import { icons } from '../../lib/icons';
import { useI18n } from '../../lib/i18n';
import { useNotify } from '../../lib/notify';
import { AddressField } from './AddressField';
import type { TreePerson, TreeUnion } from '../tree2d/layout';
import { Relatives } from './Relatives';
import { useEditorWrites } from './editorWrites';
import { EventList } from './EventList';
import { MediaList } from './MediaList';
import type { Gallery } from './RecordMedia';
import {
  DELETE_PERSON,
  PERSON_DETAIL,
  SET_SELF_PERSON,
  UPDATE_PERSON,
} from './operations';
import { fieldClass, ReadStatus, SaveStatus } from './ui';

const REFETCH = ['PersonDetail', 'TreeCanvas', 'UnionDetail'];

// A field label sitting above its input
const labelClass =
  'flex flex-col gap-1 text-xs font-medium text-stone-500 dark:text-stone-400';

export function PersonPanel({
  personId,
  gallery,
  treeId,
  selfPersonId,
  persons,
  unions,
  sources,
  isAdmin,
  onError,
  onOpenUnion,
  onOpenPerson,
  onUpdated,
  onDeleted,
}: {
  personId: string;
  gallery: Gallery;
  treeId: string;
  selfPersonId: string | null;
  persons: TreePerson[];
  unions: TreeUnion[];
  sources: { id: string; title: string }[];
  isAdmin: boolean;
  onError(error?: unknown): void;
  onOpenUnion(id: string): void;
  onOpenPerson(id: string): void;
  onUpdated(person: Pick<TreePerson, 'id' | 'firstName' | 'lastName' | 'sex' | 'photoMediaId'>): void;
  onDeleted(): void;
}) {
  const { t, lang } = useI18n();
  const { confirmType } = useNotify();
  const { waiting, removing, save, edit, flush, remove, status, retry, draft, discard } =
    useEditorWrites('person', personId, onError, onDeleted);
  const { data, loading, refetch } = useQuery(PERSON_DETAIL, {
    variables: { id: personId },
    skip: waiting,
    // A related person may have changed while this drawer was closed.
    fetchPolicy: 'network-only',
  });
  // The graph bypasses the normalized cache. Patch only card fields, never
  // copy private profile notes or contact information into the graph.
  const [updatePerson] = useMutation(UPDATE_PERSON, {
    onCompleted({ updatePerson: { id, firstName, lastName, sex, photoMediaId } }) {
      onUpdated({ id, firstName, lastName, sex, photoMediaId });
    },
  });
  const savePerson = (input: UpdatePersonInput) => updatePerson({ variables: { id: personId, input } });
  const [deletePerson] = useMutation(DELETE_PERSON, { refetchQueries: REFETCH });
  const [setSelfPerson] = useMutation(SET_SELF_PERSON, {
    refetchQueries: ['TreeCanvas'],
  });

  const person = data?.person;
  const [form, setForm] = useState<Record<string, string>>({});
  const [relBusy, setRelBusy] = useState(false);
  const [unavailable, setUnavailable] = useState<string>();
  const [photoBusy, setPhotoBusy] = useState(false);
  const photoInputRef = useRef<HTMLInputElement>(null);

  if (waiting || !person) return <ReadStatus loading={waiting || loading} retry={refetch} />;

  const current = {
    firstName: person.firstName ?? '',
    lastName: person.lastName ?? '',
    birthName: person.birthName ?? '',
    namePrefix: person.namePrefix ?? '',
    nameSuffix: person.nameSuffix ?? '',
    nickname: person.nickname ?? '',
    sex: person.sex,
    notes: person.notes ?? '',
    address: person.address ?? '',
    email: person.email ?? '',
    phone: person.phone ?? '',
    ...draft,
    ...form,
  };

  // Real-time save: a field change persists after a short debounce, and leaving
  // any field (or the panel) flushes the pending change immediately. No button.
  const set = (key: keyof typeof current, value: string) => {
    edit(key, current[key], value, savePerson, 1500);
    setForm(previous => ({ ...previous, [key]: value }));
  };

  // The person's union events (marriage, separation…) shown on their own life
  // timeline, read-only, opening the union to edit.
  const unionEvents = person.unions.flatMap((u) => {
    const partner = u.partners.find((p) => p.id !== person.id);
    const context = partner
      ? `${t('withPartner')} ${displayName(partner)}`
      : undefined;
    return u.events.map((e) => ({
      id: e.id,
      type: e.type,
      dateValue: e.dateValue,
      dateSort: e.dateSort,
      context,
      onOpen: () => onOpenUnion(u.id),
    }));
  });

  // Profile picture: upload the file (REST), then point the person at it. The
  // media isn't linked in the gallery — it's the dedicated avatar.
  const uploadPhoto = async (file: File) => {
    setPhotoBusy(true);
    await save(async () => {
      const body = new FormData();
      body.append('file', file);
      body.append('treeId', treeId);
      body.append('title', file.name);
      const response = await fetch('/api/media/upload', {
        method: 'POST',
        credentials: 'include',
        body,
      });
      if (!response.ok) throw response;
      const created = (await response.json()) as { id: string };
      await savePerson({ photoMediaId: created.id });
    });
    setPhotoBusy(false);
  };

  const removePhoto = () => void save(() => savePerson({ photoMediaId: null }));

  // "C'est moi": link the viewer to this person so cards show kinship to them.
  const isSelf = selfPersonId === person.id;
  const toggleSelf = () =>
    void save(() => setSelfPerson({
      variables: { treeId, personId: isSelf ? null : person.id },
    }));

  return (
    <fieldset className="min-w-0 record-editor" disabled={removing}>
      <SaveStatus status={status} retry={() => retry(savePerson)}
        discard={() => { discard(); setForm({}); }} />
      <div className="mb-4 flex flex-col items-center gap-1.5">
        <button
          type="button"
          disabled={photoBusy}
          onClick={() => photoInputRef.current?.click()}
          aria-label={t('profilePhoto')}
          title={t('profilePhoto')}
          className="group relative size-20 overflow-hidden rounded-full ring-2 ring-amber-500/30 transition hover:ring-amber-500/60 disabled:opacity-60"
        >
          {person.photoMediaId && person.photoMediaId !== unavailable ? (
            <img
              src={`/api/media/${person.photoMediaId}/file`}
              alt=""
              onError={() => setUnavailable(person.photoMediaId ?? undefined)}
              className="size-full object-cover"
            />
          ) : (
            <span className="grid size-full place-items-center bg-amber-100 text-2xl text-amber-700 dark:bg-stone-800 dark:text-amber-300">
              <FontAwesomeIcon icon={icons.user} />
            </span>
          )}
          <span className="absolute inset-x-0 bottom-0 bg-black/45 py-1 text-center text-[11px] text-white opacity-0 transition group-hover:opacity-100">
            <FontAwesomeIcon icon={photoBusy ? icons.seedling : icons.image} />
          </span>
        </button>
        {isAdmin && person.photoMediaId && (
          <button
            type="button"
            onClick={removePhoto}
            className="text-xs text-stone-400 transition hover:text-red-600 dark:hover:text-red-400"
          >
            {t('removePhoto')}
          </button>
        )}
        {isAdmin && <button
          type="button"
          aria-pressed={isSelf}
          onClick={toggleSelf}
          className={`rounded-full px-3 py-1 text-xs font-medium transition ${
            isSelf
              ? 'bg-amber-600 text-white shadow-sm'
              : 'text-amber-700 ring-1 ring-amber-300 hover:bg-amber-50 dark:text-amber-400 dark:ring-amber-500/40 dark:hover:bg-stone-800'
          }`}
        >
          {isSelf ? `✓ ${t('thisIsMe')}` : t('thisIsMe')}
        </button>}
        <input
          ref={photoInputRef}
          type="file"
          accept="image/*"
          className="hidden"
          onChange={(event) => {
            const file = event.target.files?.[0];
            if (file) void uploadPhoto(file);
            event.target.value = '';
          }}
        />
      </div>

      <div className="flex flex-col gap-2.5" onBlur={flush}>
        <label className={labelClass}>
          {t('firstNamesL')}
          <input
            value={current.firstName}
            onChange={(e) => set('firstName', e.target.value)}
            className={fieldClass}
          />
        </label>
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
          <label className={labelClass}>
            {t('familyNameL')}
            <input
              value={current.lastName}
              onChange={(e) => set('lastName', e.target.value)}
              className={fieldClass}
            />
          </label>
          <label className={labelClass}>
            {t('maidenNameL')}
            <input
              value={current.birthName}
              onChange={(e) => set('birthName', e.target.value)}
              className={fieldClass}
            />
          </label>
        </div>
        <label className={labelClass}>
          {t('sexL')}
          <select
            value={current.sex}
            onChange={(e) => set('sex', e.target.value)}
            className={fieldClass}
          >
            {SEXES.map((value) => (
              <option key={value} value={value}>
                {enumLabel('sex', value, lang)}
              </option>
            ))}
          </select>
        </label>
        <details className="rounded-xl border border-stone-200/70 px-3 py-2 dark:border-stone-700/60">
          <summary className="cursor-pointer select-none text-xs font-medium text-stone-500 marker:text-stone-400 dark:text-stone-400">
            {t('moreInfo')}
          </summary>
          <div className="mt-2 flex flex-col gap-2">
            <input
              aria-label={t('nicknameL')}
              placeholder={t('nicknameL')}
              value={current.nickname}
              onChange={(e) => set('nickname', e.target.value)}
              className={fieldClass}
            />
            <div className="flex gap-2">
              <input
                list="name-prefix-options"
                aria-label={t('prefixL')}
                placeholder={t('prefixL')}
                value={current.namePrefix}
                onChange={(e) => set('namePrefix', e.target.value)}
                className={`${fieldClass} flex-1`}
              />
              <input
                list="name-suffix-options"
                aria-label={t('suffixL')}
                placeholder={t('suffixL')}
                value={current.nameSuffix}
                onChange={(e) => set('nameSuffix', e.target.value)}
                className={`${fieldClass} flex-1`}
              />
              <datalist id="name-prefix-options">
                {NAME_PREFIXES.map((value) => (
                  <option key={value} value={value} />
                ))}
              </datalist>
              <datalist id="name-suffix-options">
                {NAME_SUFFIXES.map((value) => (
                  <option key={value} value={value} />
                ))}
              </datalist>
            </div>
            <textarea
              aria-label={t('notesL')}
              placeholder={t('notesL')}
              rows={2}
              value={current.notes}
              onChange={(e) => set('notes', e.target.value)}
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
              value={current.address}
              onChange={(v) => set('address', v)}
              placeholder={t('addressL')}
              className={fieldClass}
            />
            <input
              type="email"
              aria-label={t('emailL')}
              placeholder={t('emailL')}
              value={current.email}
              onChange={(e) => set('email', e.target.value)}
              className={fieldClass}
            />
            <input
              type="tel"
              aria-label={t('phoneL')}
              placeholder={t('phoneL')}
              value={current.phone}
              onChange={(e) => set('phone', e.target.value)}
              className={fieldClass}
            />
          </div>
        </details>
      </div>

      <Relatives treeId={treeId} personId={personId} persons={persons} unions={unions}
        isAdmin={isAdmin} busy={relBusy} setBusy={setRelBusy} save={save}
        onOpenPerson={onOpenPerson} onOpenUnion={onOpenUnion} />

      <EventList
        ownerType="person"
        ownerId={person.id}
        events={person.events as never}
        extraEvents={unionEvents}
        sources={sources}
        isAdmin={isAdmin}
        onChange={() => {}}
        onError={onError}
      />

      <MediaList
        gallery={gallery}
        treeId={treeId}
        personId={person.id}
        media={person.media}
        isAdmin={isAdmin}
        onChange={() => {}}
        onError={onError}
      />

      {isAdmin && (
        <button
          type="button"
          disabled={photoBusy || relBusy}
          onClick={() => {
            void confirmType(t('deleteWord'), {
              danger: true,
              title: t('confirmDelete'),
            }).then((ok) => {
              if (ok) remove(() => deletePerson({ variables: { id: person.id } }));
            });
          }}
          className="mt-5 w-full rounded-xl border border-red-200 px-4 py-2 text-sm font-medium text-red-700 transition hover:bg-red-50 dark:border-red-900 dark:text-red-400 dark:hover:bg-red-950"
        >
          {t('deleteAction')}
        </button>
      )}
    </fieldset>
  );
}
