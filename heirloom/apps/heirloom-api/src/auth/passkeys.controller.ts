// Added 2026-12-29. AGPL-3.0-only.
import {
  BadRequestException, Body, Controller, Delete, ForbiddenException, Get,
  Header, NotFoundException, Param, Post, Req, Res,
} from '@nestjs/common';
import type { AuthenticationResponseJSON, RegistrationResponseJSON } from '@simplewebauthn/server';
import { IsEmail, IsObject, IsString, Length, Matches } from 'class-validator';
import { createHash } from 'node:crypto';
import type { Request, Response } from 'express';
import type { UserModel } from '../generated/prisma/models';
import { AuthService } from './auth.service';
import { CurrentUser, Public } from './decorators';
import { PasskeysService } from './passkeys.service';
import { passkeySettings, type PasskeySettings } from './passkeys.settings';
import { setSessionCookie } from './session';

class PasswordDto {
  @IsString()
  @Length(1, 1024)
  password!: string;
}

class RegisterDto extends PasswordDto {
  @IsString()
  @Length(1, 80)
  @Matches(/\S/u)
  label!: string;
}

class LoginDto {
  @IsEmail()
  @Length(1, 254)
  email!: string;
}

class CredentialDto {
  @IsObject()
  credential!: RegistrationResponseJSON | AuthenticationResponseJSON;
}

const cookieAge = 3 * 60 * 1000;
function contextOf(req: Request, purpose: 'register' | 'login') {
  const settings = requireSettings(req);
  const originKey = createHash('sha256').update(settings.origin).digest('hex').slice(0, 12);
  const cookieName = `${settings.secure ? '__Host-' : ''}heritage_passkey_${purpose}_${originKey}`;
  const token: unknown = req.cookies?.[cookieName];
  const nonce = typeof token === 'string' && /^[A-Za-z0-9_-]{43}$/.test(token) ? token : undefined;
  return {
    settings, purpose, nonce, cookieName,
    cookieOpts: { httpOnly: true, sameSite: 'strict' as const, secure: settings.secure, path: '/' },
  };
}

function requireSettings(req: Request): PasskeySettings {
  const settings = passkeySettings();
  if (!settings) throw new NotFoundException();
  const origin = req.get('origin');
  if ((req.method !== 'GET' || origin !== undefined) && origin !== settings.origin) {
    throw new ForbiddenException('Request origin is not allowed');
  }
  return settings;
}

@Controller('api/auth/passkeys')
export class PasskeysController {
  constructor(
    private readonly passkeys: PasskeysService,
    private readonly auth: AuthService,
  ) {}

  @Get()
  @Header('Cache-Control', 'no-store')
  list(@Req() req: Request, @CurrentUser() user: UserModel) {
    requireSettings(req);
    return this.passkeys.list(user.id);
  }

  @Delete(':id')
  @Header('Cache-Control', 'no-store')
  remove(@Req() req: Request, @CurrentUser() user: UserModel, @Param('id') id: string, @Body() body: PasswordDto) {
    requireSettings(req);
    return this.passkeys.remove(req.cookies, user, id, body.password);
  }

  @Post('register/options')
  @Header('Cache-Control', 'no-store')
  async registrationOptions(
    @Req() req: Request, @Res({ passthrough: true }) res: Response,
    @CurrentUser() user: UserModel, @Body() body: RegisterDto,
  ) {
    const context = contextOf(req, 'register');
    const { nonce, options } = await this.passkeys.registrationOptions(
      req.cookies, user, body.password, body.label.trim(), context,
    );
    res.cookie(context.cookieName, nonce, { ...context.cookieOpts, maxAge: cookieAge });
    return options;
  }

  @Post('register/verify')
  @Header('Cache-Control', 'no-store')
  async register(
    @Req() req: Request, @Res({ passthrough: true }) res: Response,
    @CurrentUser() user: UserModel, @Body() body: CredentialDto,
  ) {
    const context = contextOf(req, 'register');
    res.clearCookie(context.cookieName, context.cookieOpts);
    return this.passkeys.register(req.cookies, user, body.credential as RegistrationResponseJSON, context);
  }

  @Public()
  @Post('login/options')
  @Header('Cache-Control', 'no-store')
  async authenticationOptions(@Req() req: Request, @Res({ passthrough: true }) res: Response, @Body() body: LoginDto) {
    const context = contextOf(req, 'login');
    const { nonce, options } = await this.passkeys.authenticationOptions(body.email.toLowerCase(), context);
    res.cookie(context.cookieName, nonce, { ...context.cookieOpts, maxAge: cookieAge });
    return options;
  }

  @Public()
  @Post('login/verify')
  @Header('Cache-Control', 'no-store')
  async authenticate(@Req() req: Request, @Res({ passthrough: true }) res: Response, @Body() body: CredentialDto) {
    const context = contextOf(req, 'login');
    res.clearCookie(context.cookieName, context.cookieOpts);
    if (typeof body.credential.id !== 'string' || !/^[A-Za-z0-9_-]{1,1366}$/.test(body.credential.id)) {
      throw new BadRequestException('Invalid credential');
    }
    const { user, sessionToken } = await this.passkeys.authenticate(body.credential as AuthenticationResponseJSON, context);
    setSessionCookie(res, sessionToken);
    return { user: await this.auth.account(user) };
  }
}
