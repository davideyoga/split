import { IsUUID } from 'class-validator';

// La persona da invitare, scelta con la ricerca o fra i contatti.
export class CreateGroupRequestDto {
  @IsUUID()
  userPublicId!: string;
}
