// Heritage. AGPL-3.0-only.
import { BadRequestException, Controller, Get, NotFoundException, Param, Query } from '@nestjs/common';
import { CurrentUser } from '../auth/decorators';
import { TreeAccessService } from '../auth/tree-access.service';
import type { UserModel } from '../generated/prisma/models';
import { PrismaService } from '../prisma/prisma.service';

const validId = (value: unknown): value is string => typeof value === 'string' && /^[\w-]{1,100}$/.test(value);
// Check both ends even if an old import contains inconsistent links.
const within = (treeId: string) => ({
  source: { treeId },
  OR: [
    { event: { OR: [{ person: { treeId }, unionId: null }, { union: { treeId }, personId: null }] }, personId: null },
    { person: { treeId }, eventId: null },
  ],
});

@Controller('api/trees/:treeId/sources')
export class SourceUsageController {
  constructor(private readonly prisma: PrismaService, private readonly access: TreeAccessService) {}

  @Get('usage')
  async counts(@CurrentUser() user: UserModel, @Param('treeId') treeId: string, @Query('ids') ids?: string) {
    await this.access.assertView(user, treeId);
    const page = typeof ids === 'string' ? ids.split(',') : [];
    if (!page.length || page.length > 30 || !page.every(validId)) throw new BadRequestException('Invalid source page');
    const rows = await this.prisma.citation.groupBy({
      by: ['sourceId'], where: { ...within(treeId), sourceId: { in: page } }, _count: { _all: true },
    });
    return rows.map(row => ({ id: row.sourceId, count: row._count._all }));
  }

  @Get(':id/citations')
  async links(
    @CurrentUser() user: UserModel, @Param('treeId') treeId: string,
    @Param('id') id: string, @Query('after') after?: string,
  ) {
    await this.access.assertView(user, treeId);
    if (after !== undefined && !validId(after)) throw new BadRequestException('Invalid cursor');
    const source = await this.prisma.source.findUnique({ where: { id, treeId }, select: { id: true } });
    if (!source) throw new NotFoundException('Source unavailable');
    const named = { select: { firstName: true, lastName: true } };
    const rows = await this.prisma.citation.findMany({
      where: { ...within(treeId), sourceId: id, ...(after ? { id: { gt: after } } : {}) },
      orderBy: { id: 'asc' }, take: 31,
      select: {
        id: true, page: true, personId: true, person: named,
        event: { select: {
          id: true, type: true, dateValue: true, personId: true, unionId: true, person: named,
          union: { select: { partners: { where: { person: { treeId } }, select: { person: named } } } },
        } },
      },
    });
    return {
      more: rows.length > 30,
      entries: rows.slice(0, 30).map(({ id, page, personId, person, event }) => ({
        id, page, eventId: event?.id ?? null, type: event?.type ?? 'PERSON', dateValue: event?.dateValue ?? null,
        personId: event?.personId ?? personId, unionId: event?.unionId ?? null,
        names: event
          ? (event.person ? [event.person] : event.union?.partners.map(p => p.person) ?? [])
          : (person ? [person] : []),
      })),
    };
  }
}
