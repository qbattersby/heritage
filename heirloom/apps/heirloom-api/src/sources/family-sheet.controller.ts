// Heritage. AGPL-3.0-only.
import { Controller, Get, NotFoundException, Param } from '@nestjs/common';
import { CurrentUser } from '../auth/decorators';
import { TreeAccessService } from '../auth/tree-access.service';
import type { UserModel } from '../generated/prisma/models';
import { PrismaService } from '../prisma/prisma.service';

@Controller('api/trees/:treeId/families')
export class FamilySheetController {
  constructor(private readonly prisma: PrismaService, private readonly access: TreeAccessService) {}

  @Get(':id/sheet')
  async read(@CurrentUser() user: UserModel, @Param('treeId') treeId: string, @Param('id') id: string) {
    await this.access.assertView(user, treeId);
    // One family only. Never fetch contact fields, notes, or media for a sheet.
    const event = {
      id: true, type: true, dateValue: true, dateSort: true, place: true,
      citations: {
        where: { source: { treeId } },
        select: { id: true, page: true, quality: true, source: {
          select: { id: true, title: true, author: true, publication: true, repository: true },
        } },
        orderBy: { id: 'asc' },
      },
    } as const;
    const person = {
      select: {
        id: true, firstName: true, lastName: true, birthName: true, namePrefix: true, nameSuffix: true,
        events: { where: { type: { in: ['BIRTH', 'DEATH'] as ('BIRTH' | 'DEATH')[] } }, select: event },
      },
    } as const;
    const family = await this.prisma.union.findUnique({
      where: { id, treeId },
      select: {
        id: true, type: true, events: { select: { ...event, description: true } },
        partners: { where: { person: { treeId } }, select: { person } },
        children: { where: { person: { treeId } }, select: { person, pedigree: true } },
      },
    });
    if (!family) throw new NotFoundException('Family unavailable');
    return family;
  }
}
