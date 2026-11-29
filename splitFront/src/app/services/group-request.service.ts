import { inject, Injectable } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { Observable } from 'rxjs';

import { environment } from '../../environments/environment';
import { GroupRequest, PendingGroupRequest } from '../models/group-request.model';

/**
 * Richieste di entrare in un gruppo (2026-11-29, doc/InvitiGruppo.md): un
 * membro invita una persona, che entra solo se accetta. L'altro modo di
 * entrare resta il link (InviteService).
 */
@Injectable({ providedIn: 'root' })
export class GroupRequestService {
  private baseUrl = environment.apiUrl;
  private http = inject(HttpClient);

  // --- Da membro del gruppo ---

  pending(groupPublicId: string): Observable<PendingGroupRequest[]> {
    return this.http.get<PendingGroupRequest[]>(`${this.baseUrl}/group/${groupPublicId}/requests`);
  }

  // Idempotente: `created` false = c'era gia' un invito per quella persona.
  invite(groupPublicId: string, userPublicId: string): Observable<PendingGroupRequest & { created: boolean }> {
    return this.http.post<PendingGroupRequest & { created: boolean }>(
      `${this.baseUrl}/group/${groupPublicId}/requests`,
      { userPublicId },
    );
  }

  cancel(groupPublicId: string, userPublicId: string): Observable<unknown> {
    return this.http.delete(`${this.baseUrl}/group/${groupPublicId}/requests/${userPublicId}`);
  }

  // --- Da invitato ---

  mine(): Observable<GroupRequest[]> {
    return this.http.get<GroupRequest[]>(`${this.baseUrl}/group-request`);
  }

  // `request` null = non c'e' (annullata, o gia' risposta); `alreadyMember`
  // dice se si e' gia' nel gruppo.
  get(groupPublicId: string): Observable<{ request: GroupRequest | null; alreadyMember: boolean }> {
    return this.http.get<{ request: GroupRequest | null; alreadyMember: boolean }>(
      `${this.baseUrl}/group-request/${groupPublicId}`,
    );
  }

  accept(groupPublicId: string): Observable<{ groupPublicId: string; joined: boolean }> {
    return this.http.post<{ groupPublicId: string; joined: boolean }>(
      `${this.baseUrl}/group-request/${groupPublicId}/accept`,
      {},
    );
  }

  decline(groupPublicId: string): Observable<unknown> {
    return this.http.post(`${this.baseUrl}/group-request/${groupPublicId}/decline`, {});
  }
}
