import { Module } from '@nestjs/common';
import { FamilyLinksService } from './family-links.service';
import {
  PersonRelationshipsResolver,
  TreeUnionsResolver,
  UnionChildResolver,
  UnionsResolver,
} from './relationships.resolver';
import { RelationshipsService } from './relationships.service';

@Module({
  providers: [
    UnionsResolver,
    UnionChildResolver,
    PersonRelationshipsResolver,
    TreeUnionsResolver,
    RelationshipsService,
    FamilyLinksService,
  ],
  exports: [RelationshipsService],
})
export class RelationshipsModule {}
