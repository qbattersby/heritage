// Heritage. AGPL-3.0-only.
import { Controller, HttpCode, Param, Post } from '@nestjs/common';
import { AuthService } from '../auth/auth.service';
import { CurrentUser } from '../auth/decorators';
import { TreeAccessService } from '../auth/tree-access.service';
import type { UserModel } from '../generated/prisma/models';
import { PrismaService } from '../prisma/prisma.service';
import { TreesService } from './trees.service';

// The standalone build copies the same batched reader beside dist/main.js.
const { canvas } = require('../tree-read.cjs');

@Controller('api/trees/:id/canvas')
export class CanvasController {
  constructor(
    private readonly db: PrismaService,
    private readonly trees: TreesService,
    private readonly access: TreeAccessService,
    private readonly auth: AuthService,
  ) {}

  // Fixed TreeCanvas projection only. Keep the same session guard, membership
  // check and per-user self lookup as TreesResolver. Never execute posted text.
  @Post()
  @HttpCode(200)
  async read(@CurrentUser() user: UserModel, @Param('id') id: string) {
    await this.access.assertView(user, id);
    const tree = await this.trees.findOne(id);
    const [records, mySelfPersonId] = await Promise.all([
      canvas(this.db, tree.id),
      this.auth.getSelfPersonId(user.id, tree.id),
    ]);
    return { data: { tree: { id: tree.id, name: tree.name, mySelfPersonId, ...records, __typename: 'Tree' } } };
  }
}
