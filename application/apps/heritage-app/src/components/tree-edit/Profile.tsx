/* Modified 2026-12-28 for the private family browser. AGPL-3.0-only. */
import { useQuery } from '@apollo/client/react';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import type { PersonDetailQuery, UnionDetailQuery } from '../../generated/graphql';
import { displayName, enumLabel } from '../../lib/genealogy';
import { useI18n } from '../../lib/i18n';
import { icons } from '../../lib/icons';
import { RecordTools } from './RecordTools';
import { CopyMark, eventOrder as order, referenceText, useRecordCopy } from './RecordCopy';
import { RecordNotes, RecordText } from './RecordNotes';
import { Media, Portrait, PhotoViewer, usePreviews, type Gallery } from './RecordMedia';
import type { EventItem } from './EventList';
import { useRecordReady } from './editorWrites';
import { PERSON_DETAIL, TREE_SOURCES, UNION_DETAIL } from './operations';
import { personName, ReadStatus, revealInDrawer } from './ui';
import { Icon } from '../Header';
import { openPortrait } from '../tree2d/motion';
import { ProfileFamily, type Roster } from './ProfileFamily';
import type { ResearchData } from '../tree2d/research';
import type { PlaceResolution } from '../tree2d/places/geography';
import { useAtlas } from '../tree2d/places/records';
import { MapLookup } from './MapLookup';
import './profile.css';
import './person-page.css';

type Person = PersonDetailQuery['person'];
type Union = UnionDetailQuery['union'];
type ProfileProps = {
  id: string;
  treeId: string;
  eventId?: string;
  catalogue?: ResearchData;
  onEdit?(): void;
  openPerson(id: string, source?: Element | null): void;
  openUnion(id: string, eventId?: string): void;
  onCenter?(id: string): void;
  onConnect?(id: string): void;
  onPlaces?(id: string): void;
  relationship?: string;
};

// Translate only unambiguous recorded month tokens. Calendar escapes, ranges,
// qualifiers and free text stay as entered. No Date parsing or assumed day.
const months = {
  en: ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'],
  fr: ['janvier', 'février', 'mars', 'avril', 'mai', 'juin', 'juillet', 'août', 'septembre', 'octobre', 'novembre', 'décembre'],
};
function profileDate(value: string | null | undefined, fr: boolean) {
  if (!value) return '';
  const m = /^(?:(\d{1,2}) )?([A-Z]{3}) (\d{4})$/.exec(value);
  if (!m) return value;
  const month = months.en.findIndex(name => name.slice(0, 3).toUpperCase() === m[2]);
  if (month < 0) return value;
  return [m[1], months[fr ? 'fr' : 'en'][month], m[3]].filter(Boolean).join(' ');
}

function Facts({ rows }: { rows: [string, ReactNode][] }) {
  return <dl className="record-facts">
    {rows.map(([label, value]) => value && (
      <div key={label}><dt>{label}</dt><dd>{value}</dd></div>
    ))}
  </dl>;
}

// One set of facts at a time. Native summaries keep keyboard and touch behaviour.
function ProfileDetails({ label, children }: { label: string; children: ReactNode }) {
  const ref = useRef<HTMLDetailsElement>(null);
  useEffect(() => {
    const details = ref.current;
    if (!details) return;
    const outside = (event: Event) => {
      const target = event.target;
      if (!details.open || !(target instanceof Node) || details.contains(target)) return;
      // WebKit briefly focuses the enclosing drawer when a touch lands on a button.
      if (event.type === 'focusin' && target === details.closest('.family-drawer')) return;
      if (!document.querySelector('dialog[open]')) details.open = false;
    };
    const close = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || !details.open || document.querySelector('dialog[open]')) return;
      event.preventDefault();
      details.open = false;
      details.querySelector('summary')?.focus({ preventScroll: true });
    };
    document.addEventListener('pointerdown', outside);
    document.addEventListener('focusin', outside);
    document.addEventListener('keydown', close, true);
    return () => {
      document.removeEventListener('pointerdown', outside);
      document.removeEventListener('focusin', outside);
      document.removeEventListener('keydown', close, true);
    };
  }, []);
  return <details className="record-details" name="profile-facts" ref={ref}>
    <summary className="record-disclosure">{label}</summary>
    {children}
  </details>;
}

function Edit({ onEdit }: Pick<ProfileProps, 'onEdit'>) {
  const { lang } = useI18n();
  return onEdit && <button type="button" className="record-edit" onClick={onEdit}>
    <FontAwesomeIcon icon={icons.pen} />{lang === 'fr' ? 'Modifier' : 'Edit'}
  </button>;
}

function DraftNotice() {
  const { lang } = useI18n();
  return <p className="record-failure" role="alert">
    {lang === 'fr' ? 'Ce dossier comporte des changements non enregistrés. Choisissez Modifier pour les vérifier.' :
      'You have unsaved changes in this tab. Choose Edit to review them.'}
  </p>;
}

type Entry = EventItem & { union?: { id: string; names: string } };
type PlaceNames = ReadonlyMap<string, PlaceResolution> | undefined;

// Reuse an already loaded owner catalogue. Opening a profile on its own
// needs just its visible event labels, never a whole-tree research query.
function useProfilePlaces(record?: Person | Union, catalogue?: ResearchData) {
  const labels = useMemo(() => {
    if (!record) return;
    return Array.from(new Set(record.events.flatMap(e => e.place?.trim() ? [e.place.trim()] : [])));
  }, [record]);
  return useAtlas(record && (catalogue ?? record), labels).atlas?.resolutions;
}

function RecordedPlace({ value, names, original }: { value: string; names: PlaceNames; original?: boolean }) {
  const place = names?.get(value.trim());
  const address = place?.kind === 'address';
  return <MapLookup value={value} address={address} label={address || original ? undefined : place?.label} />;
}

function useCitationSources(treeId: string, record?: Person | Union) {
  const cited = !!record?.events.some(entry => entry.citations.length);
  // The record only includes title, page and reliability. Resolve the remaining
  // fields once per cited profile before offering a disclosure. Plain records
  // and chart navigation need no catalogue request.
  const { data, loading, error, refetch } = useQuery(TREE_SOURCES, {
    variables: { id: treeId }, skip: !cited, fetchPolicy: 'no-cache',
  });
  const sources = useMemo(() => data?.tree?.id === treeId && !error
    ? new Map(data.tree.sources.map(source => [source.id, source])) : undefined, [data, treeId, error]);
  return { sources, cited, loading, refetch };
}

function Timeline({ catalogue, places, entries, eventId, openUnion, citations }: Pick<ProfileProps, 'eventId' | 'openUnion'> & {
  catalogue: ReturnType<typeof useCitationSources>;
  entries: Entry[];
  places: PlaceNames;
  citations?: Map<string, HTMLDivElement>;
}) {
  const { t, lang } = useI18n();
  const fr = lang === 'fr';
  const selected = useRef<HTMLLIElement>(null);
  const keepTarget = useRef(false);
  const heading = useRef<HTMLHeadingElement>(null);
  const reference = useRef<HTMLDivElement>(null);
  const [active, setActive] = useState<string>();
  const evidenceId = useId();
  const { sources, cited, loading, refetch } = catalogue;
  const { copy, fallback } = useRecordCopy();
  useEffect(() => {
    const item = selected.current;
    if (!item || !eventId) return;
    const frame = requestAnimationFrame(() => {
      if (!item.isConnected) return;
      revealInDrawer(item, true);
      item.focus({ preventScroll: true });
    });
    return () => cancelAnimationFrame(frame);
  }, [eventId]);
  // The catalogue can change the height of every citation above a deep
  // link from Places. Keep the event in view unless the reader moved on.
  useLayoutEffect(() => {
    const item = selected.current;
    const drawer = item?.closest('.family-drawer');
    if (!item || !drawer) return;
    if (!loading) {
      if (keepTarget.current && document.activeElement === item) revealInDrawer(item, true);
      keepTarget.current = false;
      return;
    }
    keepTarget.current = true;
    const checkPosition = () => {
      const top = item.getBoundingClientRect().top;
      const header = drawer.querySelector('.family-row')!.getBoundingClientRect();
      keepTarget.current = top >= header.bottom && top < drawer.getBoundingClientRect().bottom;
    };
    drawer.addEventListener('scroll', checkPosition);
    return () => drawer.removeEventListener('scroll', checkPosition);
  }, [eventId, loading]);
  useEffect(() => {
    if (!active || loading) return;
    const item = reference.current;
    if (item) revealInDrawer(item);
  }, [active, loading]);

  return <section className="record-timeline" data-part="events">
    <h3 ref={heading} tabIndex={-1}>{t('eventsLabel')}</h3>
    {!entries.length && <p className="record-muted">{t('noEvents')}</p>}
    {eventId && !entries.some(entry => entry.id === eventId) && (
      <p role="status" className="record-muted">{fr ? 'Cet événement est indisponible.' : 'This event is no longer available.'}</p>
    )}
    {cited && !sources && <div className="record-source-status" role="status">
      {loading ? fr ? 'Vérification des sources…' : 'Checking sources…' : <>
        <span>{fr ? 'Détails des sources indisponibles.' : 'Source details unavailable.'}</span>
        <button type="button" onClick={() => {
          heading.current?.focus({ preventScroll: true });
          void refetch().catch(() => {});
        }}>{fr ? 'Réessayer' : 'Try again'}</button>
      </>}
    </div>}
    <ol>
      {entries.slice().sort((a, b) => order(a).localeCompare(order(b))).map(event => {
        const title = event.type === 'OTHER' && event.description ? event.description : enumLabel('eventType', event.type, lang);
        const targeted = event.id === eventId;
        // Display an exact recorded year beside the event. Keep qualifiers, ranges
        // and unrecognised date text intact, without inferring a year from them.
        const when = profileDate(event.dateValue, fr);
        const plainYear = /^\d{4}$/.test(when);
        const year = plainYear ? when : when !== event.dateValue && when ? when.slice(-4) : undefined;
        const union = event.union;
        return <li key={event.id} className="record-event" tabIndex={targeted ? -1 : undefined}
          aria-current={targeted ? 'true' : undefined} ref={targeted ? selected : undefined}>
          {year && <span aria-hidden="true" className="record-year">{year}</span>}
          <div className="record-event-head">
            <h4>{title}</h4>
            <span title={event.dateValue ?? undefined} data-year-only={plainYear || undefined}>{when || (fr ? 'Date inconnue' : 'Date unknown')}</span>
          </div>
          {event.description && event.description !== title && <p><RecordText text={event.description} /></p>}
          {event.place && <p><RecordedPlace value={event.place} names={places} original /></p>}
          {event.notes?.trim() && <div className="record-event-notes"><RecordNotes text={event.notes} compact /></div>}
          {union ? (
            <button type="button" className="record-union" onClick={() => openUnion(union.id, event.id)}>
              <FontAwesomeIcon icon={icons.ring} />
              {union.names ? t('withPartner') + ' ' + union.names : (fr ? 'Voir l’union' : 'View union')}
            </button>
          ) : event.citations?.length ? event.citations.map(citation => {
            const source = sources?.get(citation.source.id);
            const page = citation.page?.trim();
            const notes = source?.notes?.trim();
            const facts: [string, string | undefined][] = [
              [t('authorL'), source?.author?.trim()],
              [t('publicationL'), source?.publication?.trim()],
              [t('repositoryL'), source?.repository?.trim()],
              [fr ? 'Fiabilité' : 'Reliability', citation.quality == null ? undefined : citation.quality + ' / 3'],
            ];
            const labels = facts.filter(([, value]) => value).map(([label]) => label);
            if (notes) labels.unshift(t('notesL'));
            const expanded = active === citation.id && labels.length > 0;
            const name = citation.source.title?.trim() || t('citationsLabel');
            const hint = labels.slice(0, 2).join(' · ') + (labels.length > 2
              ? ' · ' + (labels.length - 2) + (fr ? '\u00a0de\u00a0plus' : '\u00a0more') : '');
            return <div className="reference-row" key={citation.id}>
              <div className="record-reference" tabIndex={-1} ref={node => {
                if (expanded) reference.current = node;
                if (node) citations?.set(citation.id, node);
                else citations?.delete(citation.id);
              }}>
                {labels.length ? (
                  <button type="button" aria-expanded={expanded} aria-controls={expanded ? evidenceId : undefined}
                    className="record-citation" onClick={event => {
                      delete event.currentTarget.dataset.sourceJump;
                      setActive(expanded ? undefined : citation.id);
                    }}>
                    <FontAwesomeIcon icon={icons.book} />
                    <span>{name}<small>{hint}</small></span>
                    <span className="record-chevron" aria-hidden="true" />
                  </button>
                ) : (
                  <div className="record-source-title">
                    <FontAwesomeIcon icon={icons.book} />
                    <span><span className="record-source-label">Source · </span>{name}</span>
                  </div>
                )}
                {page && <div className="record-page"><RecordText text={page} /></div>}
                {sources && !source && <small className="record-page" role="status">
                  {fr ? 'Source indisponible.' : 'Source unavailable.'}
                </small>}
                {expanded && <div className="record-evidence" id={evidenceId}>
                  {notes && <div className="record-source-notes">
                    <h5>{t('notesL')}</h5><RecordNotes text={notes} compact />
                  </div>}
                  {facts.some(([, value]) => value) && <Facts rows={facts} />}
                </div>}
              </div>
              <button type="button" className="reference-copy"
                aria-label={(fr ? 'Copier la citation' : 'Copy citation') + ' · ' + name}
                title={fr ? 'Copier la citation' : 'Copy citation'}
                onClick={e => void copy(e.currentTarget, referenceText(citation, sources, lang), fr ? 'Citation copiée' : 'Citation copied')}>
                <CopyMark />
              </button>
            </div>;
          }) : <small className="record-muted">{t('noCitations')}</small>}
        </li>;
      })}
    </ol>
    {fallback}
  </section>;
}

function People({ relatives, openPerson }: Pick<ProfileProps, 'openPerson'> & {
  relatives: { id: string; firstName: string | null; lastName: string | null }[];
}) {
  return <div className="record-people">{relatives.map(p => (
    <button type="button" key={p.id} onClick={() => openPerson(p.id)}>{personName(p)}</button>
  ))}</div>;
}

function Children({ children, openPerson }: Pick<ProfileProps, 'openPerson'> & Pick<Union, 'children'>) {
  const { t, lang } = useI18n();
  return children.length > 0 && <div className="record-children">
    <h4>{t('childrenLabel')}</h4>
    {children.map(({ person, personId, pedigree }) => (
      <button type="button" key={personId} onClick={() => openPerson(personId)}>
        <span>{personName(person)}</span><small>{enumLabel('pedigree', pedigree, lang)}</small>
      </button>
    ))}
  </div>;
}

function ProfileAction({ action, icon, label, short }: {
  action(): void;
  icon: 'tree' | 'connect' | 'places';
  label: string; short: string;
}) {
  return <button type="button" aria-label={label} data-action={icon} onClick={action}>
    <Icon name={icon} /><span className="profile-wide">{label}</span><span className="profile-short">{short}</span>
  </button>;
}

// Use the dates as recorded. Multiple values need review on the timeline,
// and a missing birth does not turn the death date into a birth year.
function Vital({ person, type, places }: { person: Person; places: PlaceNames; type: 'BIRTH' | 'DEATH' }) {
  const { lang } = useI18n();
  const items = person.events.filter(e => e.type === type);
  if (!items.length) return null;
  const date = profileDate(items[0].dateValue, lang === 'fr');
  const place = items[0].place?.trim() ? items[0].place : null;
  return <div><dt>{enumLabel('eventType', type, lang)}</dt>
    <dd>{items.length > 1 ? (lang === 'fr' ? 'Plusieurs entrées' : 'Multiple entries') : <>
      {(date || !place) && <span className="vital-date">{date || (lang === 'fr' ? 'Date inconnue' : 'Date unknown')}</span>}
      {place && <span className="vital-place"><RecordedPlace value={place} names={places} /></span>}
    </>}</dd>
  </div>;
}

function indexCitations(events: Person['events']) {
  const index = new Map<string, { title: string; entries: { event: EventItem; citation: string }[] }>();
  for (const event of [...events].sort((a, b) => order(a).localeCompare(order(b)))) {
    for (const row of event.citations) {
      const group = index.get(row.source.id) ?? { title: row.source.title, entries: [] };
      group.entries.push({ event, citation: row.id });
      index.set(row.source.id, group);
    }
  }
  return index;
}

// A single private navigation entry owns this position. Visiting the same person
// independently starts at the top. No profile data enters the URL or storage.
const returnPositions = new WeakMap<object,
  { relative: string; index: number; top: number; offset: number } | { edit: true; top: number; section: string }>();

export function PersonProfile({ id, treeId, eventId, catalogue, onEdit, openPerson, openUnion, people, families, visit,
  onCenter, onConnect, onPlaces, onHints, onResearch, relationship, gallery: navigation }: ProfileProps & Roster & {
    gallery: Gallery; visit: object; onHints?: () => void; onResearch?: () => void;
  }) {
  const { lang, t } = useI18n();
  const gallery = usePreviews(navigation);
  const fr = lang === 'fr';
  const root = useRef<HTMLDivElement>(null);
  const citations = useRef(new Map<string, HTMLDivElement>());
  const { waiting, failed } = useRecordReady('person', id);
  const { data, error, loading, refetch } = useQuery(PERSON_DETAIL, {
    variables: { id }, fetchPolicy: 'no-cache', skip: waiting,
  });
  const p = data?.person;
  const ready = !waiting && !error && p?.id === id && p.treeId === treeId;
  const places = useProfilePlaces(ready && onEdit ? p : undefined, catalogue);
  const citationSources = useCitationSources(treeId, ready ? p : undefined);
  const position = useMemo(() => returnPositions.get(visit), [visit]);
  const [section, setSection] = useState(position ? 'edit' in position ? position.section : 'family' : 'events');
  // Show the compact title only after the main name scrolls under the
  // return bar. Let the browser observe it instead of reading every frame.
  useLayoutEffect(() => {
    const page = root.current;
    const drawer = page?.closest('.profile-page');
    const name = page?.querySelector('.profile-name');
    if (!ready || !drawer || !name) return;
    const bar = drawer.firstElementChild!;
    const observer = new IntersectionObserver(([entry]) => {
      drawer.toggleAttribute('data-past-name', !entry.isIntersecting &&
        entry.boundingClientRect.bottom <= bar.getBoundingClientRect().bottom + 1);
    }, { root: drawer, rootMargin: '-' + bar.clientHeight + 'px 0px 0px' });
    observer.observe(name);
    return () => { observer.disconnect(); drawer.removeAttribute('data-past-name'); };
  }, [ready, id]);
  useLayoutEffect(() => {
    const page = root.current;
    const drawer = page?.closest('.family-drawer');
    if (!ready || !drawer || !page) return;
    if (!position) {
      const entry = openPortrait(visit, page.querySelector('.record-portrait'));
      return () => entry?.cancel();
    }
    const frame = requestAnimationFrame(() => {
      if ('edit' in position) {
        drawer.scrollTop = position.top;
        const edit = page.querySelector<HTMLButtonElement>('.record-edit');
        if (edit) {
          revealInDrawer(edit);
          edit.focus({ preventScroll: true });
        }
        return;
      }
      const rows = Array.from(page.querySelectorAll<HTMLElement>('[data-relative]'));
      const row = rows[position.index]?.dataset.relative === position.relative ? rows[position.index] :
        rows.find(node => node.dataset.relative === position.relative);
      if (!row) { drawer.scrollTop = position.top; return; }
      // Anchor to the actual button even when the screen rotated while away.
      drawer.scrollTop += row.getBoundingClientRect().top - drawer.getBoundingClientRect().top - position.offset;
      revealInDrawer(row);
      row.focus({ preventScroll: true });
    });
    return () => cancelAnimationFrame(frame);
  }, [ready, position, visit]);
  if (!ready)
    return <ReadStatus loading={waiting || loading} retry={refetch} />;

  const entries: Entry[] = [
    ...p.events,
    ...p.unions.flatMap(u => {
      const names = u.partners.filter(partner => partner.id !== p.id).map(personName).join(' · ');
      return u.events.map(event => ({ ...event, union: { id: u.id, names } }));
    }),
  ];
  const sources = indexCitations(p.events);
  const showPlaces = onPlaces && (p.events.some(e => e.place?.trim()) || p.unions.some(u => u.events.length));
  const full = [p.namePrefix, p.firstName, p.lastName, p.nameSuffix].filter(Boolean).join(' ');
  const parts = [
    { key: 'events', label: fr ? 'Événements' : 'Life events', count: entries.length },
    { key: 'sources', label: t('sourcesTitle'), count: sources.size },
    { key: 'family', label: fr ? 'Famille' : 'Family' },
    ...(p.notes?.trim() ? [{ key: 'notes', label: t('notesL') }] : []),
    ...(p.media.length ? [{ key: 'media', label: t('mediaLabel'), count: p.media.length }] : []),
  ];

  function jump(item?: HTMLElement | null) {
    if (!item) return;
    setSection(item.closest<HTMLElement>('[data-part]')?.dataset.part ?? '');
    item.focus({ preventScroll: true });
    revealInDrawer(item.closest<HTMLElement>('.record-event') ?? item, true);
    revealInDrawer(item);
  }

  function edit() {
    const drawer = root.current?.closest('.family-drawer');
    if (drawer) returnPositions.set(visit, { edit: true, top: drawer.scrollTop, section });
    onEdit?.();
  }

  function follow(relative: string, origin: HTMLButtonElement) {
    const drawer = origin.closest('.family-drawer');
    if (drawer && root.current) {
      const index = Array.from(root.current.querySelectorAll('[data-relative]')).indexOf(origin);
      returnPositions.set(visit, { relative, index, top: drawer.scrollTop,
        offset: origin.getBoundingClientRect().top - drawer.getBoundingClientRect().top });
    }
    openPerson(relative, origin.querySelector('.family-avatar'));
  }
  return <>
    <div className="family-reader record-profile" ref={root}>
      <div className="profile-hero">
        <div className="record-intro">
          <Portrait person={p} gallery={gallery} />
          <div className="record-summary">
            {relationship && <strong>{relationship}</strong>}
            <div className="profile-byline">
              <h2 className="profile-name"><span>{displayName(p) || (fr ? 'Personne sans nom' : 'Unnamed person')}</span></h2>
              {p.nickname && <span className="profile-nickname">“{p.nickname}”</span>}
            </div>
            {full && full !== displayName(p) && <span className="profile-full">{full}</span>}
          </div>
          <dl className="profile-vitals"><Vital person={p} places={places} type="BIRTH" /><Vital person={p} places={places} type="DEATH" /></dl>
          <div className="record-actions">
            {onCenter && <ProfileAction icon="tree" action={() => onCenter(id)}
              label={fr ? 'Centrer ici' : 'Center here'} short={fr ? 'Centrer' : 'Center'} />}
            {onConnect && <ProfileAction icon="connect" action={() => onConnect(id)}
              label={fr ? 'Voir le lien' : 'Show connection'} short={fr ? 'Lien' : 'Connection'} />}
            {showPlaces && <ProfileAction icon="places" action={() => onPlaces(id)}
              label={fr ? 'Voir les lieux' : 'View places'} short={fr ? 'Lieux' : 'Places'} />}
            <Edit onEdit={onEdit && edit} />
            <RecordTools person={p} sources={citationSources.sources} />
          </div>
        </div>
      </div>
      {onEdit && failed && <DraftNotice />}
      <nav className="profile-parts" aria-label={fr ? 'Dans ce profil' : 'On this profile'}>
        <div className="profile-index">
          {parts.map(part => <button key={part.key} type="button"
            aria-label={part.label} aria-current={section === part.key ? 'location' : undefined}
            onClick={() => jump(root.current?.querySelector<HTMLElement>('[data-part="' + part.key + '"] h3'))}>
            {part.key === 'events' ? <><span className="profile-wide">{part.label}</span>
              <span className="profile-short">{fr ? 'Vie' : 'Events'}</span></> : part.label}
            {part.count != null && <small>{part.count}</small>}
          </button>)}
        </div>
        <div className="record-more">
          {onResearch && <button type="button" className="profile-hints" aria-haspopup="dialog" onClick={e => {
            e.currentTarget.focus({ preventScroll: true });
            onResearch();
          }}><Icon name="guide" />{fr ? 'Recherche' : 'Research'}</button>}
          {onHints && <button type="button" className="profile-hints" aria-haspopup="dialog"
            aria-label={fr ? 'Indices pour cette personne' : 'Hints for this person'} onClick={e => {
              e.currentTarget.focus({ preventScroll: true });
              onHints();
            }}>
            <Icon name="hint" /><span className="profile-wide">{fr ? 'Ses indices' : 'Person hints'}</span>
            <span className="profile-short">{fr ? 'Indices' : 'Hints'}</span>
          </button>}
          <ProfileDetails label={t('identityLabel')}>
            <Facts rows={[
              [t('prefixL'), p.namePrefix], [t('firstNameL'), p.firstName], [t('lastNameL'), p.lastName],
              [t('suffixL'), p.nameSuffix], [t('maidenNameL'), p.birthName], [t('nicknameL'), p.nickname],
              [t('sexL'), enumLabel('sex', p.sex, lang)],
            ]} />
          </ProfileDetails>
          {(p.address || p.email || p.phone) && <ProfileDetails label={t('contactL')}>
            <Facts rows={[[t('addressL'), p.address && <MapLookup address value={p.address} />],
              [t('emailL'), p.email], [t('phoneL'), p.phone]]} />
          </ProfileDetails>}
        </div>
      </nav>
      <div className="profile-columns">
        <Timeline catalogue={citationSources} places={places} entries={entries} eventId={position ? undefined : eventId} openUnion={openUnion} citations={citations.current} />
        <div className="profile-archive">
          <section className="profile-sources" data-part="sources">
            <h3 tabIndex={-1}>{t('sourcesTitle')}</h3>
            {!sources.size && <p className="record-muted">
              {fr ? 'Aucune source citée pour les événements personnels.' : 'No sources cited for personal events.'}
            </p>}
            {[...sources].map(([sourceId, group]) => <div key={sourceId}>
              <h4><Icon name="guide" />{group.title?.trim() || t('citationsLabel')}</h4>
              {group.entries.map(({ event, citation }) =>
                <button type="button" key={citation} onClick={() => {
                  const item = citations.current.get(citation);
                  const target = item?.querySelector('button') ?? item;
                  if (!target) return;
                  // Pointer navigation also needs a visible destination. Mark
                  // only the focused control, never its surrounding card too.
                  target.dataset.sourceJump = '';
                  target.addEventListener('blur', () => { delete target.dataset.sourceJump; }, { once: true });
                  jump(target);
                }}>
                  {[enumLabel('eventType', event.type, lang), profileDate(event.dateValue, fr)].filter(Boolean).join(' · ')}<Icon name="next" />
                </button>)}
            </div>)}
            {p.unions.some(u => u.events.length) && <p className="record-muted">
              {fr ? 'Les sources des événements du couple figurent dans l’union.' : 'Open a union to check sources for shared events.'}
            </p>}
          </section>
          {p.notes?.trim() && <section data-part="notes"><h3 tabIndex={-1}>{t('notesL')}</h3><RecordNotes text={p.notes} /></section>}
          {!!p.media.length && <Media media={p.media} gallery={gallery} />}
        </div>
        <ProfileFamily person={p} people={people} families={families} openPerson={follow} openUnion={openUnion} />
      </div>
    </div>
    {gallery.photoId && <PhotoViewer gallery={gallery} media={p.media} portraitId={p.photoMediaId} />}
  </>;
}

export function UnionProfile({ id, treeId, eventId, catalogue, onEdit, openPerson, openUnion }: ProfileProps) {
  const { t, lang } = useI18n();
  const { waiting, failed } = useRecordReady('union', id);
  const { data, loading, refetch, error } = useQuery(UNION_DETAIL, {
    variables: { id }, fetchPolicy: 'no-cache', skip: waiting,
  });
  const union = data?.union;
  const ready = !waiting && !error && union?.id === id && union.treeId === treeId;
  const places = useProfilePlaces(ready && onEdit ? union : undefined, catalogue);
  const citationSources = useCitationSources(treeId, ready ? union : undefined);
  if (!ready)
    return <ReadStatus loading={waiting || loading} retry={refetch} />;
  return <div className="family-reader record-profile">
    <div className="record-intro">
      <span aria-hidden="true" className="record-portrait"><FontAwesomeIcon icon={icons.ring} /></span>
      <strong>{enumLabel('unionType', union.type, lang)}</strong>
      <Edit onEdit={onEdit} />
    </div>
    {onEdit && failed && <DraftNotice />}
    <section>
      <h3>{t('partnersLabel')}</h3>
      <People relatives={union.partners} openPerson={openPerson} />
      <Children children={union.children} openPerson={openPerson} />
    </section>
    <Timeline catalogue={citationSources} places={places} entries={union.events} eventId={eventId} openUnion={openUnion} />
    {union.notes?.trim() && <section><h3>{t('notesL')}</h3><RecordNotes text={union.notes} /></section>}
  </div>;
}
