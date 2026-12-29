// Modified 2026-12-29. AGPL-3.0-only.
import {
  IsEmail,
  IsIn,
  IsInt,
  IsOptional,
  IsUUID,
  Length,
  Max,
  MaxLength,
  Min,
} from 'class-validator';

export class LoginDto {
  @IsEmail()
  email!: string;

  @Length(1, 200)
  password!: string;
}

export class CreateAccountDto {
  @IsOptional()
  @Length(1, 128)
  setupCode?: string;

  @IsEmail()
  email!: string;

  @Length(12, 200)
  password!: string;

  @IsOptional()
  @MaxLength(200)
  displayName?: string;
}

// Anonymous branch: all fields present and validated (email/password create
// the account). Logged-in branch: empty body, so every field is optional.
// A concrete class (not Partial<CreateAccountDto>, which reflects to Object and
// silently skips the global ValidationPipe) is required for validation to run.
export class AcceptInvitationDto {
  @IsOptional()
  @IsEmail()
  email?: string;

  @IsOptional()
  @Length(12, 200)
  password?: string;

  @IsOptional()
  @MaxLength(200)
  displayName?: string;
}

export class CreateInvitationDto {
  @IsUUID()
  treeId!: string;

  @IsIn(['VIEWER', 'CONTRIBUTOR'])
  role!: 'VIEWER' | 'CONTRIBUTOR';

  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(90)
  expiresInDays?: number;
}

export class VerifyPasswordDto {
  @Length(1, 200)
  currentPassword!: string;
}
export class ChangePasswordDto extends VerifyPasswordDto {
  @Length(12, 200)
  newPassword!: string;
}
