import type { NextFunction, Request, Response } from 'express';

/**
 * Header di sicurezza su tutte le risposte dell'API (anche le rotte di login),
 * al posto di `helmet`: l'API risponde solo JSON, quindi bastano pochi header
 * fissi e una dipendenza in meno.
 * - nosniff: il browser non tratta un JSON come HTML o script;
 * - CSP `default-src 'none'` e X-Frame-Options: una risposta dell'API aperta
 *   direttamente non carica niente e non si mette in un iframe;
 * - no-referrer: nessun URL dell'API finisce in un Referer;
 * - HSTS: dietro Render l'API e' solo https (i browser lo ignorano su http);
 * - no-store: le risposte contengono dati personali, nessuna cache (browser,
 *   proxy, Cloudflare) deve tenerle.
 */
export const SECURITY_HEADERS: Readonly<Record<string, string>> = {
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Content-Security-Policy': "default-src 'none'; frame-ancestors 'none'",
  'Referrer-Policy': 'no-referrer',
  'Strict-Transport-Security': 'max-age=31536000',
  'Cache-Control': 'no-store',
};

export function securityHeaders(_req: Request, res: Response, next: NextFunction): void {
  for (const [name, value] of Object.entries(SECURITY_HEADERS)) {
    res.setHeader(name, value);
  }
  next();
}
