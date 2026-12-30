import { Module } from '@nestjs/common';
import { MediaModule } from '../media/media.module';
import { PersonsResolver, TreePersonsResolver } from './persons.resolver';
import { PersonsService } from './persons.service';
import { RevisionsController } from './revisions.controller';

@Module({
  controllers: [RevisionsController],
  imports: [MediaModule],
  providers: [PersonsResolver, TreePersonsResolver, PersonsService],
  exports: [PersonsService],
})
export class PersonsModule {}
