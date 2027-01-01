/* Heritage. AGPL-3.0-only. */
import { useId, useLayoutEffect, useRef, useState } from 'react';
import type { PersonDetailQuery, TreeSourcesQuery } from '../../generated/graphql';
import { enumLabel, gedcomToSortIso } from '../../lib/genealogy';
import { useI18n, type Lang } from '../../lib/i18n';
import { useNotify } from '../../lib/notify';
import type { EventItem } from './EventList';
import { decode } from './RecordNotes';
import { Icon } from '../Header';
import './record-copy.css';

type Person = PersonDetailQuery['person'];
type Citation = NonNullable<EventItem['citations']>[number];
export type Catalogue = ReadonlyMap<string, Omit<TreeSourcesQuery['tree']['sources'][number], 'notes'>>;

export function eventOrder(event: EventItem) {
  return typeof event.dateSort === 'string' && event.dateSort
    ? event.dateSort : gedcomToSortIso(event.dateValue ?? '') ?? '\uffff';
}

export function referenceText(citation: Citation, sources: Catalogue | undefined, lang: Lang) {
  const source: Partial<TreeSourcesQuery['tree']['sources'][number]> = sources?.get(citation.source.id) ?? citation.source;
  const title = source.title?.trim() || citation.source.title.trim() || (lang === 'fr' ? 'Source sans titre' : 'Untitled source');
  const quality = citation.quality == null ? '' : (lang === 'fr' ? 'Fiabilité ' : 'Reliability ') + citation.quality + '/3';
  return [source?.author, title, source?.publication, source?.repository, citation.page, quality]
    .map(part => part?.trim()).filter(Boolean).map(part => decode(part!)).join(' · ');
}

// The report is an explicit selection of profile fields. Keep free-form notes,
// contact fields, media paths and family members out of clipboard contents.
export function reportName(person: Pick<Person, 'namePrefix' | 'firstName' | 'lastName' | 'nameSuffix'>, lang: Lang) {
  return [person.namePrefix, person.firstName, person.lastName, person.nameSuffix].filter(Boolean).join(' ') ||
    (lang === 'fr' ? 'Personne sans nom' : 'Unnamed person');
}

export function locationText(value: string | null) {
  // Some imports put a mailing address in the place field.
  return value && !/[\r\n@#]|^\s*\d|\b(?:street|avenue|boulevard|lane|road|drive|apartment|suite|rue|chemin|apt|p\.?\s*o\.?\s*box)\b/i.test(value)
    ? value.trim() : '';
}

export function personText(person: Person, sources: Catalogue | undefined, lang: Lang) {
  const references: string[] = [];
  const lines = [reportName(person, lang)];
  if (person.birthName) lines.push((lang === 'fr' ? 'Nom de naissance' : 'Birth name') + ' · ' + person.birthName);
  if (person.nickname) lines.push((lang === 'fr' ? 'Surnom' : 'Nickname') + ' · ' + person.nickname);
  lines.push('');
  for (const event of [...person.events].sort((a, b) => eventOrder(a).localeCompare(eventOrder(b)))) {
    const marks = event.citations.map(citation => '[' + references.push(referenceText(citation, sources, lang)) + ']');
    const fact = [enumLabel('eventType', event.type, lang), event.description, event.dateValue, locationText(event.place)]
      .filter(Boolean).join(' · ');
    lines.push([fact, ...marks].join(' '));
  }
  if (references.length) lines.push('', 'Sources', ...references.map((text, index) => '[' + (index + 1) + '] ' + text));
  return lines.join('\n').trim();
}

export function CopyMark() {
  return <svg className="family-icon" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor"
    strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round">
    <rect x="8" y="8" width="12" height="13" rx="2" /><path d="M15 5V4a1 1 0 0 0-1-1H5a2 2 0 0 0-2 2v10a1 1 0 0 0 1 1h1" />
  </svg>;
}

export function useRecordCopy() {
  const { lang, t } = useI18n();
  const { message } = useNotify();
  const [manual, setManual] = useState<string>();
  const dialog = useRef<HTMLDialogElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  function close() {
    dialog.current?.close();
    setManual(undefined);
    trigger.current?.focus({ preventScroll: true });
  }
  const label = useId();
  const fr = lang === 'fr';
  useLayoutEffect(() => {
    const element = dialog.current;
    if (!element) return;
    element.showModal();
    element.querySelector('textarea')?.select();
    return () => element.close();
  }, [manual]);
  async function copy(button: HTMLButtonElement, text: string, notice: string) {
    button.focus({ preventScroll: true });
    try {
      await navigator.clipboard.writeText(text);
      if (button.isConnected) message.success(notice);
    } catch {
      if (button.isConnected) {
        trigger.current = button;
        setManual(text);
      }
    }
  }
  const fallback = manual && <dialog className="record-copy-dialog" aria-labelledby={label} ref={dialog}
    onCancel={e => { e.preventDefault(); close(); }}>
    <header><h3 id={label}>{fr ? 'Copier le texte' : 'Copy text'}</h3>
      <button type="button" aria-label={t('close')} onClick={close}><Icon name="close" /></button>
    </header>
    <p>{fr ? 'Copiez le texte sélectionné avec votre appareil.' : 'Use your device’s Copy command on the selected text.'}</p>
    <textarea aria-labelledby={label} autoComplete="off" readOnly spellCheck={false} value={manual} />
    <button type="button" onClick={() => dialog.current?.querySelector('textarea')?.select()}>
      {fr ? 'Tout sélectionner' : 'Select all'}
    </button>
  </dialog>;
  return { copy, fallback };
}
