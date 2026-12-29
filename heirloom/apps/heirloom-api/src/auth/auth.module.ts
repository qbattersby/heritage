import { Global, Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { AdminController } from './admin.controller';
import { AdminService } from './admin.service';
import { AuthController } from './auth.controller';
import { AuthGuard } from './auth.guard';
import { AuthService } from './auth.service';
import { MutationScopeService } from './mutation-scope.service';
import { PasskeysController } from './passkeys.controller';
import { PasskeysService } from './passkeys.service';
import { TreeAccessService } from './tree-access.service';

@Global()
@Module({
  controllers: [AuthController, PasskeysController, AdminController],
  providers: [
    AdminService,
    AuthService,
    PasskeysService,
    TreeAccessService,
    MutationScopeService,
    { provide: APP_GUARD, useClass: AuthGuard },
  ],
  exports: [AuthService, TreeAccessService, MutationScopeService],
})
export class AuthModule {}
