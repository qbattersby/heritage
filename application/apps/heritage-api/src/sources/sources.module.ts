import { Module } from '@nestjs/common';
import {
  CitationsResolver,
  EventCitationsResolver,
  PersonCitationsResolver,
  SourcesResolver,
  TreeSourcesResolver,
} from './sources.resolver';
import { FamilySheetController } from './family-sheet.controller';
import { SourceUsageController } from './source-usage.controller';
import { SourcesService } from './sources.service';

@Module({
  controllers: [FamilySheetController, SourceUsageController],
  providers: [
    SourcesResolver,
    CitationsResolver,
    EventCitationsResolver,
    PersonCitationsResolver,
    TreeSourcesResolver,
    SourcesService,
  ],
  exports: [SourcesService],
})
export class SourcesModule {}
