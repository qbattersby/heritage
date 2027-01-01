// Modified 2026-12-29. AGPL-3.0-only.
import { ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import type { EventType, Pedigree } from '../generated/prisma/enums';
import { PrismaService } from '../prisma/prisma.service';
import { PERSON_EVENT_TAG, SEX_TO_GEDCOM, UNION_EVENT_TAG, XREF } from './gedcom-format';
import { prepareImport } from './gedcom-import';

// Keep each statement comfortably below PostgreSQL's bind-parameter limit.
function* batches<T>(rows: T[]) {
  for (let i = 0; i < rows.length; i += 500) yield rows.slice(i, i + 500);
}

@Injectable()
export class GedcomService {
  constructor(private readonly prisma: PrismaService) {}

  // ------------------------------------------------------------------ export

  async exportTree(treeId: string): Promise<{ name: string; gedcom: string }> {
    const events = {
      include: { citations: { select: { sourceId: true, page: true, quality: true } } },
      orderBy: { createdAt: 'asc' as const },
    };
    const tree = await this.prisma.tree.findUnique({
      where: { id: treeId },
      include: {
        persons: { include: { events }, orderBy: { createdAt: 'asc' } },
        unions: {
          include: { partners: true, children: true, events },
          orderBy: { createdAt: 'asc' },
        },
        sources: { orderBy: { createdAt: 'asc' } },
      },
    });
    if (!tree) throw new NotFoundException('Tree not found');

    // Stable xrefs: reuse imported ids, allocate @I…@/@F…@/@S…@ for the rest.
    const used = new Set<string>();
    for (const entity of [...tree.persons, ...tree.unions, ...tree.sources]) {
      if (entity.gedcomId && XREF.test(entity.gedcomId) && !used.has(entity.gedcomId)) {
        used.add(entity.gedcomId);
      } else {
        // Repair ambiguous or unsafe legacy identifiers in the download only.
        entity.gedcomId = null;
      }
    }
    const allocate = (prefix: string, taken: Set<string>) => {
      let n = 1;
      return () => {
        let ref: string;
        do {
          ref = `@${prefix}${n}@`;
          n += 1;
        } while (taken.has(ref));
        taken.add(ref);
        return ref;
      };
    };
    const nextI = allocate('I', used);
    const nextF = allocate('F', used);
    const nextS = allocate('S', used);
    const personRef = new Map(
      tree.persons.map((p) => [p.id, p.gedcomId ?? nextI()]),
    );
    const unionRef = new Map(
      tree.unions.map((u) => [u.id, u.gedcomId ?? nextF()]),
    );
    const sourceRef = new Map(
      tree.sources.map((s) => [s.id, s.gedcomId ?? nextS()]),
    );

    const nextR = allocate('R', used);
    const repositories = new Map<string, string>();
    for (const source of tree.sources) {
      if (source.repository && !repositories.has(source.repository)) {
        repositories.set(source.repository, nextR());
      }
    }
    const out: string[] = [];
    const link = (level: number, tag: string, ref: string | undefined) => {
      if (!ref) throw new ConflictException('A GEDCOM reference is outside this tree.');
      out.push(`${level} ${tag} ${ref}`);
    };

    const push = (level: number, tag: string, value?: string | null) => {
      if (value === undefined || value === null || value === '') {
        out.push(`${level} ${tag}`);
        return;
      }
      // Long/multi-line values become CONT (newline) / CONC (length) lines.
      const segments = value.replaceAll('@', '@@').split(/\r\n|\r|\n/);
      segments.forEach((segment, index) => {
        const parts = segment.match(/.{1,200}/gsu) ?? [''];
        parts.forEach((part, j) => {
          if (index === 0 && j === 0) out.push(`${level} ${tag} ${part}`);
          else if (j === 0) out.push(`${level + 1} CONT ${part}`);
          else out.push(`${level + 1} CONC ${part}`);
        });
      });
    };

    push(0, 'HEAD');
    push(1, 'SOUR', 'HERITAGE');
    push(1, 'GEDC');
    push(2, 'VERS', '5.5.1');
    push(2, 'FORM', 'LINEAGE-LINKED');
    push(1, 'CHAR', 'UTF-8');

    const famsByPerson = new Map<string, string[]>();
    const famcByPerson = new Map<string, { ref: string; pedigree: Pedigree }[]>();
    for (const union of tree.unions) {
      const ref = unionRef.get(union.id)!;
      for (const partner of union.partners) {
        famsByPerson.set(partner.personId, [
          ...(famsByPerson.get(partner.personId) ?? []),
          ref,
        ]);
      }
      for (const link of union.children) {
        famcByPerson.set(link.personId, [
          ...(famcByPerson.get(link.personId) ?? []),
          { ref, pedigree: link.pedigree },
        ]);
      }
    }

    const pushEvent = (
      tagMap: Partial<Record<EventType, string>>,
      event: {
        type: EventType;
        description: string | null;
        dateValue: string | null;
        place: string | null;
        notes: string | null;
        citations: { sourceId: string; page: string | null; quality: number | null }[];
      },
    ) => {
      const tag = tagMap[event.type];
      if (tag === 'OCCU' || tag === 'EDUC') {
        push(1, tag, event.description);
      } else {
        if (tag) push(1, tag, 'Y');
        else push(1, 'EVEN');
        if (event.description) push(2, 'TYPE', event.description);
      }
      const level = 2;
      if (event.dateValue) push(level, 'DATE', event.dateValue);
      if (event.place) push(level, 'PLAC', event.place);
      if (event.notes) push(level, 'NOTE', event.notes);
      for (const citation of event.citations) {
        link(level, 'SOUR', sourceRef.get(citation.sourceId));
        if (citation.page) push(level + 1, 'PAGE', citation.page);
        if (citation.quality !== null) push(level + 1, 'QUAY', String(citation.quality));
      }
    };

    for (const person of tree.persons) {
      out.push(`0 ${personRef.get(person.id)!} INDI`);
      const given = person.firstName ?? '';
      const surname = person.lastName ?? '';
      push(1, 'NAME', `${given} /${surname}/`.trim());
      if (person.firstName) push(2, 'GIVN', person.firstName);
      if (person.lastName) push(2, 'SURN', person.lastName);
      if (person.namePrefix) push(2, 'NPFX', person.namePrefix);
      if (person.nameSuffix) push(2, 'NSFX', person.nameSuffix);
      if (person.nickname) push(2, 'NICK', person.nickname);
      if (person.birthName && person.birthName !== person.lastName) {
        push(1, 'NAME', `${given} /${person.birthName}/`.trim());
        push(2, 'TYPE', 'birth');
      }
      push(1, 'SEX', SEX_TO_GEDCOM[person.sex]);
      if (person.religion !== 'NEUTRAL') push(1, 'RELI', person.religion);
      for (const event of person.events) pushEvent(PERSON_EVENT_TAG, event);
      if (person.notes) push(1, 'NOTE', person.notes);
      for (const { ref, pedigree } of famcByPerson.get(person.id) ?? []) {
        link(1, 'FAMC', ref);
        if (pedigree !== 'BIRTH') push(2, 'PEDI', pedigree.toLowerCase());
      }
      for (const ref of famsByPerson.get(person.id) ?? []) {
        link(1, 'FAMS', ref);
      }
    }

    const personById = new Map(tree.persons.map((p) => [p.id, p]));
    for (const union of tree.unions) {
      out.push(`0 ${unionRef.get(union.id)!} FAM`);
      // GEDCOM only has HUSB/WIFE slots: fill by sex, overflow to the free one
      // (same-sex couples stay round-trippable through the xrefs).
      if (union.partners.length > 2) {
        throw new ConflictException('A family has more partners than GEDCOM can encode.');
      }
      let husb: string | undefined;
      let wife: string | undefined;
      for (const partner of union.partners) {
        const ref = personRef.get(partner.personId);
        if (!ref) throw new ConflictException('A partner is outside this tree.');
        const sex = personById.get(partner.personId)?.sex;
        if (sex !== 'FEMALE' && !husb) husb = ref;
        else if (!wife) wife = ref;
        else if (!husb) husb = ref;
      }
      if (husb) link(1, 'HUSB', husb);
      if (wife) link(1, 'WIFE', wife);
      for (const child of union.children) {
        link(1, 'CHIL', personRef.get(child.personId));
      }
      for (const event of union.events) pushEvent(UNION_EVENT_TAG, event);
      if (union.notes) push(1, 'NOTE', union.notes);
    }

    for (const source of tree.sources) {
      out.push(`0 ${sourceRef.get(source.id)!} SOUR`);
      push(1, 'TITL', source.title);
      if (source.author) push(1, 'AUTH', source.author);
      if (source.publication) push(1, 'PUBL', source.publication);
      if (source.repository) link(1, 'REPO', repositories.get(source.repository));
      if (source.notes) push(1, 'NOTE', source.notes);
    }

    for (const [name, ref] of repositories) {
      out.push(`0 ${ref} REPO`);
      push(1, 'NAME', name);
    }

    push(0, 'TRLR');
    return { name: tree.name, gedcom: `${out.join('\n')}\n` };
  }

  // ------------------------------------------------------------------ import

  async importTree(treeId: string, gedcom: string) {
    const data = prepareImport(treeId, gedcom);

    await this.prisma.$transaction(async tx => {
      // The next statement gets a fresh snapshot after any competing import
      // commits. A tree row lock also serializes inserts referencing this tree.
      const locked = await tx.$queryRaw<{ id: string }[]>`
        SELECT id FROM "Tree" WHERE id = ${treeId} FOR UPDATE
      `;
      if (!locked.length) throw new NotFoundException('Tree not found');
      const tree = await tx.tree.findUniqueOrThrow({
        where: { id: treeId },
        select: { _count: { select: { persons: true, unions: true, sources: true, media: true } } },
      });
      if (Object.values(tree._count).some(n => n > 0)) {
        throw new ConflictException({
          statusCode: 409, code: 'GEDCOM_TREE_NOT_EMPTY',
          message: 'Import into an empty tree. Existing trees cannot be overwritten.',
        });
      }

      // Inserts only. File-local IDs must never select existing database records.
      for (const rows of batches(data.persons)) await tx.person.createMany({ data: rows });
      for (const rows of batches(data.unions)) await tx.union.createMany({ data: rows });
      for (const rows of batches(data.sources)) await tx.source.createMany({ data: rows });
      for (const rows of batches(data.partners)) await tx.unionPartner.createMany({ data: rows });
      for (const rows of batches(data.children)) await tx.childInUnion.createMany({ data: rows });
      for (const rows of batches(data.events)) await tx.event.createMany({ data: rows });
      for (const rows of batches(data.citations)) await tx.citation.createMany({ data: rows });
    }, { isolationLevel: 'ReadCommitted', timeout: 60_000 });

    return {
      persons: data.persons.length, unions: data.unions.length,
      sources: data.sources.length, citations: data.citations.length,
    };
  }
}
