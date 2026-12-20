import type { IncomingMessage } from 'node:http';

/**
 * Tetto al body delle rotte di login. Better Auth legge il body da se' (le
 * rotte /api/auth/* stanno prima del body parser di Nest, che ha il suo tetto
 * di 100 KB) e senza limiti: una sola richiesta, anche senza login, poteva
 * occupare tutta la memoria del server. Un login sta in poche centinaia di
 * byte; un ID token di Google/Apple in un paio di KB.
 */
export const AUTH_BODY_LIMIT = 16 * 1024;

/**
 * Le sole rotte di Better Auth che l'app usa (main.ts risponde 404 alle altre).
 * Le altre esistevano lo stesso: list-sessions restituiva in chiaro i token di
 * tutte le sessioni, e tre altri percorsi mandavano codici, ognuno con il suo
 * contatore. Un plugin nuovo che serve all'app va aggiunto qui.
 */
export const AUTH_ROUTES: readonly string[] = [
  'POST /email-otp/send-verification-otp',
  'POST /sign-in/email-otp',
  'POST /sign-in/social',
  'POST /sign-out',
];

export class BodyTooLargeError extends Error {
  constructor() {
    super('BODY_TOO_LARGE');
  }
}

/**
 * `true` se `METHOD /percorso` (relativo a /api/auth) e' fra le rotte ammesse.
 * Confronto esatto: niente maiuscole diverse, `/` finali o doppie.
 */
export function isAllowedAuthRoute(routes: readonly string[], method: string, path: string): boolean {
  const prefix = '/api/auth';
  if (!path.startsWith(`${prefix}/`)) {
    return false;
  }
  return routes.includes(`${method} ${path.slice(prefix.length)}`);
}

/**
 * Legge il body fino a `limit` byte, come testo. Oltre il limite (dichiarato
 * in Content-Length o arrivato davvero) rifiuta con BodyTooLargeError e smette
 * di leggere. `undefined` se il body e' vuoto.
 */
export function readLimitedBody(req: IncomingMessage, limit: number): Promise<string | undefined> {
  const declared = Number(req.headers['content-length']);
  if (Number.isFinite(declared) && declared > limit) {
    return Promise.reject(new BodyTooLargeError());
  }
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    let settled = false;
    req.on('data', (chunk: Buffer) => {
      if (settled) {
        return;
      }
      size += chunk.length;
      if (size > limit) {
        settled = true;
        req.pause();
        reject(new BodyTooLargeError());
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (!settled) {
        settled = true;
        resolve(size === 0 ? undefined : Buffer.concat(chunks).toString('utf8'));
      }
    });
    req.on('error', (error) => {
      if (!settled) {
        settled = true;
        reject(error);
      }
    });
  });
}
