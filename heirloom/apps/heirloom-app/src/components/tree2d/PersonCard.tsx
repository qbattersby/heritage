/* Shared face for the scrolling family and the virtualized tree. AGPL-3.0-only. */
import { useState } from 'react';
import { displayInitials, displayName, enumLabel } from '../../lib/genealogy';
import { useI18n } from '../../lib/i18n';
import type { TreePerson } from './layout';
import './cards.css';

const photoUrl = (id: string) => '/api/media/' + encodeURIComponent(id) + '/file';

// A missing picture should never imply a likeness, gender or age.
export function PortraitFallback({ person }: { person: Pick<TreePerson, 'id' | 'firstName' | 'lastName'> }) {
  const colour = person.id.charCodeAt(person.id.length - 1) % 4;
  return <span className="portrait-monogram" data-ink={colour}>{displayInitials(person)}</span>;
}

export function Portrait({ person, mediaUrl = photoUrl }: {
  person: TreePerson; mediaUrl?: (photo: string) => string;
}) {
  const [failed, setFailed] = useState<string>();
  const photo = person.photoMediaId;
  return <span className="family-avatar" aria-hidden="true">
    {photo && failed !== photo ?
      <img loading="lazy" decoding="async" draggable={false} alt="" src={mediaUrl(photo)} onError={() => setFailed(photo)} /> :
      <PortraitFallback person={person} />}
  </span>;
}

// A roster has a recorded birth and a deceased flag, not a death year.
// Never drop a qualifying word from an approximate or ranged date.
export function shortDate(value: string | null | undefined, fr: boolean) {
  if (!value?.trim()) return '';
  const cleaned = value.trim();
  const exact = cleaned.match(/^(?:\d{1,2}\s+)?(?:JAN|FEB|MAR|APR|MAY|JUN|JUL|AUG|SEP|OCT|NOV|DEC)\s+(\d{4})$/i);
  const date = (exact?.[1] ?? cleaned)
    .replace(/^(ABT|CIR|EST)\s+/i, fr ? 'vers ' : 'c. ')
    .replace(/^BEF\s+/i, fr ? 'avant ' : 'before ')
    .replace(/^AFT\s+/i, fr ? 'après ' : 'after ');
  return date;
}

export function birthLabel(value: string | null | undefined, fr: boolean) {
  const date = shortDate(value, fr);
  return date ? (fr ? 'n. ' : 'b. ') + date : '';
}

// The inspector has room for the full date. Match the recorded components
// explicitly so a missing year, calendar qualifier or range is never guessed.
const monthNames = {
  en: ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'],
  fr: ['janvier', 'février', 'mars', 'avril', 'mai', 'juin', 'juillet', 'août', 'septembre', 'octobre', 'novembre', 'décembre'],
};
const monthNumbers = new Map<string, number>();
for (const names of Object.values(monthNames)) names.forEach((month, i) => {
  monthNumbers.set(month.toLowerCase(), i);
  if (names === monthNames.en) monthNumbers.set(month.slice(0, 3).toLowerCase(), i);
});
monthNumbers.set('sept', 8);

export function sidebarBirthDate(value: string | null | undefined, fr: boolean) {
  const raw = value?.trim() ?? '';
  if (!raw) return '';
  const iso = /^(\d{4})-(\d{2})(?:-(\d{2}))?$/.exec(raw);
  const first = /^(\d{1,2})\s+(\p{L}+)\.?(?:,?\s+(\d{4}))?$/u.exec(raw);
  const last = /^(\p{L}+)\.?\s+(?:(\d{1,2})(?:,?\s+(\d{4}))?|(\d{4}))$/u.exec(raw);
  if (!iso && !first && !last) return raw;
  const month = iso ? Number(iso[2]) - 1 : monthNumbers.get((first?.[2] ?? last![1]).toLowerCase());
  if (month == null || month < 0 || month > 11) return raw;
  const year = iso?.[1] ?? first?.[3] ?? last?.[3] ?? last?.[4];
  const dayText = iso?.[3] ?? first?.[1] ?? last?.[2];
  const day = dayText ? Number(dayText) : undefined;
  if (day != null && (day < 1 || day > [31, 29, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][month])) return raw;
  const name = monthNames[fr ? 'fr' : 'en'][month];
  if (fr) return [day, name, year].filter(Boolean).join(' ');
  return name + (day ? ' ' + day : '') + (year ? (day ? ', ' : ' ') + year : '');
}

export function CardFace({ person, relation, mediaUrl }: {
  person: TreePerson; relation?: string; mediaUrl?: (photo: string) => string;
}) {
  const { lang, t } = useI18n();
  const fr = lang === 'fr';
  const name = displayName(person) || (fr ? 'Personne sans nom' : 'Unnamed person');
  const given = person.firstName?.split(',')[0]?.trim();
  const family = person.lastName?.trim();
  const birth = birthLabel(person.birthDate, fr);
  const status = person.deceased ? t('deceased') : '';
  return <>
    <Portrait person={person} mediaUrl={mediaUrl} />
    <span className="card-caption" data-long={Math.max(given?.length ?? 0, family?.length ?? 0) > 11 || undefined}>
      <strong title={name}>{given && family ? <>{given}{' '}<span>{family}</span></> : name}</strong>
      {(birth || status) && <span className="card-date" title={[person.birthDate, status].filter(Boolean).join(' · ')}>
        {birth}{status && (birth ? <span className="card-past" aria-label={status}> †</span> : status)}
      </span>}
      {relation && <small title={relation} data-long-relation={relation.length > 14 || undefined}>{relation}</small>}
      <span className="sr-only">{enumLabel('sex', person.sex, lang)}</span>
    </span>
  </>;
}
