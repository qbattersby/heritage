// Modified 2026-12-29. AGPL-3.0-only.
import { Module } from '@nestjs/common';
import { MediaModule } from '../media/media.module';
import { CanvasController } from './canvas.controller';
import { TreesResolver } from './trees.resolver';
import { TreesService } from './trees.service';

@Module({
  imports: [MediaModule],
  controllers: [CanvasController],
  providers: [TreesResolver, TreesService],
  exports: [TreesService],
})
export class TreesModule {}
