/* Modified 2026-12-29. AGPL-3.0-only. */
import { BadRequestException, ForbiddenException, Injectable } from '@nestjs/common';
import { lockAccess } from '../auth/admin-lock';
import { Prisma } from '../generated/prisma/client';
import type { Pedigree } from '../generated/prisma/enums';
import { PrismaService } from '../prisma/prisma.service';
import { LinkRelativeInput, ReviseFamilyInput } from './dto/family.inputs';

type Tx = Prisma.TransactionClient;
type Review = LinkRelativeInput | ReviseFamilyInput;

function sameIds(actual: string[], expected: string[]) {
  const ids = new Set(expected);
  return actual.length === expected.length && ids.size === actual.length &&
    actual.every(id => ids.has(id));
}

function invalid(): never {
  throw new BadRequestException('Review the people and family before saving.');
}

async function readFamily(tx: Tx, input: Review) {
  const group = await tx.union.findUnique({
    where: { id: input.unionId },
    include: { partners: true, children: true },
  });
  if (group && group.treeId !== input.treeId) invalid();
  const partners = group?.partners.map(p => p.personId) ?? [];
  const children = group?.children.map(c => c.personId) ?? [];
  if (group) {
    const members = [...partners, ...children];
    const count = await tx.person.count({
      where: { treeId: input.treeId, id: { in: members } },
    });
    if (count !== members.length) invalid();
  }
  const matches = (parents: string[], kids: string[]) =>
    sameIds(partners, parents) && sameIds(children, kids);
  return { group, partners, children, matches };
}

// Check both directions. Adding an existing *parent* can make a cycle just
// as easily as adding an existing child. UNION also terminates on bad imports.
async function preventCycles(tx: Tx, parents: string[], children: string[]) {
  if (!parents.length || !children.length) return;
  const conflict = await tx.$queryRaw<{ id: string }[]>`
    WITH RECURSIVE ancestors(id) AS (
      SELECT id FROM "Person" WHERE id IN (${Prisma.join(parents)})
      UNION
      SELECT p."personId" FROM ancestors a
      JOIN "ChildInUnion" c ON c."personId" = a.id
      JOIN "UnionPartner" p ON p."unionId" = c."unionId"
    )
    SELECT id FROM ancestors WHERE id IN (${Prisma.join(children)}) LIMIT 1
  `;
  if (conflict.length) {
    throw new BadRequestException('This relationship would create an ancestry cycle.');
  }
}

@Injectable()
export class FamilyLinksService {
  constructor(private readonly prisma: PrismaService) {}

  // Serialize relationship changes for this tree and recheck the owner's
  // role inside the transaction. A failed link rolls back all newly created
  // records, including birth and marriage events.
  private write<T>(actorId: string, input: Review, apply: (tx: Tx) => Promise<T>) {
    return this.prisma.$transaction(async tx => {
      await lockAccess(tx);
      const linking = 'kind' in input;
      const allowed = await tx.$queryRaw<{ id: string }[]>`
        SELECT t.id FROM "Tree" t JOIN "User" u ON u.id = ${actorId}
        WHERE t.id = ${input.treeId} AND u."suspendedAt" IS NULL
          AND (u.role = 'ADMIN' OR (${linking} AND EXISTS (
            SELECT 1 FROM "TreeMembership" m WHERE m."treeId" = t.id AND m."userId" = u.id
              AND NOT m.implicit AND m.role = 'CONTRIBUTOR'
          )))
        FOR UPDATE OF t FOR SHARE OF u
      `;
      if (!allowed.length) throw new ForbiddenException('Relationship editing is unavailable for this account.');
      await tx.$queryRaw`SELECT id FROM "Union" WHERE id = ${input.unionId}
        AND "treeId" = ${input.treeId} FOR UPDATE`;
      return apply(tx);
    });
  }

  async link(actorId: string, input: LinkRelativeInput) {
    const { treeId, unionId, anchorId, personId, kind, newPerson, newFamily,
      expectedPartners, expectedChildren, pedigree, anchorPedigree, unionType, sex } = input;
    const firstName = input.firstName?.trim() || null;
    const lastName = input.lastName?.trim() || null;
    const addsChild = kind === 'CHILD' || kind === 'SIBLING';
    const anchorIsChild = kind === 'PARENT' || kind === 'SIBLING';
    if (personId === anchorId || (newPerson ? !sex || (!firstName && !lastName)
      : sex || firstName || lastName)) invalid();
    if (newFamily ? expectedPartners.length || expectedChildren.length :
      !(anchorIsChild ? expectedChildren : expectedPartners).includes(anchorId)) invalid();
    if (expectedChildren.includes(personId) || expectedPartners.includes(personId)) invalid();
    if (!addsChild && expectedPartners.length >= 2) invalid();
    if (Boolean(pedigree) !== addsChild ||
        Boolean(anchorPedigree) !== (anchorIsChild && newFamily) ||
        Boolean(unionType) !== (kind === 'PARTNER' && newFamily)) invalid();
    if (!addsChild && expectedChildren.some(id => id !== anchorId) && !input.confirmedShared)
      invalid();

    const parents = newFamily && !anchorIsChild ? [anchorId] : [...expectedPartners];
    const children = newFamily && anchorIsChild ? [anchorId] : [...expectedChildren];
    (addsChild ? children : parents).push(personId);

    return this.write(actorId, input, async tx => {
      const anchor = await tx.person.findFirst({ where: { id: anchorId, treeId }, select: { id: true } });
      if (!anchor) invalid();
      const person = await tx.person.findUnique({
        where: { id: personId },
        select: { treeId: true, firstName: true, lastName: true, sex: true },
      });
      if (person && person.treeId !== treeId) invalid();
      if (!newPerson && !person) invalid();
      const { group, matches } = await readFamily(tx, input);
      // A previous attempt may have committed even when its response was
      // lost. Recognise only the exact reviewed outcome. Never attach an
      // existing record accidentally when a new ID is already in use.
      if (group && person && matches(parents, children)) {
        if (newPerson && (person.firstName !== firstName || person.lastName !== lastName ||
            person.sex !== sex)) invalid();
        if (newFamily && group.type !== (unionType ?? 'UNKNOWN')) invalid();
        if (pedigree && !group.children.some(c => c.personId === personId && c.pedigree === pedigree)) invalid();
        if (anchorPedigree && !group.children.some(c => c.personId === anchorId && c.pedigree === anchorPedigree)) invalid();
        return personId;
      }
      if (Boolean(group) === newFamily || (newPerson && person) ||
          !matches(expectedPartners, expectedChildren)) invalid();
      if (!newPerson) {
        await preventCycles(tx, addsChild ? parents : [personId], addsChild ? [personId] : children);
      }
      if (newPerson) {
        await tx.person.create({ data: {
          id: personId, treeId, firstName, lastName, sex,
          events: { create: { type: 'BIRTH' } },
        } });
      }
      const linkChild = (id: string, relation: Pedigree) =>
        tx.childInUnion.create({ data: { unionId, personId: id, pedigree: relation } });
      const linkPartner = (id: string) =>
        tx.unionPartner.create({ data: { unionId, personId: id } });
      if (newFamily) {
        const event = unionType === 'MARRIAGE' ? 'MARRIAGE' :
          unionType === 'PARTNERSHIP' || unionType === 'CIVIL_UNION' ? 'ENGAGEMENT' : null;
        await tx.union.create({ data: {
          id: unionId, treeId, type: unionType ?? 'UNKNOWN',
          ...(event && { events: { create: { type: event } } }),
        } });
        if (anchorPedigree) await linkChild(anchorId, anchorPedigree);
        else await linkPartner(anchorId);
      }
      if (pedigree) await linkChild(personId, pedigree);
      else await linkPartner(personId);
      return personId;
    });
  }

  revise(actorId: string, input: ReviseFamilyInput) {
    const { treeId, unionId, action, partnerId, childId } = input;
    return this.write(actorId, input, async tx => {
      const { group, partners, children, matches } = await readFamily(tx, input);
      if (!group || !matches(input.expectedPartners, input.expectedChildren)) invalid();
      if (action === 'DELETE_FAMILY') {
        if (!input.confirmedShared || childId || partnerId) invalid();
        await tx.union.delete({ where: { id: unionId } });
      } else if (action === 'REMOVE_PARTNER') {
        if (!input.confirmedShared || childId || !partnerId || !partners.includes(partnerId)) invalid();
        await tx.unionPartner.delete({
          where: { unionId_personId: { unionId, personId: partnerId } },
        });
      } else {
        const link = group.children.find(c => c.personId === childId);
        if (!link || (action === 'REMOVE_PARENT' ? !partnerId || !partners.includes(partnerId)
          : action !== 'REMOVE_CHILD' || partnerId)) invalid();
        await tx.childInUnion.delete({
          where: { unionId_personId: { unionId, personId: link.personId } },
        });
        if (action === 'REMOVE_PARENT' && partners.length > 1) {
          // Leave the original couple, facts and siblings in place. The child
          // keeps the other parent(s) and their recorded relationship type.
          await tx.union.create({ data: {
            treeId, type: 'UNKNOWN',
            partners: { create: partners.filter(id => id !== partnerId).map(personId => ({ personId })) },
            children: { create: { personId: link.personId, pedigree: link.pedigree } },
          } });
        }
      }
      return true;
    });
  }
}
