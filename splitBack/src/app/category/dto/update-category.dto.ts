import { IsIn, IsString, Matches, MaxLength } from 'class-validator';
import { MAX_CATEGORY_NAME_LENGTH } from '../../limits';
import { IsCleanName, IsOptionalNotNull } from '../../validation';
import { CATEGORY_COLOR_PATTERN, CATEGORY_ICON_NAMES } from '../category-icons';

// PATCH parziale: un campo omesso resta com'e', `null` e' un errore (400).
export class UpdateCategoryDto {
  @IsOptionalNotNull()
  @IsString()
  @MaxLength(MAX_CATEGORY_NAME_LENGTH)
  @IsCleanName()
  name?: string;

  @IsOptionalNotNull()
  @IsIn(CATEGORY_ICON_NAMES)
  icon?: string;

  @IsOptionalNotNull()
  @IsString()
  @Matches(CATEGORY_COLOR_PATTERN)
  color?: string;
}
