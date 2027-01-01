// Heritage full-record evidence-aware search controller. AGPL-3.0-only.
import { Body, Controller, HttpCode, Param, Post } from '@nestjs/common';
import { CurrentUser } from '../auth/decorators';
import type { UserModel } from '../generated/prisma/models';
import { TreeSearchService } from './search.service';

@Controller('api/trees/:treeId/search')
export class TreeSearchController {
  constructor(private readonly searchService: TreeSearchService) {}

  // Keep search queries in the POST JSON body so terms never appear in URLs or proxy logs.
  @Post()
  @HttpCode(200)
  search(
    @CurrentUser() user: UserModel,
    @Param('treeId') treeId: string,
    @Body() body: { query?: unknown; types?: unknown; limit?: unknown },
  ) {
    return this.searchService.search(user, treeId, body ?? {});
  }
}
