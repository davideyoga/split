import { IsString, MaxLength } from 'class-validator';
import { MAX_GROUP_NAME_LENGTH } from '../../limits';
import { IsCleanName } from '../../validation';

export class UpdateGroupDto {
  @IsString()
  @MaxLength(MAX_GROUP_NAME_LENGTH)
  @IsCleanName()
  name: string;
}
