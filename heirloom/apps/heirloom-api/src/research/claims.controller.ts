// Heritage structured evidence claims (v0.6.0). AGPL-3.0-only.
import {
  BadRequestException, Body, ConflictException, Controller, Delete,
  ForbiddenException, Get, NotFoundException, Param, Post, Query,
} from '@nestjs/common';
import { CurrentUser } from '../auth/decorators';
import { TreeAccessService } from '../auth/tree-access.service';
import { isPrismaError } from '../common/prisma-errors';
import { ClaimReviewState, EvidenceGrade } from '../generated/prisma/enums';
import type { UserModel } from '../generated/prisma/models';
import { PrismaService } from '../prisma/prisma.service';

function invalid(message = 'Invalid evidence claim'): never {
  throw new BadRequestException(message);
}

function choice<T extends string>(values: Record<string, T>, value: unknown): T {
  return typeof value === 'string' && Object.hasOwn(values, value) ? values[value] : invalid();
}

function text(value: unknown, max: number) {
  if (typeof value !== 'string' || value.length > max || /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u202a-\u202e\u2066-\u2069]/u.test(value)) {
    invalid();
  }
  return value.trim();
}

function id(value: unknown) {
  return typeof value === 'string' && /^[a-z0-9_-]{1,128}$/i.test(value) ? value : invalid();
}

@Controller('api/trees/:treeId/claims')
export class EvidenceClaimsController {
  constructor(
    private readonly db: PrismaService,
    private readonly access: TreeAccessService,
  ) {}

  @Get()
  async list(
    @CurrentUser() user: UserModel,
    @Param('treeId') treeId: string,
    @Query() query: Record<string, unknown>,
  ) {
    await this.access.assertView(user, treeId);
    const canContribute = await this.access.canContribute(user, treeId);

    const personId = query.personId === undefined ? undefined : id(query.personId);
    const eventId = query.eventId === undefined ? undefined : id(query.eventId);
    const unionId = query.unionId === undefined ? undefined : id(query.unionId);
    const grade = query.grade === undefined ? undefined : choice(EvidenceGrade, query.grade);

    // CRITICAL: Guests/viewers ONLY see ACCEPTED claims; quarantined and reviewed claims stay hidden.
    const reviewState = canContribute
      ? (query.reviewState === undefined ? undefined : choice(ClaimReviewState, query.reviewState))
      : ClaimReviewState.ACCEPTED;

    const rows = await this.db.evidenceClaim.findMany({
      where: {
        treeId,
        ...(personId ? { personId } : {}),
        ...(eventId ? { eventId } : {}),
        ...(unionId ? { unionId } : {}),
        ...(grade ? { grade } : {}),
        ...(reviewState ? { reviewState } : {}),
      },
      include: {
        person: { select: { id: true, firstName: true, lastName: true } },
        event: { select: { id: true, type: true, dateValue: true, place: true } },
        citations: {
          include: {
            citation: {
              select: {
                id: true, page: true, quality: true, eventId: true, personId: true,
                source: { select: { id: true, title: true } },
              },
            },
          },
        },
      },
      orderBy: [{ updatedAt: 'desc' }, { id: 'asc' }],
      take: 200,
    });

    return {
      canContribute,
      claims: rows.map(row => ({
        id: row.id,
        treeId: row.treeId,
        personId: row.personId,
        person: row.person,
        eventId: row.eventId,
        event: row.event,
        unionId: row.unionId,
        claim: row.claim,
        grade: row.grade,
        reviewState: row.reviewState,
        evidenceSummary: row.evidenceSummary,
        conflicts: row.conflicts,
        reasoning: row.reasoning,
        version: row.version,
        citations: row.citations.map(link => link.citation),
        createdAt: row.createdAt.toISOString(),
        updatedAt: row.updatedAt.toISOString(),
      })),
    };
  }

  @Post()
  async save(
    @CurrentUser() user: UserModel,
    @Param('treeId') treeId: string,
    @Body() body: unknown,
  ) {
    if (!await this.access.canContribute(user, treeId)) {
      throw new ForbiddenException('Editor access required');
    }
    if (!body || typeof body !== 'object' || Array.isArray(body)) invalid();
    const input = body as Record<string, unknown>;
    if (input.actor !== undefined && input.actor !== user.id) {
      throw new ForbiddenException('Sign in again');
    }

    const version = input.version ?? 0;
    if (typeof version !== 'number' || !Number.isInteger(version) || version < 0 || version >= 2147483647) {
      invalid();
    }
    const claimId = input.id === undefined ? undefined : id(input.id);
    if (version > 0 && !claimId) invalid();

    const personId = id(input.personId);
    const eventId = input.eventId === undefined || input.eventId === null ? null : id(input.eventId);
    const unionId = input.unionId === undefined || input.unionId === null ? null : id(input.unionId);

    const claimText = text(input.claim, 500);
    if (!claimText) invalid('Claim text is required');

    const grade = input.grade === undefined ? EvidenceGrade.POSSIBLE : choice(EvidenceGrade, input.grade);
    const reviewState = input.reviewState === undefined
      ? ClaimReviewState.QUARANTINED
      : choice(ClaimReviewState, input.reviewState);

    const evidenceSummary = input.evidenceSummary === undefined ? '' : text(input.evidenceSummary, 4000);
    const conflicts = input.conflicts === undefined ? '' : text(input.conflicts, 4000);
    const reasoning = input.reasoning === undefined ? '' : text(input.reasoning, 4000);

    let citationIds: string[] | undefined;
    if (input.citationIds !== undefined) {
      if (!Array.isArray(input.citationIds) || input.citationIds.length > 50) invalid();
      citationIds = [...new Set(input.citationIds.map(c => id(c)))];
    }

    try {
      const saved = await this.db.$transaction(async tx => {
        if (!await tx.person.findFirst({ where: { id: personId, treeId }, select: { id: true } })) {
          invalid('Person not found in this tree');
        }
        if (eventId && !await tx.event.findFirst({
          where: { id: eventId, OR: [{ person: { treeId } }, { union: { treeId } }] },
          select: { id: true },
        })) {
          invalid('Event not found in this tree');
        }
        if (unionId && !await tx.union.findFirst({ where: { id: unionId, treeId }, select: { id: true } })) {
          invalid('Union not found in this tree');
        }
        if (citationIds?.length) {
          const validCount = await tx.citation.count({
            where: { id: { in: citationIds }, source: { treeId } },
          });
          if (validCount !== citationIds.length) invalid('Unknown citation ID for this tree');
        }

        if (version === 0) {
          const created = await tx.evidenceClaim.create({
            data: {
              ...(claimId ? { id: claimId } : {}),
              treeId,
              personId,
              eventId,
              unionId,
              claim: claimText,
              grade,
              reviewState,
              evidenceSummary,
              conflicts,
              reasoning,
              version: 1,
              ...(citationIds?.length
                ? { citations: { createMany: { data: citationIds.map(citationId => ({ citationId })), skipDuplicates: true } } }
                : {}),
            },
            select: { id: true, version: true },
          });
          return created;
        }

        const updated = await tx.evidenceClaim.updateMany({
          where: { id: claimId!, treeId, version },
          data: {
            personId,
            eventId,
            unionId,
            claim: claimText,
            grade,
            reviewState,
            evidenceSummary,
            conflicts,
            reasoning,
            version: { increment: 1 },
          },
        });
        if (!updated.count) {
          throw new ConflictException('Review the latest claim before saving');
        }
        if (citationIds !== undefined) {
          await tx.evidenceClaimCitation.deleteMany({ where: { claimId: claimId! } });
          if (citationIds.length) {
            await tx.evidenceClaimCitation.createMany({
              data: citationIds.map(citationId => ({ claimId: claimId!, citationId })),
              skipDuplicates: true,
            });
          }
        }
        return { id: claimId!, version: version + 1 };
      });

      return saved;
    } catch (error) {
      if (isPrismaError(error, 'P2002') || isPrismaError(error, 'P2003')) {
        throw new ConflictException('Review the latest claim before saving');
      }
      throw error;
    }
  }

  @Delete(':claimId')
  async remove(
    @CurrentUser() user: UserModel,
    @Param('treeId') treeId: string,
    @Param('claimId') claimId: string,
  ) {
    if (!this.access.canWrite(user)) {
      throw new ForbiddenException('Admin access required');
    }
    const deleted = await this.db.evidenceClaim.deleteMany({
      where: { id: id(claimId), treeId },
    });
    if (!deleted.count) throw new NotFoundException('Evidence claim not found');
    return { deleted: true };
  }
}
