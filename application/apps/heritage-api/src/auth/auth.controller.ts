// Modified 2026-12-29. AGPL-3.0-only.
import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Post,
  Req,
  Res,
} from '@nestjs/common';
import type { Request, Response } from 'express';
import type { UserModel } from '../generated/prisma/models';
import { TreeRole } from '../generated/prisma/enums';
import { AuthService } from './auth.service';
import { CurrentUser, Public, Roles } from './decorators';
import {
  AcceptInvitationDto,
  CreateAccountDto,
  CreateInvitationDto,
  LoginDto,
  VerifyPasswordDto,
  ChangePasswordDto,
} from './dto/auth.dto';

import { PrismaService } from '../prisma/prisma.service';
import { AdminService } from './admin.service';
import { endSession, setSessionCookie } from './session';
import { passkeySettings } from './passkeys.settings';

@Controller('api/auth')
export class AuthController {
  constructor(
    private readonly authService: AuthService,
    private readonly db: PrismaService,
    private readonly administration: AdminService,
  ) {}

  @Public()
  @Get('status')
  async status() {
    return {
      setupRequired: await this.authService.setupRequired(),
      instance: process.env.HERITAGE_INSTANCE || 'main',
      passkeysEnabled: Boolean(passkeySettings()),
      invitationsEnabled: process.env.HERITAGE_INVITES !== 'off',
    };
  }

  // First run only: creates the initial admin account
  @Public()
  @Post('setup')
  async setup(
    @Body() body: CreateAccountDto,
    @Res({ passthrough: true }) res: Response,
  ) {
    const result = await this.authService.setupFirstAdmin(
      body.email,
      body.password,
      body.displayName,
      body.setupCode,
    );
    setSessionCookie(res, result.sessionToken);
    return { user: result.user };
  }

  @Public()
  @Post('login')
  async login(
    @Body() body: LoginDto,
    @Res({ passthrough: true }) res: Response,
  ) {
    const result = await this.authService.login(body.email, body.password);
    setSessionCookie(res, result.sessionToken);
    return { user: result.user };
  }

  @Public()
  @Post('logout')
  async logout(@Req() req: Request, @Res({ passthrough: true }) res: Response) {
    await endSession(this.db, res, req.cookies);
    return { ok: true };
  }

  @Get('me')
  me(@CurrentUser() user: UserModel) {
    return this.authService.account(user);
  }

  @Post('password')
  async changePassword(
    @CurrentUser() user: UserModel, @Body() input: ChangePasswordDto,
    @Req() req: Request, @Res({ passthrough: true }) res: Response,
  ) {
    await this.authService.accountSecurity(req.cookies, user.id, input.currentPassword, input.newPassword);
    await endSession(this.db, res, req.cookies);
    return { ok: true };
  }

  @Post('sessions/revoke')
  async revokeSessions(
    @CurrentUser() user: UserModel, @Body() input: VerifyPasswordDto,
    @Req() req: Request, @Res({ passthrough: true }) res: Response,
  ) {
    await this.authService.accountSecurity(req.cookies, user.id, input.currentPassword);
    await endSession(this.db, res, req.cookies);
    return { ok: true };
  }

  // --------------------------------------------------------------- members

  @Roles('ADMIN')
  @Get('members/:treeId')
  listMembers(@Param('treeId') treeId: string) {
    return this.authService.listMembers(treeId);
  }

  @Roles('ADMIN')
  @Delete('members/:treeId/:userId')
  removeMember(
    @Req() req: Request,
    @Param('treeId') treeId: string,
    @Param('userId') userId: string,
  ) {
    return this.administration.removeTreeMembership(req.cookies, userId, treeId);
  }

  // ------------------------------------------------------------ invitations

  // Declared before invitations/:token so "pending" is not read as a token
  @Roles('ADMIN')
  @Get('invitations/pending/:treeId')
  listPendingInvitations(@Param('treeId') treeId: string) {
    return this.authService.listPendingInvitations(treeId);
  }

  @Roles('ADMIN')
  @Delete('invitations/:id')
  revokeInvitation(@Req() req: Request, @Param('id') id: string) {
    return this.authService.revokeInvitation(req.cookies, id);
  }

  @Roles('ADMIN')
  @Post('invitations')
  createInvitation(
    @Req() req: Request,
    @Body() body: CreateInvitationDto,
  ) {
    return this.authService.createInvitation(
      req.cookies,
      body.treeId,
      body.role as TreeRole,
      body.expiresInDays,
    );
  }

  @Public()
  @Get('invitations/:token')
  async getInvitation(@Param('token') token: string) {
    const invitation = await this.authService.getInvitation(token);
    return {
      treeName: invitation.tree.name,
      role: invitation.role,
      expiresAt: invitation.expiresAt,
    };
  }

  // Anonymous: body carries email/password to create the account.
  // Logged in: empty body, the membership is added to the current user.
  @Public()
  @Post('invitations/:token/accept')
  async acceptInvitation(
    @Req() req: Request,
    @Param('token') token: string,
    @CurrentUser() user: UserModel | undefined,
    @Body() body: AcceptInvitationDto,
    @Res({ passthrough: true }) res: Response,
  ) {
    const result = await this.authService.acceptInvitation(
        req.cookies,
        token,
        user,
        body.email && body.password
          ? {
              email: body.email,
              password: body.password,
              displayName: body.displayName,
            }
          : undefined,
      );
    // Carry the session only in the httpOnly cookie, never in the JSON body.
    if (result.sessionToken) setSessionCookie(res, result.sessionToken);
    return { user: result.user, treeId: result.treeId, role: result.role };
  }
}
