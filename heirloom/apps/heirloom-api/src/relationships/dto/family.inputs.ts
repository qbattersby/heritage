/* Modified 2026-12-29. AGPL-3.0-only. */
import { Field, ID, InputType } from '@nestjs/graphql';
import { IsArray, IsBoolean, IsEnum, IsIn, IsOptional, IsUUID, MaxLength } from 'class-validator';
import { Pedigree, Sex, UnionType } from '../../generated/prisma/enums';

// The reviewer saw a specific family. A child added to that family in
// another tab must never silently acquire (or lose) a parent as a result.
@InputType({ isAbstract: true })
class ReviewedFamily {
  @Field(() => ID)
  @IsUUID()
  treeId!: string;

  @Field(() => ID)
  @IsUUID()
  unionId!: string;

  @Field(() => [ID])
  @IsArray()
  @IsUUID(undefined, { each: true })
  expectedPartners!: string[];

  @Field(() => [ID])
  @IsArray()
  @IsUUID(undefined, { each: true })
  expectedChildren!: string[];

  @Field()
  @IsBoolean()
  confirmedShared!: boolean;
}

@InputType()
export class LinkRelativeInput extends ReviewedFamily {
  @Field(() => String)
  @IsIn(['CHILD', 'SIBLING', 'PARENT', 'PARTNER'])
  kind!: 'CHILD' | 'SIBLING' | 'PARENT' | 'PARTNER';

  @Field(() => ID)
  @IsUUID()
  anchorId!: string;

  // New record IDs are minted once for a reviewed action. Retrying the
  // exact request after a lost reply can never create two people.
  @Field(() => ID)
  @IsUUID()
  personId!: string;

  @Field()
  @IsBoolean()
  newPerson!: boolean;

  @Field()
  @IsBoolean()
  newFamily!: boolean;

  @Field({ nullable: true })
  @IsOptional()
  @MaxLength(500)
  firstName?: string;

  @Field({ nullable: true })
  @IsOptional()
  @MaxLength(200)
  lastName?: string;

  @Field(() => Sex, { nullable: true })
  @IsOptional()
  @IsEnum(Sex)
  sex?: Sex;

  @Field(() => Pedigree, { nullable: true })
  @IsOptional()
  @IsEnum(Pedigree)
  pedigree?: Pedigree;

  @Field(() => Pedigree, { nullable: true })
  @IsOptional()
  @IsEnum(Pedigree)
  anchorPedigree?: Pedigree;

  @Field(() => UnionType, { nullable: true })
  @IsOptional()
  @IsEnum(UnionType)
  unionType?: UnionType;
}

@InputType()
export class ReviseFamilyInput extends ReviewedFamily {
  @Field(() => String)
  @IsIn(['REMOVE_PARENT', 'REMOVE_PARTNER', 'REMOVE_CHILD', 'DELETE_FAMILY'])
  action!: 'REMOVE_PARENT' | 'REMOVE_PARTNER' | 'REMOVE_CHILD' | 'DELETE_FAMILY';

  @Field(() => ID, { nullable: true })
  @IsOptional()
  @IsUUID()
  childId?: string;

  @Field(() => ID, { nullable: true })
  @IsOptional()
  @IsUUID()
  partnerId?: string;
}
