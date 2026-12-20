import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsISO8601,
  IsNumber,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';
import {
  MAX_AMOUNT,
  MAX_PARTICIPANTS,
  MAX_PUBLIC_ID_LENGTH,
  MAX_SHARES,
  MAX_TEXT_LENGTH,
} from '../../limits';
import { IsCleanText, IsOptionalNotNull } from '../../validation';
import { ExpenseShareDto } from './expense-share.dto';

// PATCH parziale: un campo omesso resta com'e'. `groupPublicId` e
// `categoryPublicId` accettano anche `null`, che toglie il gruppo/la categoria,
// e `shares: null` torna alla divisione equa; negli altri campi `null` e' un
// errore (400).
// Nessun default su `participantPublicIds`: omesso significa "stessi
// partecipanti di prima", non "nessun partecipante".
export class UpdateExpenseDto {
  @IsOptionalNotNull()
  @IsString()
  @MaxLength(MAX_TEXT_LENGTH)
  @IsCleanText()
  description?: string;

  @IsOptionalNotNull()
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0.01)
  @Max(MAX_AMOUNT)
  amount?: number;

  // Giorno della spesa ('YYYY-MM-DD'). `createdDate` non si modifica mai.
  @IsOptionalNotNull()
  @Matches(/^\d{4}-\d{2}-\d{2}$/)
  @IsISO8601({ strict: true })
  date?: string;

  // Partecipanti singoli, oltre al creatore della spesa e ai membri del gruppo
  // che la dividono.
  @IsOptionalNotNull()
  @IsArray()
  @ArrayMaxSize(MAX_PARTICIPANTS)
  @IsString({ each: true })
  @MaxLength(MAX_PUBLIC_ID_LENGTH, { each: true })
  participantPublicIds?: string[];

  @IsOptionalNotNull()
  @IsString()
  @MaxLength(MAX_PUBLIC_ID_LENGTH)
  paidByPublicId?: string;

  @IsOptional()
  @IsString()
  @MaxLength(MAX_PUBLIC_ID_LENGTH)
  groupPublicId?: string | null;

  // Quali membri del gruppo dividono la spesa. Omesso = quelli che c'erano gia'
  // (chi e' entrato nel gruppo dopo non si aggiunge da solo), oppure tutti se
  // con questa modifica la spesa cambia gruppo.
  @IsOptionalNotNull()
  @IsArray()
  @ArrayMaxSize(MAX_SHARES)
  @IsString({ each: true })
  @MaxLength(MAX_PUBLIC_ID_LENGTH, { each: true })
  groupMemberPublicIds?: string[];

  @IsOptional()
  @IsString()
  @MaxLength(MAX_PUBLIC_ID_LENGTH)
  categoryPublicId?: string | null;

  // Divisione: array = quote diseguali (stesse regole della creazione), `null`
  // = torna alla divisione equa. Omessa = restano le quote attuali se importo e
  // contributori non cambiano, altrimenti si ridivide in parti uguali.
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(MAX_SHARES)
  @ValidateNested({ each: true })
  @Type(() => ExpenseShareDto)
  shares?: ExpenseShareDto[] | null;
}
