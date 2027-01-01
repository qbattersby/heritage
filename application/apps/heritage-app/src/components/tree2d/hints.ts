/* Heirloom Family, 2026-12-28. AGPL-3.0-only. */
import type { TreePerson } from './layout';
import type { ResearchData, ResearchEvent } from './research';

export type Hint = {
  key: string;
  personId: string;
  event: ResearchEvent;
  sourceId: string;
  excerpt: string;
  sharedName: boolean;
};
type Source = { id: string; title: string; notes?: string | null };

const normalize = (text: string) => text.toLowerCase().normalize('NFD')
  .replace(/\p{M}/gu, '').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
// Accept exact GEDCOM dates down to year precision. A range, estimate,
// missing place or existing citation is never a reason to suggest a change.
const exactDate = /^(?:(?:(?:0?[1-9]|[12]\d|3[01]) )?(?:JAN|FEB|MAR|APR|MAY|JUN|JUL|AUG|SEP|OCT|NOV|DEC) )?([1-9]\d{3})$/i;
const uncertain = /\b(?:abt|about|before|after|bef|aft|est|cal|cir|circa|approx|vers|avant|apres|env|ca|c|p|page|no) \d{4}\b/;
const recordTypes = [
  ['BIRTH', /\b(?:birth|born|naissance)\b/],
  ['DEATH', /\b(?:death|died|obituary|deces|necrologie)\b/],
  ['MARRIAGE', /\b(?:marriage|wedding|mariage)\b/],
] as const;

// Names are looked up by whole words. A short excerpt must stand on its own
// without borrowing a place, name or year from the next catalogue entry.
export function findHints(people: ReadonlyMap<string, TreePerson>, data: ResearchData,
  sources: readonly Source[]): Hint[] {
  // A catalogue of generic book titles often has no dated entries at all.
  if (!data.people.size || !sources.some(s => /\d{4}/.test(s.title) || /\d{4}/.test(s.notes ?? ''))) return [];
  const names = new Map<string, string | string[]>();
  const lengths = new Set<number>();
  for (const person of people.values()) {
    if (!person.firstName || !person.lastName) continue;
    const first = normalize(person.firstName), last = normalize(person.lastName);
    if (first.length < 2 || last.length < 2) continue;
    const name = first + ' ' + last;
    const ids = names.get(name);
    if (Array.isArray(ids)) ids.push(person.id);
    else names.set(name, ids ? [ids, person.id] : person.id);
    lengths.add(name.split(' ').length);
  }

  const hints = new Map<string, Hint>();
  for (const source of sources) {
    if (!source.id) continue;
    lines: for (const line of [source.title, source.notes ?? ''].join('\n').split(/[\r\n\u2028\u2029]+/)) {
      const excerpt = line.trim();
      if (excerpt.length > 240 || /[?−~±]|-\d{4}\b|\d{4}\s*[-–—/]\s*\d/.test(excerpt)) continue;
      const text = normalize(excerpt);
      const words = text.split(' ');
      const years = words.filter(word => /^[1-9]\d{3}$/.test(word));
      if (years.length !== 1 || uncertain.test(text)) continue;
      let name: string | undefined;
      for (const length of lengths) {
        for (let i = 0; i + length <= words.length; ++i) {
          const candidate = words.slice(i, i + length).join(' ');
          if (!names.has(candidate)) continue;
          if (name && name !== candidate) continue lines;
          name = candidate;
        }
      }
      if (!name) continue;
      const ids = names.get(name)!;
      const rest = (' ' + text + ' ').replaceAll(' ' + name + ' ', ' ');
      let match: Hint | undefined;
      for (const personId of typeof ids === 'string' ? [ids] : ids) {
        const person = data.people.get(personId);
        if (!person || person.id !== personId) continue lines;
        for (const event of person.events) {
          if (exactDate.exec(event.dateValue?.trim() ?? '')?.[1] !== years[0]) continue;
          const locality = normalize(event.place?.split(',', 1)[0] ?? '');
          if (locality.length < 2 || !/\p{L}/u.test(locality) ||
              /^(unknown|inconnu|inconnue|unspecified)$/.test(locality) || !rest.includes(' ' + locality + ' ')) continue;
          // Even a cited event is a competing explanation for the same line.
          if (match || event.citations.length || !event.id) continue lines;
          if (recordTypes.some(([type, label]) => type !== event.type && label.test(rest))) continue lines;
          const key = JSON.stringify([personId, event.id, source.id]);
          match = { key, personId, event, sourceId: source.id, excerpt, sharedName: Array.isArray(ids) };
        }
      }
      if (match && !hints.has(match.key)) hints.set(match.key, match);
    }
  }
  return [...hints.values()];
}
