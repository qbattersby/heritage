// Heritage. AGPL-3.0-only.
import {
  Body, Controller, Headers, HttpCode, HttpException, Param, Post, ServiceUnavailableException,
} from '@nestjs/common';
import { Public } from '../auth/decorators';
import { ArchiveService } from './archive.service';

@Controller('api/auth/archive/:treeId')
export class ArchiveController {
  constructor(private readonly archive: ArchiveService) {}

  // Independent authentication. A browser session (including admin) cannot
  // authorize this route; the grant cannot be used as a browser session.
  @Public()
  @Post(':operation')
  @HttpCode(200)
  async request(
    @Param('treeId') treeId: string, @Param('operation') operation: string,
    @Headers('x-heritage-archive') token: string | undefined, @Body() body: unknown,
  ) {
    try {
      return await this.archive.request(treeId, token, operation, body);
    } catch (error) {
      if (error instanceof HttpException) throw error;
      // Do not send query arguments or Prisma diagnostics to logs or clients.
      throw new ServiceUnavailableException('Check archive status before retrying');
    }
  }
}
