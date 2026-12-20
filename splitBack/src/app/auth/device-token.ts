import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { normalizeEmail } from './login-limit';

/**
 * Dispositivi gia' usati per entrare (2026-12-19, i "device cookie" di OWASP).
 *
 * I limiti del login per email (login-limit.ts) fermano chi prova a indovinare
 * il codice, ma permettono a chiunque conosca un'email di bloccarne il login
 * sbagliando apposta. Chi e' gia' entrato da un telefono o da un PC riceve
 * percio' un token di quel dispositivo (POST /api/user/me/device), che l'app
 * rimanda nelle chiamate di login (header DEVICE_HEADER): i suoi tentativi si
 * contano a parte, e chi attacca, che quel token non ce l'ha, non lo blocca.
 *
 * Il token non si salva da nessuna parte sul server: e' firmato con
 * BETTER_AUTH_SECRET e legato all'email. Formato `v1.<id>.<emesso>.<firma>`,
 * dove `id` identifica il dispositivo e `emesso` sono i secondi Unix.
 */
export const DEVICE_HEADER = 'x-split-device';

// Un anno. L'app lo rinnova dopo ogni login e quando ha piu' di una settimana.
export const DEVICE_TOKEN_MAX_AGE_SECONDS = 365 * 24 * 60 * 60;

const VERSION = 'v1';
const MAX_TOKEN_LENGTH = 128;
// Quanto un token puo' venire "dal futuro" (orologio del server spostato).
const CLOCK_SKEW_SECONDS = 5 * 60;
const DEVICE_ID_PATTERN = /^[A-Za-z0-9_-]{22}$/;

/** Un token nuovo per questa email. Con `deviceId` lo rinnova per lo stesso dispositivo. */
export function issueDeviceToken(
  secret: string,
  email: string,
  now = new Date(),
  deviceId = randomBytes(16).toString('base64url'),
): string {
  const issuedAt = Math.floor(now.getTime() / 1000);
  return `${VERSION}.${deviceId}.${issuedAt}.${signature(secret, email, deviceId, issuedAt)}`;
}

/** L'id del dispositivo se il token e' valido per questa email, altrimenti null. */
export function verifyDeviceToken(secret: string, email: string, token: unknown, now = new Date()): string | null {
  if (typeof token !== 'string' || token.length > MAX_TOKEN_LENGTH) {
    return null;
  }
  const parts = token.split('.');
  if (parts.length !== 4 || parts[0] !== VERSION) {
    return null;
  }
  const [, deviceId, issued, given] = parts;
  if (!DEVICE_ID_PATTERN.test(deviceId) || !/^\d{1,12}$/.test(issued)) {
    return null;
  }
  const issuedAt = Number(issued);
  const age = now.getTime() / 1000 - issuedAt;
  if (age < -CLOCK_SKEW_SECONDS || age > DEVICE_TOKEN_MAX_AGE_SECONDS) {
    return null;
  }
  const expected = Buffer.from(signature(secret, email, deviceId, issuedAt));
  const actual = Buffer.from(given);
  if (expected.length !== actual.length || !timingSafeEqual(expected, actual)) {
    return null;
  }
  return deviceId;
}

function signature(secret: string, email: string, deviceId: string, issuedAt: number): string {
  return createHmac('sha256', secret)
    .update(`device:${VERSION}:${normalizeEmail(email)}:${deviceId}:${issuedAt}`)
    .digest('base64url');
}
