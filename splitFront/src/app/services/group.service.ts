import { inject, Injectable } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { Observable } from 'rxjs';

import { environment } from '../../environments/environment';
import { Group } from '../models/group.model';

@Injectable({
  providedIn: 'root',
})
export class GroupService {
  private baseUrl = environment.apiUrl;
  private http = inject(HttpClient);

  // Niente catchError -> of([]): un errore deve arrivare al chiamante, che
  // mostra "impossibile caricare" invece di "nessun gruppo".
  getMyGroups(): Observable<Group[]> {
    return this.http.get<Group[]>(`${this.baseUrl}/group`);
  }

  getGroup(publicId: string): Observable<Group> {
    return this.http.get<Group>(`${this.baseUrl}/group/${publicId}`);
  }

  // Il gruppo nasce col solo creatore: gli altri entrano col link d'invito
  // (InviteService).
  createGroup(name: string): Observable<Group> {
    return this.http.post<Group>(`${this.baseUrl}/group`, { name });
  }

  renameGroup(publicId: string, name: string): Observable<Group> {
    return this.http.patch<Group>(`${this.baseUrl}/group/${publicId}`, { name });
  }

  removeMember(publicId: string, userPublicId: string): Observable<unknown> {
    return this.http.delete(
      `${this.baseUrl}/group/${publicId}/members/${userPublicId}`,
    );
  }
}
