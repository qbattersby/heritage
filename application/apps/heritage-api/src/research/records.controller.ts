// Heritage. AGPL-3.0-only.
import {
  BadRequestException, Body, ConflictException, Controller, ForbiddenException,
  Get, NotFoundException, Param, Post,
} from '@nestjs/common';
import { CurrentUser } from '../auth/decorators';
import { TreeAccessService } from '../auth/tree-access.service';
import type { UserModel } from '../generated/prisma/models';
import { PrismaService } from '../prisma/prisma.service';

const eventIn = (treeId: string) => ({ OR: [{ person: { treeId } }, { union: { treeId } }] });
const transcript = { text: true, language: true, editorName: true, version: true, updatedAt: true };

@Controller('api/trees/:treeId')
export class RecordsController {
  constructor(private readonly db: PrismaService, private readonly access: TreeAccessService) {}

  private async authorize(user: UserModel, treeId: string) {
    if (!await this.access.canContribute(user, treeId)) throw new ForbiddenException();
  }

  @Get('bookmarks')
  async bookmarks(@CurrentUser() user: UserModel, @Param('treeId') treeId: string) {
    await this.authorize(user, treeId);
    return this.db.bookmark.findMany({
      where: { userId: user.id, OR: [{ person: { treeId } }, { union: { treeId } }, { event: eventIn(treeId) }] },
      select: { personId: true, unionId: true, eventId: true },
      orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
    });
  }

  @Post('bookmarks')
  async bookmark(@CurrentUser() user: UserModel, @Param('treeId') treeId: string,
    @Body() input: { actor?: string; kind?: string; id?: string; saved?: boolean }) {
    await this.authorize(user, treeId);
    if (input?.actor !== user.id) throw new ForbiddenException();
    const { kind, id, saved } = input;
    if (typeof id !== 'string' || !id || typeof saved !== 'boolean') throw new BadRequestException();
    const exists = kind === 'person' ? await this.db.person.count({ where: { id, treeId } })
      : kind === 'union' ? await this.db.union.count({ where: { id, treeId } })
      : kind === 'event' ? await this.db.event.count({ where: { id, ...eventIn(treeId) } }) : 0;
    if (!exists) throw new NotFoundException();
    const key = { userId: user.id, ...(kind === 'person' ? { personId: id } :
      kind === 'union' ? { unionId: id } : { eventId: id }) };
    if (saved) await this.db.bookmark.createMany({ data: [key], skipDuplicates: true });
    else await this.db.bookmark.deleteMany({ where: key });
    return { saved };
  }

  @Get('recent')
  async recent(@CurrentUser() user: UserModel, @Param('treeId') treeId: string) {
    await this.authorize(user, treeId);
    // Include personal event edits even when the Person row was untouched.
    const [people, events] = await Promise.all([
      this.db.person.findMany({ where: { treeId }, orderBy: [{ updatedAt: 'desc' }, { id: 'asc' }],
        select: { id: true, updatedAt: true }, take: 50 }),
      this.db.event.groupBy({ by: ['personId'], where: { person: { treeId } }, _max: { updatedAt: true },
        orderBy: [{ _max: { updatedAt: 'desc' } }, { personId: 'asc' }], take: 50 }),
    ]);
    const dates = new Map(people.map(p => [p.id, p.updatedAt]));
    for (const { personId, _max: { updatedAt } } of events) {
      if (personId && updatedAt && (dates.get(personId)?.getTime() ?? 0) < updatedAt.getTime())
        dates.set(personId, updatedAt);
    }
    return [...dates].sort((a, b) => b[1].getTime() - a[1].getTime()).slice(0, 50)
      .map(([id, updatedAt]) => ({ id, updatedAt }));
  }

  private async image(user: UserModel, treeId: string, id: string) {
    await this.authorize(user, treeId);
    if (!await this.db.media.count({ where: { treeId, id, type: 'IMAGE' } })) throw new NotFoundException();
  }

  @Get('transcriptions/:id')
  async read(@CurrentUser() user: UserModel, @Param('treeId') treeId: string, @Param('id') id: string) {
    await this.image(user, treeId, id);
    const value = await this.db.transcription.findUnique({ where: { mediaId: id }, select: transcript });
    return { value };
  }

  @Post('transcriptions/:id')
  async write(@CurrentUser() user: UserModel, @Param('treeId') treeId: string, @Param('id') id: string,
    @Body() input: { actor?: string; language?: string; text?: string; version?: number }) {
    await this.image(user, treeId, id);
    if (input?.actor !== user.id) throw new ForbiddenException();
    const { text, language, version } = input;
    if (typeof text !== 'string' || !text.trim() || text.length > 20000 || text.includes('\0') ||
        (language !== 'eng' && language !== 'fra') || typeof version !== 'number' ||
        !Number.isSafeInteger(version) || version < 0 || version > 2147483646) throw new BadRequestException();
    const data = { text, language, editorName: user.displayName, version: version + 1 };
    const [value] = version === 0
      ? await this.db.transcription.createManyAndReturn({
          data: [{ mediaId: id, ...data }], select: transcript, skipDuplicates: true,
        })
      : await this.db.transcription.updateManyAndReturn({ where: { mediaId: id, version }, data, select: transcript });
    if (!value) throw new ConflictException();
    return { value };
  }
}
