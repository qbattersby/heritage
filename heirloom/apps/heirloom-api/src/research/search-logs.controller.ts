// Heritage anti-duplication research search log (v0.6.0). AGPL-3.0-only.
import {
  BadRequestException, Body, ConflictException, Controller, Delete, ForbiddenException,
  Get, NotFoundException, Param, Post, Query,
} from '@nestjs/common';
import { CurrentUser } from '../auth/decorators';
import { TreeAccessService } from '../auth/tree-access.service';
import { isPrismaError } from '../common/prisma-errors';
import { SearchOutcome } from '../generated/prisma/enums';
import type { UserModel } from '../generated/prisma/models';
import { PrismaService } from '../prisma/prisma.service';

function invalid(message = 'Invalid search log entry'): never {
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

function parseTimestamp(value: unknown): Date {
  if (typeof value !== 'string' || !value.trim()) invalid();
  const parsed = new Date(value);
  if (!Number.isFinite(parsed.getTime())) invalid('Invalid searchedAt timestamp');
  return parsed;
}

@Controller('api/trees/:treeId/search-logs')
export class SearchLogsController {
  constructor(
    private readonly db: PrismaService,
    private readonly access: TreeAccessService,
  ) {}

  private async authorize(user: UserModel, treeId: string) {
    if (!await this.access.canContribute(user, treeId)) {
      throw new ForbiddenException('Editor access required');
    }
  }

  @Get()
  async list(
    @CurrentUser() user: UserModel,
    @Param('treeId') treeId: string,
    @Query() query: Record<string, unknown>,
  ) {
    await this.authorize(user, treeId);
    const personId = query.personId === undefined ? undefined : id(query.personId);
    const outcome = query.outcome === undefined ? undefined : choice(SearchOutcome, query.outcome);
    let take = 50;
    if (query.limit !== undefined) {
      const n = Number(query.limit);
      if (!Number.isInteger(n) || n < 1 || n > 100) invalid();
      take = n;
    }

    const rows = await this.db.searchLog.findMany({
      where: {
        treeId,
        ...(personId ? { personId } : {}),
        ...(outcome ? { outcome } : {}),
      },
      include: {
        person: { select: { id: true, firstName: true, lastName: true } },
      },
      orderBy: [{ searchedAt: 'desc' }, { id: 'asc' }],
      take,
    });

    return {
      entries: rows.map(row => ({
        id: row.id,
        treeId: row.treeId,
        personId: row.personId,
        person: row.person,
        repository: row.repository,
        collection: row.collection,
        queryTerms: row.queryTerms,
        dateRange: row.dateRange,
        outcome: row.outcome,
        notes: row.notes,
        searchedAt: row.searchedAt.toISOString(),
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
    await this.authorize(user, treeId);
    if (!body || typeof body !== 'object' || Array.isArray(body)) invalid();
    const input = body as Record<string, unknown>;
    if (input.actor !== undefined && input.actor !== user.id) {
      throw new ForbiddenException('Sign in again');
    }

    const logId = input.id === undefined ? undefined : id(input.id);
    const personId = input.personId === undefined || input.personId === null ? null : id(input.personId);
    const repository = text(input.repository, 240);
    if (!repository) invalid('Repository is required');

    const collection = input.collection === undefined ? '' : text(input.collection, 300);
    const queryTerms = input.queryTerms === undefined ? '' : text(input.queryTerms, 500);
    const dateRange = input.dateRange === undefined ? '' : text(input.dateRange, 120);
    const outcome = input.outcome === undefined ? SearchOutcome.NEGATIVE : choice(SearchOutcome, input.outcome);
    const notes = input.notes === undefined ? '' : text(input.notes, 4000);
    const searchedAt = input.searchedAt === undefined ? new Date() : parseTimestamp(input.searchedAt);

    if (personId && !await this.db.person.findFirst({ where: { id: personId, treeId }, select: { id: true } })) {
      invalid('Person not found in this tree');
    }

    if (logId) {
      const existing = await this.db.searchLog.findFirst({ where: { id: logId, treeId }, select: { id: true } });
      if (existing) {
        const updated = await this.db.searchLog.update({
          where: { id: logId },
          data: { personId, repository, collection, queryTerms, dateRange, outcome, notes, searchedAt },
          select: { id: true, searchedAt: true },
        });
        return { id: updated.id, searchedAt: updated.searchedAt.toISOString() };
      }
    }

    try {
      const created = await this.db.searchLog.create({
        data: {
          ...(logId ? { id: logId } : {}),
          treeId,
          personId,
          repository,
          collection,
          queryTerms,
          dateRange,
          outcome,
          notes,
          searchedAt,
        },
        select: { id: true, searchedAt: true },
      });
      return { id: created.id, searchedAt: created.searchedAt.toISOString() };
    } catch (err) {
      if (isPrismaError(err, 'P2002')) throw new ConflictException('Search log entry already exists');
      if (isPrismaError(err, 'P2003')) invalid('Referenced person not found');
      throw err;
    }
  }

  @Delete(':logId')
  async remove(
    @CurrentUser() user: UserModel,
    @Param('treeId') treeId: string,
    @Param('logId') logId: string,
  ) {
    if (!this.access.canWrite(user)) {
      throw new ForbiddenException('Admin access required');
    }
    const deleted = await this.db.searchLog.deleteMany({
      where: { id: id(logId), treeId },
    });
    if (!deleted.count) throw new NotFoundException('Search log entry not found');
    return { deleted: true };
  }
}
