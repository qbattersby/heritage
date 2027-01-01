// Modified 2026-12-29. AGPL-3.0-only.
import { join } from 'node:path';
import { ApolloDriver, ApolloDriverConfig } from '@nestjs/apollo';
import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { GraphQLModule } from '@nestjs/graphql';
import { AuthModule } from './auth/auth.module';
import { DataloadersModule } from './common/dataloaders/dataloaders.module';
import { EventsModule } from './events/events.module';
import { GedcomModule } from './gedcom/gedcom.module';
import { MediaModule } from './media/media.module';
import { PersonsModule } from './persons/persons.module';
import { PrismaModule } from './prisma/prisma.module';
import { RelationshipsModule } from './relationships/relationships.module';
import { SourcesModule } from './sources/sources.module';
import { TreesModule } from './trees/trees.module';
import { ResearchTasksController } from './research/tasks.controller';
import { ArchiveController } from './research/archive.controller';
import { ArchiveService } from './research/archive.service';
import { RecordsController } from './research/records.controller';
import { TreeSearchController } from './research/search.controller';
import { TreeSearchService } from './research/search.service';
import { EvidenceClaimsController } from './research/claims.controller';
import { SearchLogsController } from './research/search-logs.controller';
import './graphql/enums';

@Module({
  controllers: [
    ArchiveController,
    ResearchTasksController,
    RecordsController,
    TreeSearchController,
    EvidenceClaimsController,
    SearchLogsController,
  ],
  providers: [TreeSearchService, ArchiveService],
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      // Root .env, shared by the whole monorepo (__dirname = dist/ at runtime)
      envFilePath: join(__dirname, '../../../.env'),
      expandVariables: true,
    }),
    GraphQLModule.forRoot<ApolloDriverConfig>({
      driver: ApolloDriver,
      // Schema is generated from the code-first decorators; the file is
      // consumed by the frontend GraphQL codegen (__dirname = dist/ at runtime).
      autoSchemaFile: join(__dirname, '../schema.gql'),
      sortSchema: true,
      introspection: false,
      includeStacktraceInErrorResponses: false,
      // Expose req/res to the auth guard and resolvers
      context: ({ req, res }: { req: unknown; res: unknown }) => ({ req, res }),
    }),
    PrismaModule,
    AuthModule,
    DataloadersModule,
    TreesModule,
    PersonsModule,
    RelationshipsModule,
    EventsModule,
    SourcesModule,
    MediaModule,
    GedcomModule,
  ],
})
export class AppModule {}
