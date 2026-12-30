// Heritage shared research. AGPL-3.0-only.
import {
  BadRequestException, Body, ConflictException, Controller, ForbiddenException,
  Get, Param, Post, Query,
} from '@nestjs/common';
import { CurrentUser } from '../auth/decorators';
import { TreeAccessService } from '../auth/tree-access.service';
import { isPrismaError } from '../common/prisma-errors';
import { TaskOutcome, TaskPriority, TaskStatus } from '../generated/prisma/enums';
import type { UserModel } from '../generated/prisma/models';
import { PrismaService } from '../prisma/prisma.service';

function invalid(): never { throw new BadRequestException('Invalid research task'); }

function choice<T extends string>(values: Record<string, T>, value: unknown): T {
  return typeof value === 'string' && Object.hasOwn(values, value) ? values[value] : invalid();
}

function text(value: unknown, max: number) {
  if (typeof value !== 'string' || value.length > max || /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u202a-\u202e\u2066-\u2069]/u.test(value)) invalid();
  return value.trim();
}

function id(value: unknown) {
  return typeof value === 'string' && /^[a-z0-9_-]{1,128}$/i.test(value) ? value : invalid();
}

const account = { select: { displayName: true } };
const pageSize = 25;

@Controller('api/trees/:treeId/tasks')
export class ResearchTasksController {
  constructor(private readonly db: PrismaService, private readonly access: TreeAccessService) {}

  private async authorize(user: UserModel, treeId: string) {
    if (!await this.access.canContribute(user, treeId)) throw new ForbiddenException('Editor access required');
  }

  @Get()
  async list(@CurrentUser() user: UserModel, @Param('treeId') treeId: string,
    @Query() query: Record<string, unknown>) {
    await this.authorize(user, treeId);
    const page = query.page ?? '0';
    if (typeof page !== 'string' || !/^\d{1,5}$/.test(page)) invalid();
    const rows = await this.db.researchTask.findMany({
      where: {
        treeId,
        personId: query.person === undefined ? undefined : id(query.person),
        status: query.status === undefined ? undefined : choice(TaskStatus, query.status),
        priority: query.priority === undefined ? undefined : choice(TaskPriority, query.priority),
        assigneeId: query.mine === '1' ? user.id : undefined,
      },
      include: { assignee: account, editor: account },
      orderBy: [{ status: 'asc' }, { priority: 'asc' }, { updatedAt: 'desc' }, { id: 'asc' }],
      skip: Number(page) * pageSize, take: pageSize + 1,
    });
    // Only display names of people involved in these tasks. No account directory or email addresses.
    const tasks = rows.slice(0, pageSize).map(({ editor, assignee, assigneeId, editorId, ...task }) => ({
      ...task, editor: editor?.displayName || null, mine: assigneeId === user.id,
      assigned: !!assigneeId, assignee: assignee?.displayName || null,
    }));
    return { tasks, more: rows.length > pageSize };
  }

  @Post()
  async save(@CurrentUser() user: UserModel, @Param('treeId') treeId: string, @Body() body: unknown) {
    await this.authorize(user, treeId);
    if (!body || typeof body !== 'object' || Array.isArray(body)) invalid();
    const input = body as Record<string, unknown>;
    // A switch to a different session in another tab must not misattribute a contribution.
    if (user.id !== input.actor) throw new ForbiddenException('Sign in again');
    const { version, assignment } = input;
    if (typeof version !== 'number' || !Number.isInteger(version) || version < 0 || version >= 2147483647) invalid();
    const taskId = id(input.id);
    const personId = input.personId === null && version ? null : id(input.personId);
    const eventId = input.eventId === null ? null : id(input.eventId);
    const data = {
      question: text(input.question, 240), collection: text(input.collection, 300),
      reference: text(input.reference, 500), notes: text(input.notes, 5000),
      status: choice(TaskStatus, input.status), priority: choice(TaskPriority, input.priority),
      outcome: choice(TaskOutcome, input.outcome), editorId: user.id, eventId,
      assigneeId: assignment === 'mine' ? user.id : assignment === 'none' ? null :
        assignment === 'keep' && version ? undefined : invalid(),
    };
    if (!data.question || (!personId && eventId)) invalid();

    try {
      await this.db.$transaction(async tx => {
        if (personId && !await tx.person.findFirst({ where: { id: personId, treeId }, select: { id: true } })) invalid();
        if (eventId && personId && !await tx.event.findFirst({
          where: { id: eventId, OR: [
            { personId, unionId: null },
            { personId: null, union: { treeId, partners: { some: { personId } } } },
          ] },
          select: { id: true },
        })) invalid();
        // The caller reuses the same ID after an uncertain response. Never create duplicate tasks.
        if (version === 0) {
          await tx.researchTask.create({ data: { ...data, id: taskId, treeId, personId } });
        } else {
          const result = await tx.researchTask.updateMany({
            where: { id: taskId, treeId, personId, version },
            data: { ...data, version: { increment: 1 } },
          });
          if (!result.count) throw new ConflictException('Review the latest task before saving');
        }
      });
    } catch (error) {
      if (isPrismaError(error, 'P2002') || isPrismaError(error, 'P2003')) {
        throw new ConflictException('Review the latest task before saving');
      }
      throw error;
    }
    return { id: taskId, version: version + 1 };
  }
}
