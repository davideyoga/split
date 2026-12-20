import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsObject,
  ValidateNested,
} from 'class-validator';
import { CreateExpenseDto } from './create-expense.dto';

// POST /api/expense/batch: piu' spese create tutte insieme o nessuna. Ognuna
// ha le stesse regole di POST /api/expense.
export class CreateExpenseBatchDto {
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(50)
  @IsObject({ each: true })
  @ValidateNested({ each: true })
  @Type(() => CreateExpenseDto)
  expenses!: CreateExpenseDto[];
}
