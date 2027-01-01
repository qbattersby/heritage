// Modified 2026-12-29. AGPL-3.0-only.
import {
  BadRequestException,
  Body,
  Controller,
  ForbiddenException,
  Get,
  Param,
  Post,
  Res,
} from '@nestjs/common';
import type { Response } from 'express';
import { CurrentUser, Roles } from '../auth/decorators';
import { TreeAccessService } from '../auth/tree-access.service';
import type { UserModel } from '../generated/prisma/models';
import { GedcomService } from './gedcom.service';

// GEDCOM includes the whole tree, including private fields. A membership
// or a contributor invitation alone never permits bulk file exchange.
@Controller('api/trees')
export class GedcomController {
  constructor(
    private readonly gedcomService: GedcomService,
    private readonly access: TreeAccessService,
  ) {}

  @Get(':treeId/gedcom')
  @Roles('ADMIN')
  async export(
    @CurrentUser() user: UserModel,
    @Param('treeId') treeId: string,
    @Res() res: Response,
  ) {
    await this.access.assertView(user, treeId);
    const { name, gedcom } = await this.gedcomService.exportTree(treeId);
    const filename = `${name.replace(/[^\p{L}\p{N} _-]/gu, '').trim() || 'tree'}.ged`;
    res.setHeader('Cache-Control', 'private, no-store');
    res.setHeader('Content-Type', 'text/plain; charset=utf-8');
    res.setHeader(
      'Content-Disposition',
      `attachment; filename*=UTF-8''${encodeURIComponent(filename)}`,
    );
    res.send(gedcom);
  }

  @Post(':treeId/gedcom/import')
  @Roles('ADMIN')
  async import(
    @CurrentUser() user: UserModel,
    @Param('treeId') treeId: string,
    @Body() body: unknown,
  ) {
    if (!(await this.access.canContribute(user, treeId))) {
      throw new ForbiddenException('You need contributor access to this tree');
    }
    if (typeof body !== 'string' || !body.trim()) {
      throw new BadRequestException({
        statusCode: 400, code: 'GEDCOM_INVALID', reason: 'FORMAT',
        message: 'Send the GEDCOM file content as a text/plain body',
      });
    }
    return this.gedcomService.importTree(treeId, body);
  }
}
