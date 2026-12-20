import { IsString, MaxLength } from 'class-validator';
import { MAX_GROUP_NAME_LENGTH } from '../../limits';
import { IsCleanName } from '../../validation';

// Solo il nome: gli altri membri entrano col link d'invito (2026-11-07).
export class CreateGroupDto {
  @IsString()
  @MaxLength(MAX_GROUP_NAME_LENGTH)
  @IsCleanName()
  name: string;
}
