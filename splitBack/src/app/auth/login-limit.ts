import { createHmac } from 'node:crypto';

/**
 * Limiti del login con codice per email (2026-12-17). Il limite di Better Auth
 * e' per IP (3 al minuto) e si aggira cambiando IP: i 5 tentativi valgono per
 * codice, e chiedere un codice nuovo azzerava il contatore, quindi chi conosceva
 * un'email poteva provare codici all'infinito. Con questi limiti chi prova a
 * indovinare ha al massimo FAILURES_PER_DAY tentativi al giorno per email
 * (circa 2 probabilita' su 100.000), da qualunque IP.
 *
 * Il prezzo era che chiunque conoscesse un'email poteva bloccarne il login
 * (non le sessioni gia' aperte) sbagliando apposta. Dal 2026-12-19 i
 * dispositivi da cui si e' gia' entrati hanno contatori propri, con gli stessi
 * limiti (device-token.ts): il blocco tocca solo i dispositivi sconosciuti.
 * Numeri scelti da Claude il 2026-12-17, da rivedere con l'utente: si cambiano
 * qui.
 */
export const CODES_PER_HOUR = 5;
export const FAILURES_PER_DAY = 20;

const HOUR_MS = 60 * 60 * 1000;
export const CODE_WINDOW_MS = HOUR_MS;
export const FAILURE_WINDOW_MS = 24 * HOUR_MS;

export type LoginAttemptKind = 'code' | 'failure';

export type LoginLimitCode = 'TOO_MANY_CODES' | 'LOGIN_LOCKED';

/**
 * Dove si contano i tentativi: l'email, e il dispositivo se la richiesta porta
 * un token valido (null = dispositivo sconosciuto). Le righe hanno sempre la
 * chiave dell'email, cosi' la cancellazione dell'account le trova tutte.
 */
export interface LoginBucket {
  emailKey: string;
  deviceKey: string | null;
}

/** Come si salvano i tentativi (Prisma in produzione, una mappa nei test). */
export interface LoginAttemptStore {
  add(bucket: LoginBucket, kind: LoginAttemptKind, at: Date): Promise<number>;
  remove(id: number): Promise<void>;
  // Date dei tentativi di quel tipo dopo `since`, dal piu' vecchio.
  since(bucket: LoginBucket, kind: LoginAttemptKind, since: Date): Promise<Date[]>;
  prune(before: Date): Promise<void>;
}

export interface LoginLimitResult {
  code: LoginLimitCode;
  retryAfterSeconds: number;
}

/**
 * Chiave dell'email nel DB: un HMAC con BETTER_AUTH_SECRET, cosi' la tabella
 * non contiene email in chiaro e non si ricostruisce senza il segreto.
 */
export function emailKey(secret: string, email: string): string {
  return createHmac('sha256', secret).update(`login:${normalizeEmail(email)}`).digest('base64url');
}

/** Chiave del dispositivo nel DB, come per l'email: un HMAC del suo id. */
export function deviceKey(secret: string, deviceId: string): string {
  return createHmac('sha256', secret).update(`login-device:${deviceId}`).digest('base64url');
}

export function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

/**
 * Hash con cui Better Auth salva il codice (`storeOTP`): un HMAC con il
 * segreto. Con lo SHA-256 semplice, chi leggeva la tabella Verification
 * ricavava il codice provando il milione di combinazioni.
 */
export function otpHash(secret: string, otp: string): string {
  return createHmac('sha256', secret).update(`otp:${otp}`).digest('base64url');
}

// Fra quanti secondi il piu' vecchio dei tentativi esce dalla finestra.
function retryAfter(oldest: Date, windowMs: number, now: Date): number {
  return Math.max(1, Math.ceil((oldest.getTime() + windowMs - now.getTime()) / 1000));
}

export class LoginLimiter {
  constructor(
    private readonly store: LoginAttemptStore,
    private readonly secret: string,
  ) {}

  /**
   * Prima di mandare un codice. Troppi codici sbagliati: bloccato. Altrimenti
   * il codice si conta, e se e' oltre il limite orario si toglie e si rifiuta.
   * Si conta prima di controllare: due richieste insieme non passano entrambe.
   * `deviceId`: il dispositivo di un token valido, o null.
   */
  async beforeCode(email: string, deviceId: string | null, now = new Date()): Promise<LoginLimitResult | null> {
    const bucket = this.bucket(email, deviceId);
    const locked = await this.locked(bucket, now);
    if (locked) {
      return locked;
    }
    await this.store.prune(new Date(now.getTime() - FAILURE_WINDOW_MS));
    const id = await this.store.add(bucket, 'code', now);
    const codes = await this.store.since(bucket, 'code', new Date(now.getTime() - CODE_WINDOW_MS));
    if (codes.length > CODES_PER_HOUR) {
      await this.store.remove(id);
      return { code: 'TOO_MANY_CODES', retryAfterSeconds: retryAfter(codes[0], CODE_WINDOW_MS, now) };
    }
    return null;
  }

  /** Prima di controllare un codice: con troppi errori non si prova nemmeno. */
  beforeSignIn(email: string, deviceId: string | null, now = new Date()): Promise<LoginLimitResult | null> {
    return this.locked(this.bucket(email, deviceId), now);
  }

  /**
   * Un codice sbagliato. `true` se e' quello che sospende il login (per
   * l'avviso nel log: una volta sola, non a ogni tentativo dopo).
   */
  async failed(email: string, deviceId: string | null, now = new Date()): Promise<boolean> {
    const bucket = this.bucket(email, deviceId);
    await this.store.add(bucket, 'failure', now);
    const failures = await this.store.since(bucket, 'failure', new Date(now.getTime() - FAILURE_WINDOW_MS));
    return failures.length === FAILURES_PER_DAY;
  }

  private bucket(email: string, deviceId: string | null): LoginBucket {
    return {
      emailKey: emailKey(this.secret, email),
      deviceKey: deviceId === null ? null : deviceKey(this.secret, deviceId),
    };
  }

  private async locked(bucket: LoginBucket, now: Date): Promise<LoginLimitResult | null> {
    const failures = await this.store.since(bucket, 'failure', new Date(now.getTime() - FAILURE_WINDOW_MS));
    if (failures.length >= FAILURES_PER_DAY) {
      // Si riapre quando esce dalla finestra il piu' vecchio di quelli che
      // superano il limite.
      const oldest = failures[failures.length - FAILURES_PER_DAY];
      return { code: 'LOGIN_LOCKED', retryAfterSeconds: retryAfter(oldest, FAILURE_WINDOW_MS, now) };
    }
    return null;
  }
}
