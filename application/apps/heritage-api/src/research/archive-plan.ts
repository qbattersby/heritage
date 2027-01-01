// Heritage. AGPL-3.0-only.
import { BadRequestException, ConflictException } from '@nestjs/common';
import { createHash } from 'node:crypto';
import type { Prisma } from '../generated/prisma/client';
import type { UserModel } from '../generated/prisma/models';
import { toDateSort } from '../gedcom/gedcom-import';
import { lockPerson, recordCorrection } from '../persons/revisions';

type Tx = Prisma.TransactionClient;
const names = ['firstName', 'lastName', 'birthName', 'nickname'] as const;
const facts = ['dateValue', 'place'] as const;
export function invalid(): never {
  throw new BadRequestException('Invalid archive request');
}
export function conflict(): never {
  throw new ConflictException('Review the target and evidence again');
}
export function object(value: unknown, keys: readonly string[]) {
  if (!value || typeof value !== 'object' || Array.isArray(value) ||
      Object.keys(value).some(key => !keys.includes(key))) invalid();
  return value as Record<string, unknown>;
}
export function key(value: unknown) {
  return typeof value === 'string' && /^[A-Za-z0-9_-][A-Za-z0-9_.:-]{0,127}$/.test(value) ? value : invalid();
}
function text(value: unknown, limit: number) {
  if (typeof value !== 'string' || !value.trim() || value !== value.trim() || value.length > limit ||
      /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u.test(value)) invalid();
  return value;
}
function fields<K extends string>(row: Record<string, unknown>, allowed: readonly K[]) {
  const result: Partial<Record<K, string>> = {};
  for (const field of allowed) if (row[field] !== undefined) result[field] = text(row[field], 200);
  return result;
}
function vital(value: unknown) {
  const row = object(value, ['type', ...facts]);
  const type = row.type;
  if (type !== 'BIRTH' && type !== 'DEATH') invalid();
  const data = fields(row, facts);
  if (!data.dateValue && !data.place) invalid();
  return { type: type as 'BIRTH' | 'DEATH', ...data };
}

export function parseProposal(body: unknown) {
  const row = object(body, ['archive', 'personKey', 'personId', 'create', 'names', 'event', 'source']);
  const source = object(row.source, ['key', 'title', 'page', 'sourceId']);
  const profile = fields(object(row.names, names), names);
  if (row.create !== undefined && row.create !== true) invalid();
  if (row.create && row.personId !== undefined) invalid();
  if (!Object.keys(profile).length && !row.event) invalid();
  return {
    archive: key(row.archive), personKey: key(row.personKey),
    ...(row.personId !== undefined && { personId: key(row.personId) }),
    ...(row.create === true && { create: true }),
    names: profile,
    ...(row.event !== undefined && { event: vital(row.event) }),
    source: {
      key: key(source.key), title: text(source.title, 512), page: text(source.page, 200),
      ...(source.sourceId !== undefined && { sourceId: key(source.sourceId) }),
    },
  };
}

// The owner sees the full review on the host. Only field names and opaque
// receipts cross the connector. Rebuild this plan under the same locks at apply.
export async function planArchive(tx: Tx, treeId: string, input: ReturnType<typeof parseProposal>) {
  const { archive, personKey, source, event } = input;
  const personKeyRow = { treeId, archive, kind: 'person', key: personKey };
  const sourceKeyRow = { treeId, archive, kind: 'source', key: source.key };
  const lookup = (where: typeof personKeyRow) =>
    tx.archiveKey.findUnique({ where: { treeId_archive_kind_key: where } });
  const boundPerson = await lookup(personKeyRow);
  const boundSource = await lookup(sourceKeyRow);
  const personId = boundPerson?.recordId ?? input.personId;
  const sourceId = boundSource?.recordId ?? source.sourceId;
  if ((!personId && !input.create) || (input.personId && personId !== input.personId) ||
      (source.sourceId && sourceId !== source.sourceId)) conflict();
  // A subsequent submission can supply just a nickname or vital event.
  if (!personId && !input.names.firstName && !input.names.lastName) invalid();

  if (personId && !await tx.person.findFirst({ where: { id: personId, treeId }, select: { id: true } })) conflict();
  const person = personId ? await lockPerson(tx, personId) : null;
  if (person && person.treeId !== treeId) conflict();
  if (sourceId) {
    const rows = await tx.$queryRaw<{ title: string }[]>`
      SELECT title FROM "Source" WHERE id = ${sourceId} AND "treeId" = ${treeId} FOR UPDATE`;
    if (rows[0]?.title !== source.title) conflict();
  }
  // Never guess which of two competing vital events a citation belongs to.
  if (person && event) {
    await tx.$queryRaw`SELECT id FROM "Event" WHERE "personId" = ${person.id}
      AND type = ${event.type}::"EventType" FOR UPDATE`;
  }
  const events = person && event ? await tx.event.findMany({
    where: { personId: person.id, type: event.type }, take: 2,
    select: { id: true, dateValue: true, dateSort: true, place: true, updatedAt: true },
  }) : [];
  if (events.length > 1) conflict();
  const prior = events[0];
  const changes: string[] = [];
  if (!boundPerson) changes.push(person ? 'bindPerson' : 'createPerson');
  if (!boundSource) changes.push(sourceId ? 'bindSource' : 'createSource');
  for (const field of names) {
    if (input.names[field] !== undefined && input.names[field] !== person?.[field]) changes.push(field);
  }
  if (!person && event?.type !== 'BIRTH') changes.push('seedBirth');
  if (event) {
    if (!prior) changes.push('createEvent');
    for (const field of facts) {
      if (event[field] !== undefined && event[field] !== prior?.[field]) changes.push(field);
    }
  }
  const target = event ? prior?.id : personId;
  const [citation] = sourceId && target ? await tx.$queryRaw<{ id: string }[]>`
    SELECT id FROM "Citation" WHERE "sourceId" = ${sourceId} AND page = ${source.page}
    AND ("eventId" = ${event ? target : null} OR "personId" = ${event ? null : target}) FOR UPDATE` : [];
  if (!citation) changes.push('cite');

  const review = {
    treeId, personId: personId ?? null, sourceId: sourceId ?? null,
    personAction: person ? 'Use existing person' : 'Create new person',
    sourceAction: sourceId ? 'Use existing source' : 'Create new source',
    before: person ? {
      firstName: person.firstName, lastName: person.lastName, birthName: person.birthName,
      nickname: person.nickname, updatedAt: person.updatedAt, event: prior ?? null,
    } : null,
    proposed: person && input.create ? { ...input, create: undefined } : input,
    changes, citationId: citation?.id ?? null,
  };
  const fingerprint = createHash('sha256').update(JSON.stringify(review)).digest('hex');
  const existing = person && sourceId && citation && !changes.length
    ? { personId: person.id, sourceId, eventId: prior?.id ?? null, citationId: citation.id } : null;

  async function apply(actor: Pick<UserModel, 'id' | 'displayName'>) {
    const saved = person ?? await tx.person.create({ data: {
      treeId, ...input.names,
      ...(event?.type !== 'BIRTH' && { events: { create: { type: 'BIRTH' } } }),
    } });
    if (person && names.some(name => changes.includes(name))) {
      const updated = await tx.person.update({ where: { id: person.id }, data: input.names });
      await recordCorrection(tx, actor, person, updated);
    }
    const book = sourceId ?? (await tx.source.create({ data: { treeId, title: source.title } })).id;
    if (!boundPerson) await tx.archiveKey.create({ data: { ...personKeyRow, recordId: saved.id } });
    if (!boundSource) await tx.archiveKey.create({ data: { ...sourceKeyRow, recordId: book } });
    let eventId = prior?.id ?? null;
    if (event) {
      const data = { ...event, ...(changes.includes('dateValue') && { dateSort: toDateSort(event.dateValue) }) };
      if (!prior) {
        eventId = (await tx.event.create({ data: { ...data, personId: saved.id } })).id;
      } else if (facts.some(field => changes.includes(field))) {
        const before = await tx.event.findUniqueOrThrow({ where: { id: prior.id } });
        const after = await tx.event.update({ where: { id: prior.id }, data });
        await recordCorrection(tx, actor, before, after);
      }
    }
    const link = citation ?? await tx.citation.create({ data: {
      sourceId: book, page: source.page, ...(eventId ? { eventId } : { personId: saved.id }),
    } });
    return { personId: saved.id, sourceId: book, eventId, citationId: link.id };
  }
  return { review, fingerprint, existing, apply };
}
