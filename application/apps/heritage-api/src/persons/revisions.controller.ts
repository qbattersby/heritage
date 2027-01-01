// Heritage. AGPL-3.0-only.
import {
  BadRequestException, Body, Controller, ForbiddenException, Get, HttpCode, NotFoundException,
  Param, ParseIntPipe, Post, Query,
} from '@nestjs/common';
import { CurrentUser } from '../auth/decorators';
import { TreeAccessService } from '../auth/tree-access.service';
import type { UserModel } from '../generated/prisma/models';
import { PrismaService } from '../prisma/prisma.service';
import { undoCorrection } from './revisions';

@Controller('api/trees/:treeId/people/:personId/revisions')
export class RevisionsController {
  constructor(private readonly prisma: PrismaService, private readonly access: TreeAccessService) {}

  private async authorize(user: UserModel, treeId: string, personId: string) {
    if (!await this.access.canContribute(user, treeId)) throw new ForbiddenException('Editor access required');
    const person = await this.prisma.person.findUnique({ where: { id: personId, treeId }, select: { id: true } });
    if (!person) throw new NotFoundException('Person unavailable');
  }

  @Get()
  async list(
    @CurrentUser() user: UserModel, @Param('treeId') treeId: string,
    @Param('personId') personId: string, @Query('before') before?: string,
  ) {
    await this.authorize(user, treeId, personId);
    if (before !== undefined && (typeof before !== 'string' || !/^[1-9]\d{0,9}$/.test(before) || +before > 2147483647)) {
      throw new BadRequestException('Invalid cursor');
    }
    const entries = await this.prisma.personRevision.findMany({
      where: { personId, ...(before ? { id: { lt: +before } } : {}) },
      orderBy: { id: 'desc' }, take: 21,
    });
    if (!entries.length) return { more: false, entries: [] };
    const more = entries.length > 20;
    if (more) entries.pop();
    // Each personal event has its own undo boundary, separate from identity edits.
    const latest = await this.prisma.personRevision.groupBy({
      by: ['eventId'], where: { personId, OR: [
        { eventId: null }, { eventId: { in: entries.flatMap(e => e.eventId ? [e.eventId] : []) } },
      ] }, _max: { id: true },
    });
    const heads = new Set(latest.map(item => item._max.id));
    return {
      more,
      entries: entries.map(({ id, changes, createdAt, eventType, undoOf, actorId, actorName }) => ({
        id, changes, createdAt, eventType, undoOf, actorName,
        actorRef: actorId.slice(0, 8), mine: user.id === actorId, canUndo: heads.has(id),
      })),
    };
  }

  @Post(':id/undo')
  @HttpCode(204)
  async undo(
    @CurrentUser() user: UserModel, @Param('treeId') treeId: string,
    @Param('personId') personId: string, @Param('id', ParseIntPipe) id: number,
    @Body('actor') actor: unknown,
  ) {
    // Cookies are shared between tabs. A newly signed-in editor must not
    // inherit a previous account's unsubmitted confirmation.
    if (actor !== user.id) throw new ForbiddenException('Sign in again');
    await this.authorize(user, treeId, personId);
    if (id < 1 || id > 2147483647) throw new BadRequestException('Invalid revision');
    await this.prisma.$transaction(tx => undoCorrection(tx, user, personId, id));
  }
}
