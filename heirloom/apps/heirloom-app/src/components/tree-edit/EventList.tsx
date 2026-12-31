/* Modified 2026-12-27 for the private family browser. AGPL-3.0-only. */
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { useMutation } from '@apollo/client/react';
import { lazy, Suspense, useState } from 'react';
import { Icon } from '../Header';
import {
  enumLabel,
  gedcomToSortIso,
  isoToGedcom,
  PERSON_EVENT_TYPES,
  UNION_EVENT_TYPES,
} from '../../lib/genealogy';
import { EVENT_ICON, icons } from '../../lib/icons';
import { useI18n } from '../../lib/i18n';
import { useNotify } from '../../lib/notify';
import {
  CREATE_EVENT,
  DELETE_CITATION,
  DELETE_EVENT,
  UPDATE_EVENT,
} from './operations';
import type { CreateEventInput, UpdateEventInput } from '../../generated/graphql';
import { Chip, fieldClass, ghostButton, Section, smallButton } from './ui';
import type { SourceItem } from './DirectoryPicker';

const CitationPicker = lazy(() => import('./CitationPicker').catch(() => ({
  default: function Unavailable() {
    const { lang } = useI18n();
    return <p role="alert">{lang === 'fr' ? 'Sources indisponibles. Enregistrez vos modifications avant de recharger la page.' :
      'Sources unavailable. Save your edits before reloading the page.'}</p>;
  },
})));

interface Citation {
  id: string;
  page?: string | null;
  quality?: number | null;
  source: { id: string; title: string };
}
export interface EventItem {
  id: string;
  type: string;
  description?: string | null;
  dateValue?: string | null;
  dateSort?: unknown;
  place?: string | null;
  notes?: string | null;
  citations?: Citation[];
}
// Read-only events borrowed from elsewhere (a person's union events shown on
// their own life timeline). Clicking opens the owner for editing.
export interface ExtraEvent {
  id: string;
  type: string;
  dateValue?: string | null;
  dateSort?: unknown;
  context?: string;
  onOpen?: () => void;
}

const sortKey = (ev: { dateSort?: unknown }) =>
  typeof ev.dateSort === 'string' ? ev.dateSort : '￿';

const DETAILS = ['PersonDetail', 'UnionDetail'];
// Match the fields derived in events.resolver.ts (birth date, deceased,
// union date and dissolved). Editing away from a marker also changes a card.
const CARD_EVENTS = new Set([
  'BIRTH', 'DEATH', 'BURIAL', 'CREMATION', 'MARRIAGE', 'ENGAGEMENT', 'DIVORCE', 'ANNULMENT',
]);
const refreshFor = (...types: string[]) =>
  types.some(type => CARD_EVENTS.has(type)) ? [...DETAILS, 'TreeCanvas'] : DETAILS;

function calendarDate(raw: string) {
  // A sort key for an approximate date does not describe a known day.
  const match = /^(\d{1,2}) ([A-Z]{3}) (\d{4})$/.exec(raw);
  if (!match) return '';
  const month = 'JAN FEB MAR APR MAY JUN JUL AUG SEP OCT NOV DEC'.split(' ').indexOf(match[2]) + 1;
  if (!month) return '';
  const iso = [match[3], String(month).padStart(2, '0'), match[1].padStart(2, '0')].join('-');
  const day = new Date(iso);
  return Number.isFinite(day.valueOf()) && day.toISOString().startsWith(iso) ? iso : '';
}

function EventForm({
  ownerType,
  initial,
  onSubmit,
  onCancel,
  busy,
}: {
  ownerType: 'person' | 'union';
  initial?: Partial<EventItem>;
  onSubmit(values: Record<string, unknown>): void;
  onCancel(): void;
  busy: boolean;
}) {
  const { t, lang } = useI18n();
  // An imported event can have a type outside the quick-add choices. Keep
  // its actual type selected when correcting its notes or other details.
  const types: string[] = [...(ownerType === 'person' ? PERSON_EVENT_TYPES : UNION_EVENT_TYPES)];
  if (initial?.type && !types.includes(initial.type)) types.push(initial.type);
  const [type, setType] = useState(initial?.type ?? types[0]);
  // Calendar-driven date. Picking a day fills the GEDCOM value automatically;
  // the optional text field then allows an approximate date ("ABT 1850").
  const [dateValue, setDateValue] = useState(initial?.dateValue ?? '');
  const date = calendarDate(dateValue);
  const [notes, setNotes] = useState(initial?.notes ?? '');
  const [place, setPlace] = useState(initial?.place ?? '');
  const [description, setDescription] = useState(initial?.description ?? '');

  return (
    <form
      className="flex flex-col gap-2 rounded-xl bg-amber-50/60 p-3 dark:bg-stone-800/60"
      onSubmit={(event) => {
        event.preventDefault();
        // Leave an imported sort key alone unless the date itself changed.
        const dateChanged = !initial || dateValue !== (initial.dateValue ?? '');
        onSubmit({
          type,
          ...(dateChanged ? {
            dateValue: dateValue || null,
            dateSort: date ? new Date(date).toISOString() : gedcomToSortIso(dateValue),
          } : {}),
          place: place || null,
          description: description || null,
          notes: notes || null,
        });
      }}
    >
      <select
        aria-label={t('eventTypeL')}
        value={type}
        onChange={(e) => setType(e.target.value)}
        className={fieldClass}
      >
        {types.map((value) => (
          <option key={value} value={value}>
            {enumLabel('eventType', value, lang)}
          </option>
        ))}
      </select>
      {(type === 'OTHER' || initial?.description) && (
        <input
          required={type === 'OTHER'}
          aria-label={t('descriptionL')}
          placeholder={t('descriptionL')}
          value={description}
          onChange={(e) => setDescription(e.target.value)}
          className={fieldClass}
        />
      )}
      <input
        type="date"
        aria-label={t('dateL')}
        value={date}
        onChange={(e) => {
          setDateValue(isoToGedcom(e.target.value) ?? '');
        }}
        className={fieldClass}
      />
      <input
        aria-label={t('dateValueL')}
        placeholder={t('dateApproxL')}
        value={dateValue}
        onChange={(e) => setDateValue(e.target.value)}
        className={fieldClass}
      />
      <input
        aria-label={t('placeL')}
        placeholder={t('placeL')}
        value={place}
        onChange={(e) => setPlace(e.target.value)}
        className={fieldClass}
      />
      <textarea
        rows={2}
        aria-label={t('notesL')}
        placeholder={t('notesL')}
        value={notes}
        onChange={e => setNotes(e.target.value)}
        className={fieldClass}
      />
      <div className="flex gap-2">
        <button type="submit" disabled={busy} className={smallButton}>
          {busy ? t('submitting') : t('save')}
        </button>
        <button type="button" onClick={onCancel} className={ghostButton}>
          {t('cancel')}
        </button>
      </div>
    </form>
  );
}

const QUALITY_LABELS: Record<number, [string, string]> = {
  0: ['Unreliable', 'Peu fiable'],
  1: ['Secondary', 'Secondaire'],
  2: ['Primary', 'Primaire'],
  3: ['Direct primary', 'Primaire directe'],
};

function Citations({
  treeId, ownerType, ownerId, eventLabel,
  event,
  sources,
  isAdmin,
  onChange,
  onError,
}: {
  treeId: string;
  ownerType: 'person' | 'union';
  ownerId: string;
  eventLabel: string;
  event: EventItem;
  sources?: SourceItem[];
  isAdmin: boolean;
  onChange(): void;
  onError(error?: unknown): void;
}) {
  const { t, lang } = useI18n();
  const [open, setOpen] = useState(false);
  const [deleteCitation] = useMutation(DELETE_CITATION, {
    refetchQueries: DETAILS,
  });

  return (
    <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
      {(event.citations ?? []).map((citation) => (
        <Chip
          key={citation.id}
          removeLabel={(lang === 'fr' ? 'Retirer la citation de ' : 'Remove citation for ') + citation.source.title}
          onRemove={
            isAdmin
              ? () =>
                  void deleteCitation({ variables: { id: citation.id } })
                    .then(onChange)
                    .catch(onError)
              : undefined
          }
        >
          <FontAwesomeIcon icon={icons.book} className="mr-1" />
          {citation.source.title}
          {citation.page ? ` · ${citation.page}` : ''}
          {citation.quality != null && QUALITY_LABELS[citation.quality] && (
            <span
              className="ml-1 rounded bg-stone-200/80 px-1 text-[10px] font-semibold text-stone-700 dark:bg-stone-700 dark:text-stone-200"
              title={QUALITY_LABELS[citation.quality][lang === 'fr' ? 1 : 0]}
            >
              Q{citation.quality}
            </span>
          )}
        </Chip>
      ))}
      <button type="button" aria-haspopup="dialog" disabled={!sources && !open}
        aria-label={t('addCitation')} className="inline-flex min-h-11 items-center gap-1.5 rounded-md px-2 text-sm font-semibold text-(--teal) hover:bg-(--soft) disabled:opacity-50" onClick={e => {
          e.currentTarget.focus({ preventScroll: true });
          setOpen(true);
        }}>
        <Icon name="plus" />{t('addCitation')}
      </button>
      {open && <Suspense fallback={<span role="status">{t('submitting')}</span>}>
        <CitationPicker treeId={treeId} ownerType={ownerType} ownerId={ownerId} eventLabel={eventLabel}
          event={event} sources={sources} close={() => setOpen(false)} />
      </Suspense>}
    </div>
  );
}

export function EventList({
  treeId,
  ownerType,
  ownerId,
  events,
  extraEvents,
  sources,
  isAdmin,
  onChange,
  onError,
}: {
  ownerType: 'person' | 'union';
  ownerId: string;
  treeId: string;
  events: EventItem[];
  extraEvents?: ExtraEvent[];
  sources?: SourceItem[];
  isAdmin: boolean;
  onChange(): void;
  onError(error?: unknown): void;
}) {
  const { t, lang } = useI18n();
  const { confirm } = useNotify();
  const [adding, setAdding] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [createEvent, createState] = useMutation(CREATE_EVENT);
  const [updateEvent, updateState] = useMutation(UPDATE_EVENT);
  const [deleteEvent] = useMutation(DELETE_EVENT);

  const ownerKey = ownerType === 'person' ? 'personId' : 'unionId';

  // Own (editable) events merged chronologically with borrowed union events.
  const rows: (
    | { kind: 'own'; ev: EventItem }
    | { kind: 'extra'; ev: ExtraEvent }
  )[] = [
    ...events.map((ev) => ({ kind: 'own' as const, ev })),
    ...(extraEvents ?? []).map((ev) => ({ kind: 'extra' as const, ev })),
  ].sort((a, b) => sortKey(a.ev).localeCompare(sortKey(b.ev)));

  return (
    <Section
      title={ownerType === 'person' ? t('eventsLabel') : t('unionEventsLabel')}
      action={
        !adding && (
          <button
            type="button"
            onClick={() => {
              setAdding(true);
              setEditingId(null);
            }}
            className={ghostButton}
          >
            <FontAwesomeIcon icon={icons.plus} className="mr-1" />
            {t('addEvent')}
          </button>
        )
      }
    >
      {adding && (
        <div className="mb-2">
          <EventForm
            ownerType={ownerType}
            busy={createState.loading}
            onCancel={() => setAdding(false)}
            onSubmit={(values) =>
              void createEvent({
                refetchQueries: refreshFor(String(values.type)),
                variables: {
                  input: {
                    [ownerKey]: ownerId,
                    ...values,
                  } as unknown as CreateEventInput,
                },
              })
                .then(() => {
                  setAdding(false);
                  onChange();
                })
                .catch(onError)
            }
          />
        </div>
      )}

      {rows.length === 0 && !adding && (
        <p className="text-sm text-stone-400 dark:text-stone-500">
          {t('noEvents')}
        </p>
      )}

      <div className="flex flex-col gap-2">
        {rows.map((row) => {
          if (row.kind === 'extra') {
            const ev = row.ev;
            return (
              <button
                key={ev.id}
                type="button"
                onClick={ev.onOpen}
                className="rounded-xl bg-amber-50/70 p-2.5 text-left text-sm transition hover:bg-amber-100/70 dark:bg-stone-800/50 dark:hover:bg-stone-800"
              >
                <span className="font-medium text-stone-800 dark:text-stone-100">
                  <FontAwesomeIcon
                    icon={EVENT_ICON[ev.type] ?? icons.ring}
                    className="mr-1.5"
                  />{' '}
                  {enumLabel('eventType', ev.type, lang)}
                </span>
                {(ev.context || ev.dateValue) && (
                  <p className="text-xs text-stone-500 dark:text-stone-400">
                    {[ev.context, ev.dateValue].filter(Boolean).join(' · ')}
                  </p>
                )}
              </button>
            );
          }
          const event = row.ev;
          const name = event.type === 'OTHER' && event.description ? event.description : enumLabel('eventType', event.type, lang);
          const eventLabel = [name, event.dateValue].filter(Boolean).join(' ');
          return editingId === event.id ? (
            <EventForm
              key={event.id}
              ownerType={ownerType}
              initial={event}
              busy={updateState.loading}
              onCancel={() => setEditingId(null)}
              onSubmit={(values) => {
                // owner fields are immutable; strip them
                void updateEvent({
                  refetchQueries: refreshFor(event.type, String(values.type)),
                  variables: {
                    id: event.id,
                    input: values as unknown as UpdateEventInput,
                  },
                })
                  .then(() => {
                    setEditingId(null);
                    onChange();
                  })
                  .catch(onError);
              }}
            />
          ) : (
            <div
              key={event.id}
              className="rounded-xl bg-stone-50 p-2.5 text-sm dark:bg-stone-800/70"
            >
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <span className="font-medium text-stone-800 dark:text-stone-100">
                    <FontAwesomeIcon
                      icon={EVENT_ICON[event.type] ?? icons.star}
                      className="mr-1.5"
                    />{' '}
                    {event.type === 'OTHER' && event.description
                      ? event.description
                      : enumLabel('eventType', event.type, lang)}
                  </span>
                  {(event.dateValue || event.place) && (
                    <p className="text-xs text-stone-500 dark:text-stone-400">
                      {[event.dateValue, event.place]
                        .filter(Boolean)
                        .join(' · ')}
                    </p>
                  )}
                </div>
                <div className="flex shrink-0 gap-0.5">
                  <button
                    type="button"
                    aria-label={(lang === 'fr' ? 'Modifier ' : 'Edit ') + eventLabel}
                    onClick={() => {
                      setEditingId(event.id);
                      setAdding(false);
                    }}
                    className={ghostButton}
                  >
                    <FontAwesomeIcon icon={icons.pen} />
                  </button>
                  {isAdmin && (
                    <button
                      type="button"
                      aria-label={t('deleteAction') + ' ' + eventLabel}
                      onClick={() => {
                        void confirm(t('confirmDeleteEvent'), {
                          danger: true,
                        }).then((ok) => {
                          if (ok) {
                            void deleteEvent({
                              variables: { id: event.id },
                              refetchQueries: refreshFor(event.type),
                            })
                              .then(onChange)
                              .catch(onError);
                          }
                        });
                      }}
                      className={ghostButton}
                    >
                      <FontAwesomeIcon icon={icons.trash} />
                    </button>
                  )}
                </div>
              </div>
              <Citations
                treeId={treeId} ownerType={ownerType} ownerId={ownerId} eventLabel={[name, event.dateValue].filter(Boolean).join(' · ')}
                event={event}
                sources={sources}
                isAdmin={isAdmin}
                onChange={onChange}
                onError={onError}
              />
            </div>
          );
        })}
      </div>
    </Section>
  );
}
