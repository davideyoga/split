import { User } from './user.model';

// Richiesta di entrare in un gruppo (2026-11-29), vista da chi e' invitato: il
// gruppo (nome e quanti membri, niente nomi ne' spese) e chi lo invita.
export interface GroupRequest {
  group: { publicId: string; name: string };
  memberCount: number;
  invitedBy: User;
  createdDate: string;
}

// Una richiesta aperta vista dai membri del gruppo (segmento Membri).
export interface PendingGroupRequest {
  user: User;
  invitedBy: User;
  createdDate: string;
}
