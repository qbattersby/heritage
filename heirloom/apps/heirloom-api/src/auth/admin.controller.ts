// Modified 2026-12-29. AGPL-3.0-only.
import { BadRequestException, Body, Controller, Get, Header, HttpCode, Param, ParseUUIDPipe, Post, Req } from '@nestjs/common';
import { IsIn, IsOptional, Length } from 'class-validator';
import type { Request } from 'express';
import { accountActions, AdminService } from './admin.service';
import { Roles } from './decorators';

class ConfirmAccountDto {
  @Length(1, 200)
  currentPassword!: string;
}

class TreeAccessDto {
  @IsIn(['VIEWER', 'CONTRIBUTOR', 'NONE'])
  role!: 'VIEWER' | 'CONTRIBUTOR' | 'NONE';

  @IsOptional()
  @Length(1, 200)
  currentPassword?: string;
}

@Controller('api/auth/administration')
@Roles('ADMIN')
export class AdminController {
  constructor(private readonly admin: AdminService) {}

  @Get()
  @Header('Cache-Control', 'no-store')
  overview(@Req() req: Request) {
    return this.admin.overview(req.cookies);
  }

  @Get('backups')
  @Header('Cache-Control', 'no-store')
  backupStatus(@Req() req: Request) {
    return this.admin.backupStatus(req.cookies);
  }

  @Post('backups')
  @HttpCode(202)
  @Header('Cache-Control', 'no-store')
  startBackup(@Req() req: Request, @Body() body: ConfirmAccountDto) {
    return this.admin.startBackup(req.cookies, body.currentPassword);
  }

  @Post('users/:id/:action')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  changeAccount(
    @Req() req: Request,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('action') action: string,
    @Body() body: ConfirmAccountDto,
  ) {
    const selectedAction = accountActions.find(value => value === action);
    if (!selectedAction) throw new BadRequestException('Unknown account action');
    return this.admin.changeAccount(req.cookies, id, selectedAction, body.currentPassword);
  }

  @Post('users/:id/trees/:treeId')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  changeTreeAccess(
    @Req() req: Request,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('treeId', ParseUUIDPipe) treeId: string,
    @Body() body: TreeAccessDto,
  ) {
    if (body.role === 'NONE') return this.admin.removeTreeMembership(req.cookies, id, treeId);
    return this.admin.setTreeMembership(req.cookies, id, treeId, body.role, body.currentPassword ?? '');
  }
}
