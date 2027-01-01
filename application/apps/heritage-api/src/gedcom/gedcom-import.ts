// Modified 2026-12-29. AGPL-3.0-only.
import { BadRequestException } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import type { Prisma } from '../generated/prisma/client';
import { EventType, Pedigree, Religion, Sex, UnionType } from '../generated/prisma/enums';
import { PERSON_EVENT_TAG, UNION_EVENT_TAG, XREF } from './gedcom-format';

const TAG_PERSON_EVENT = Object.fromEntries(
  Object.entries(PERSON_EVENT_TAG).map(([type, tag]) => [tag, type]),
) as Record<string, EventType>;

const TAG_UNION_EVENT = Object.fromEntries(
  Object.entries(UNION_EVENT_TAG).map(([type, tag]) => [tag, type]),
) as Record<string, EventType>;

// GEDCOM 5.5.1 individual and family events without a dedicated database
// enum use the editor's OTHER type. Their evidence remains attached.
const PERSON_OTHER: Record<string, string> = {
  CHR: 'Christening', ADOP: 'Adoption', BARM: 'Bar mitzvah', BASM: 'Bat mitzvah',
  BLES: 'Blessing', CHRA: 'Adult christening', CONF: 'Confirmation',
  FCOM: 'First communion', ORDN: 'Ordination', CENS: 'Census', PROB: 'Probate',
  WILL: 'Will', GRAD: 'Graduation', RETI: 'Retirement',
};
const FAMILY_OTHER: Record<string, string> = {
  CENS: 'Census', DIVF: 'Divorce filing', MARC: 'Marriage contract',
  MARL: 'Marriage license', MARS: 'Marriage settlement', RESI: 'Residence',
};

const GEDCOM_TO_SEX: Record<string, Sex> = {
  M: Sex.MALE,
  F: Sex.FEMALE,
  X: Sex.NON_BINARY,
  U: Sex.UNKNOWN,
};

const MONTHS = [
  'JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN',
  'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC',
];

// Approximate sortable date from a fuzzy GEDCOM date string (year precision
// is enough for ordering; the verbatim string stays in dateValue).
export function toDateSort(value: string | null | undefined): Date | null {
  if (!value) return null;
  const year = value.match(/\d{4}/)?.[0];
  if (!year) return null;
  const month = MONTHS.findIndex((m) => value.toUpperCase().includes(m));
  const date = new Date(0);
  date.setUTCFullYear(Number(year), month >= 0 ? month : 0, 1);
  return date;
}

interface RecordLine {
  line: number;
  xref?: string;
  tag: string;
  value: string;
  children: RecordLine[];
}

type Reason = 'FORMAT' | 'REFERENCE' | 'FAMILY' | 'CITATION' | 'SEX_DUPLICATE' | 'SEX_UNSUPPORTED' | 'NO_PEOPLE';

function invalid(reason: Reason, message: string, line?: number): never {
  // Report a location without echoing names, addresses or source contents.
  throw new BadRequestException({ statusCode: 400, code: 'GEDCOM_INVALID', reason, message, line });
}

function records(text: string) {
  const roots: RecordLine[] = [];
  const stack: RecordLine[] = [];
  const refs = new Map<string, RecordLine>();
  let line = 0;
  for (const raw of text.split(/\r\n|\r|\n/)) {
    line++;
    const input = raw.trimStart();
    if (!input) continue;
    const match = input.match(/^(\d{1,2})\s+(?:(@[^@\s]+@)\s+)?([A-Za-z0-9_]+)(?:\s(.*))?$/s);
    if (!match || input.includes('\0') || input.includes('\uFFFD')) {
      invalid('FORMAT', 'Expected a UTF-8 GEDCOM line.', line);
    }
    const [, number, xref, token, value = ''] = match;
    const level = Number(number);
    const tag = token.toUpperCase();
    if (level > stack.length) invalid('FORMAT', 'Missing parent record.', line);
    if (xref && (level !== 0 || !XREF.test(xref) || refs.has(xref))) {
      invalid('REFERENCE', 'Invalid or duplicate record identifier.', line);
    }
    if (level === 0 && ['INDI', 'FAM', 'SOUR'].includes(tag) && !xref) {
      invalid('REFERENCE', 'Missing record identifier.', line);
    }
    stack.length = level;
    if (tag === 'CONT' || tag === 'CONC') {
      if (level === 0) invalid('FORMAT', 'Missing text to continue.', line);
      stack[level - 1].value += (tag === 'CONT' ? '\n' : '') + value;
      continue;
    }
    const record = { line, xref, tag, value, children: [] };
    if (level === 0) roots.push(record);
    else stack[level - 1].children.push(record);
    if (xref) refs.set(xref, record);
    stack.push(record);
  }
  if (roots.some((r, i) => (r.tag === 'HEAD' && i !== 0) ||
      (r.tag === 'TRLR' && i !== roots.length - 1)) ||
      (roots[0]?.tag === 'HEAD' && roots.at(-1)?.tag !== 'TRLR')) {
    invalid('FORMAT', 'Check the file header and trailer. The file may be incomplete.');
  }
  return { roots, refs };
}

const child = (r: RecordLine, tag: string) => r.children.find(c => c.tag === tag);
const literal = (raw: string) => raw.replaceAll('@@', '@');
const field = (r: RecordLine, tag: string) => literal(child(r, tag)?.value ?? '') || null;
const pointer = (raw: string) => raw.trim().startsWith('@') && !raw.trim().startsWith('@@');

// Reject parent loops before inserting links. Repeated ancestors on separate
// paths are valid, so count incoming edges rather than rejecting repeated IDs.
function checkAncestry(people: Map<string, string>, descendants: Map<string, string[]>) {
  const incoming = new Map<string, number>();
  for (const children of descendants.values()) {
    for (const id of children) incoming.set(id, (incoming.get(id) ?? 0) + 1);
  }
  const ready = [...people.values()].filter(id => !incoming.has(id));
  for (const id of ready) {
    for (const next of descendants.get(id) ?? []) {
      const count = incoming.get(next)! - 1;
      incoming.set(next, count);
      if (!count) ready.push(next);
    }
  }
  if (ready.length !== people.size) invalid('FAMILY', 'A family link would create an ancestry cycle.');
}

// Prepare IDs and validate every imported reference before taking a database
// lock. Only records in this file can participate in a relationship or citation.
export function prepareImport(treeId: string, text: string) {
  const { roots, refs } = records(text);
  const persons: Prisma.PersonCreateManyInput[] = [];
  const unions: Prisma.UnionCreateManyInput[] = [];
  const sources: Prisma.SourceCreateManyInput[] = [];
  const partners: Prisma.UnionPartnerCreateManyInput[] = [];
  const children: Prisma.ChildInUnionCreateManyInput[] = [];
  const events: Prisma.EventCreateManyInput[] = [];
  const citations: Prisma.CitationCreateManyInput[] = [];
  const personIds = new Map<string, string>();
  const sourceIds = new Map<string, string>();

  function resolve(r: RecordLine, tag: string) {
    const target = refs.get(r.value.trim());
    if (target?.tag !== tag) invalid('REFERENCE', 'Missing or incorrect ' + tag + ' reference.', r.line);
    return target;
  }

  function notes(r: RecordLine) {
    return r.children.filter(c => c.tag === 'NOTE').map(n =>
      literal(pointer(n.value) ? resolve(n, 'NOTE').value : n.value),
    ).join('\n\n') || null;
  }

  for (const r of roots) {
    if (r.tag === 'INDI') personIds.set(r.xref!, randomUUID());
    if (r.tag !== 'SOUR') continue;
    const id = randomUUID();
    const repo = child(r, 'REPO');
    sourceIds.set(r.xref!, id);
    sources.push({
      id, treeId, gedcomId: r.xref!,
      title: field(r, 'TITL') || 'Untitled source',
      author: field(r, 'AUTH'),
      publication: field(r, 'PUBL'),
      repository: repo && pointer(repo.value)
        ? field(resolve(repo, 'REPO'), 'NAME') : field(r, 'REPO'),
      notes: notes(r),
    });
  }
  if (!personIds.size) invalid('NO_PEOPLE', 'No INDI records found in the GEDCOM file.');

  function addCitations(event: RecordLine, eventId: string) {
    const pages = new Map<string, number | null>();
    for (const r of event.children) {
      if (r.tag !== 'SOUR') continue;
      let sourceId: string;
      if (pointer(r.value)) {
        sourceId = sourceIds.get(resolve(r, 'SOUR').xref!)!;
      } else {
        // GEDCOM 5.5.1 also permits a source description in place of a pointer.
        if (!r.value.trim()) invalid('CITATION', 'Missing source description or reference.', r.line);
        sourceId = randomUUID();
        sources.push({ id: sourceId, treeId, title: literal(r.value), notes: notes(r) });
      }
      const page = field(r, 'PAGE');
      const qualityText = child(r, 'QUAY')?.value.trim();
      if (r.children.filter(c => c.tag === 'PAGE').length > 1 ||
          r.children.filter(c => c.tag === 'QUAY').length > 1 ||
          (qualityText !== undefined && !/^[0-3]$/.test(qualityText))) {
        invalid('CITATION', 'A citation accepts one page and one quality from 0 to 3.', r.line);
      }
      const quality = qualityText === undefined ? null : Number(qualityText);
      const key = JSON.stringify([sourceId, page]);
      if (pages.has(key)) {
        if (pages.get(key) !== quality) invalid('CITATION', 'Conflicting citation quality.', r.line);
        continue;
      }
      pages.set(key, quality);
      citations.push({ eventId, sourceId, page, quality });
    }
  }

  function addEvents(parent: RecordLine, owner: { personId: string } | { unionId: string }) {
    const tags = 'personId' in owner ? TAG_PERSON_EVENT : TAG_UNION_EVENT;
    const other = 'personId' in owner ? PERSON_OTHER : FAMILY_OTHER;
    for (const r of parent.children) {
      const label = other[r.tag];
      const type = tags[r.tag] ?? (r.tag === 'EVEN' || label ? EventType.OTHER : undefined);
      if (!type) continue;
      if (r.value === 'N' && ['BIRT', 'DEAT', 'MARR'].includes(r.tag)) {
        invalid('FORMAT', 'A negated event cannot be recorded as a fact.', r.line);
      }
      const id = randomUUID();
      const dateValue = field(r, 'DATE');
      const detail = r.value === 'Y' ? null : literal(r.value);
      const description = [label, field(r, 'TYPE'), detail].filter(Boolean).join(' · ');
      events.push({
        id, ...owner, type, dateValue, dateSort: toDateSort(dateValue),
        description: description || (type === EventType.OTHER ? 'Event' : null),
        place: field(r, 'PLAC'), notes: notes(r),
      });
      addCitations(r, id);
    }
  }

  const childLinks = new Map<string, Prisma.ChildInUnionCreateManyInput>();
  const partnerLinks = new Set<string>();
  const descendants = new Map<string, string[]>();
  for (const fam of roots) {
    if (fam.tag !== 'FAM') continue;
    const unionId = randomUUID();
    unions.push({
      treeId, id: unionId, gedcomId: fam.xref!,
      type: child(fam, 'MARR') ? UnionType.MARRIAGE : UnionType.UNKNOWN,
      notes: notes(fam),
    });
    const parents: string[] = [];
    const kids: string[] = [];
    const members = new Set<string>();
    for (const link of fam.children) {
      if (!['HUSB', 'WIFE', 'CHIL'].includes(link.tag)) continue;
      const personId = personIds.get(resolve(link, 'INDI').xref!)!;
      if (members.has(personId)) invalid('FAMILY', 'Duplicate or conflicting family member.', link.line);
      members.add(personId);
      const key = fam.xref + '/' + personId;
      if (link.tag === 'CHIL') {
        const item = { unionId, personId, pedigree: Pedigree.BIRTH };
        children.push(item);
        childLinks.set(key, item);
        kids.push(personId);
      } else {
        if (parents.length === 2) invalid('FAMILY', 'More than two partners in a family.', link.line);
        partners.push({ unionId, personId });
        partnerLinks.add(key);
        parents.push(personId);
      }
    }
    for (const id of parents) {
      const list = descendants.get(id) ?? [];
      for (const kid of kids) list.push(kid);
      descendants.set(id, list);
    }
    addEvents(fam, { unionId });
  }
  checkAncestry(personIds, descendants);

  for (const indi of roots) {
    if (indi.tag !== 'INDI') continue;
    const id = personIds.get(indi.xref!)!;
    const name = child(indi, 'NAME');
    const nameText = literal(name?.value ?? '');
    const surname = /\/([^/]*)\//;
    const birthName = indi.children.find(c =>
      c.tag === 'NAME' && c !== name && field(c, 'TYPE')?.toLowerCase() === 'birth');
    const religion = field(indi, 'RELI')?.trim().toUpperCase() ?? '';
    const [sexField, duplicateSex] = indi.children.filter(c => c.tag === 'SEX');
    if (duplicateSex) invalid('SEX_DUPLICATE', 'A person can have only one SEX field.', duplicateSex.line);
    const sexCode = sexField?.value.trim().toUpperCase() || 'U';
    if (!Object.hasOwn(GEDCOM_TO_SEX, sexCode)) {
      invalid('SEX_UNSUPPORTED', 'A SEX field must use M, F, X or U.', sexField?.line ?? indi.line);
    }
    persons.push({
      treeId, id, gedcomId: indi.xref!,
      firstName: (name && field(name, 'GIVN')) || nameText.replace(surname, '').trim() || null,
      lastName: (name && field(name, 'SURN')) || nameText.match(surname)?.[1]?.trim() || null,
      birthName: literal(birthName?.value ?? '').match(surname)?.[1]?.trim() || null,
      namePrefix: name ? field(name, 'NPFX') : null,
      nameSuffix: name ? field(name, 'NSFX') : null,
      nickname: name ? field(name, 'NICK') : null,
      sex: GEDCOM_TO_SEX[sexCode],
      religion: Object.hasOwn(Religion, religion) ? Religion[religion as Religion] : Religion.NEUTRAL,
      notes: notes(indi),
    });
    const seen = new Set<string>();
    for (const link of indi.children) {
      if (link.tag !== 'FAMC' && link.tag !== 'FAMS') continue;
      const key = resolve(link, 'FAM').xref + '/' + id;
      const item = childLinks.get(key);
      if (seen.has(key) || (link.tag === 'FAMC' ? !item : !partnerLinks.has(key))) {
        invalid('FAMILY', 'Family and person records disagree about a link.', link.line);
      }
      seen.add(key);
      const pedigree = field(link, 'PEDI')?.trim().toUpperCase();
      if (item && pedigree) {
        if (!Object.hasOwn(Pedigree, pedigree)) invalid('FAMILY', 'Unsupported pedigree.', link.line);
        item.pedigree = Pedigree[pedigree as Pedigree];
      }
    }
    addEvents(indi, { personId: id });
  }

  return { persons, unions, sources, partners, children, events, citations };
}
