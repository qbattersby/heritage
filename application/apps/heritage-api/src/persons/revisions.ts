// Heritage. AGPL-3.0-only.
import { ConflictException, NotFoundException } from '@nestjs/common';
import type { Prisma } from '../generated/prisma/client';
import type { EventModel, PersonModel, UserModel } from '../generated/prisma/models';

const personFields = [
  'firstName', 'lastName', 'birthName', 'namePrefix', 'nameSuffix', 'nickname',
  'sex', 'religion', 'notes', 'address', 'email', 'phone',
] as const;
const eventFields = ['type', 'description', 'dateValue', 'dateSort', 'place', 'notes'] as const;
type Correction = { field: string; before: string | null; after: string | null };
type Transaction = Prisma.TransactionClient;
type Author = Pick<UserModel, 'id' | 'displayName'>;
type RecordRow = PersonModel | EventModel;

function values(record: RecordRow) {
  const fields = 'treeId' in record ? personFields : eventFields;
  return new Map<string, string | null>(fields.map(field => {
    const raw: string | Date | null = Reflect.get(record, field) ?? null;
    return [field, raw instanceof Date ? raw.toISOString() : raw] as const;
  }));
}

// Both writers and undo acquire the same row lock before reading. Another
// editor's committed change is then visible when we check the latest revision.
export async function lockPerson(tx: Transaction, id: string) {
  await tx.$queryRaw`SELECT id FROM "Person" WHERE id = ${id} FOR UPDATE`;
  const person = await tx.person.findUnique({ where: { id } });
  if (!person) throw new NotFoundException('Person unavailable');
  return person;
}

export async function lockEvent(tx: Transaction, id: string) {
  await tx.$queryRaw`SELECT id FROM "Event" WHERE id = ${id} FOR UPDATE`;
  const event = await tx.event.findUnique({ where: { id } });
  if (!event) throw new NotFoundException('Event unavailable');
  return event;
}

export async function recordCorrection(
  tx: Transaction, actor: Author, prior: RecordRow, current: RecordRow, undoOf?: number,
) {
  const personId = 'treeId' in current ? current.id : current.personId;
  if (!personId) return; // Shared union events are outside personal history.
  const original = values(prior);
  const changes: Correction[] = [];
  for (const [field, after] of values(current)) {
    const before = original.get(field) ?? null;
    if (before !== after) changes.push({ field, before, after });
  }
  if (!changes.length) return;
  await tx.personRevision.create({
    data: {
      personId, changes, actorId: actor.id, actorName: actor.displayName, undoOf,
      ...('treeId' in current ? {} : { eventId: current.id, eventType: current.type }),
    },
  });
}

export async function undoCorrection(tx: Transaction, actor: Author, personId: string, id: number) {
  const revision = await tx.personRevision.findFirst({ where: { id, personId } });
  if (!revision) throw new NotFoundException('Revision unavailable');
  const { eventId } = revision;
  const row = eventId ? await lockEvent(tx, eventId) : await lockPerson(tx, personId);
  if ('personId' in row && row.personId !== personId) throw new NotFoundException('Event unavailable');
  const superseded = await tx.personRevision.findFirst({
    where: { personId, eventId, id: { gt: id } }, select: { id: true },
  });
  if (superseded) throw new ConflictException('A newer correction exists');
  const now = values(row);
  const data: Record<string, string | null> = {};
  for (const change of revision.changes as Correction[]) {
    // Only restore the fields originally changed. Never accept a client patch
    // or overwrite values modified outside the correction workflow.
    const key = change.field;
    if (!now.has(key) || now.get(key) !== change.after) {
      throw new ConflictException('The record has changed');
    }
    data[key] = change.before;
  }
  const updated = eventId
    ? await tx.event.update({ where: { id: eventId }, data })
    : await tx.person.update({ where: { id: personId }, data });
  await recordCorrection(tx, actor, row, updated, id);
}
