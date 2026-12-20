import { effect, inject, Injectable, Injector, untracked } from '@angular/core';
import { HttpClient } from '@angular/common/http';

import { environment } from '../../environments/environment';
import { AuthService } from './auth.service';
import { DEVICE_HEADER, needsRenewal, readDeviceToken, saveDeviceToken } from './device-token';

/**
 * Chiede al backend il token di questo dispositivo appena c'e' un utente
 * loggato (dopo il login, o all'avvio con una sessione), e lo rinnova quando
 * ha piu' di una settimana. Vedi device-token.ts.
 */
@Injectable({ providedIn: 'root' })
export class DeviceTrustService {
  private auth = inject(AuthService);
  private http = inject(HttpClient);
  private injector = inject(Injector);
  private pending = false;

  init() {
    effect(
      () => {
        const email = this.auth.currentUser()?.email;
        if (email) {
          untracked(() => this.ensure(email));
        }
      },
      { injector: this.injector },
    );
  }

  private ensure(email: string) {
    const current = readDeviceToken(email);
    if (this.pending || !needsRenewal(current)) {
      return;
    }
    this.pending = true;
    // Con il token attuale il backend tiene lo stesso dispositivo.
    const headers: Record<string, string> = current ? { [DEVICE_HEADER]: current } : {};
    this.http.post<{ deviceToken: string }>(`${environment.apiUrl}/user/me/device`, {}, { headers }).subscribe({
      next: ({ deviceToken }) => {
        this.pending = false;
        // Nel frattempo potrebbe essere uscito, o entrato un altro.
        if (this.auth.currentUser()?.email === email) {
          saveDeviceToken(email, deviceToken);
        }
      },
      // Senza token il login funziona lo stesso: si riprova al prossimo avvio.
      error: () => (this.pending = false),
    });
  }
}
