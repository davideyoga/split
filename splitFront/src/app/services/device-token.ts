/**
 * Token dei dispositivi da cui si e' gia' entrati (2026-12-19; vedi
 * splitBack/src/app/auth/device-token.ts). Il backend conta a parte i tentativi
 * di login che li portano, quindi chi prova a bloccare il login di un'email
 * dall'esterno non blocca chi rientra da un suo dispositivo.
 *
 * Funzioni semplici e non un servizio: le usa AuthService, da cui dipende
 * DeviceTrustService, che li chiede e li rinnova.
 */
const STORAGE_KEY = 'split.deviceTokens';
// Uno per email: piu' account sullo stesso telefono sono rari.
const MAX_ENTRIES = 5;
const RENEW_AFTER_MS = 7 * 24 * 60 * 60 * 1000;

export const DEVICE_HEADER = 'X-Split-Device';

export function readDeviceToken(email: string): string | null {
  return readAll()[normalize(email)] ?? null;
}

export function saveDeviceToken(email: string, token: string): void {
  const all = readAll();
  const key = normalize(email);
  delete all[key];
  all[key] = token;
  // Si tengono gli ultimi salvati.
  const keys = Object.keys(all);
  for (const old of keys.slice(0, Math.max(0, keys.length - MAX_ENTRIES))) {
    delete all[old];
  }
  localStorage.setItem(STORAGE_KEY, JSON.stringify(all));
}

export function forgetDeviceToken(email: string): void {
  const all = readAll();
  delete all[normalize(email)];
  localStorage.setItem(STORAGE_KEY, JSON.stringify(all));
}

/** L'header da mandare con le chiamate di login per questa email, se c'e' un token. */
export function deviceHeaders(email: string): Record<string, string> {
  const token = readDeviceToken(email);
  return token ? { [DEVICE_HEADER]: token } : {};
}

/**
 * Da chiedere al backend: manca, non si legge, o ha piu' di una settimana. Il
 * backend lo accetta per un anno; rinnovarlo spesso tiene dentro chi resta
 * sempre loggato e quindi non rifa' mai il login.
 */
export function needsRenewal(token: string | null, now = Date.now()): boolean {
  const issued = Number(token?.split('.')[2]);
  return !Number.isFinite(issued) || now - issued * 1000 > RENEW_AFTER_MS;
}

function normalize(email: string): string {
  return email.trim().toLowerCase();
}

function readAll(): Record<string, string> {
  try {
    const parsed: unknown = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? '{}');
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return {};
    }
    const tokens: Record<string, string> = {};
    for (const [email, token] of Object.entries(parsed)) {
      if (typeof token === 'string') {
        tokens[email] = token;
      }
    }
    return tokens;
  } catch {
    return {};
  }
}
