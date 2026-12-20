import { HttpException, HttpStatus, Injectable, Logger } from '@nestjs/common';
import type { Request, Response } from 'express';
import { FixedWindowLimiter } from '../rate-limit/fixed-window';
import { forwardedFor } from '../rate-limit/rate-limit.interceptor';
import { FAILED_SESSIONS } from '../rate-limit/rate-limit.rules';
import { trustedProxies } from './auth.factory';
import { clientIp, proxyBlockList } from './client-ip';

/**
 * Limite per IP sui token di sessione non validi (2026-12-17). Una richiesta
 * con un Bearer sbagliato finisce in 401 prima del RateLimitInterceptor, che
 * quindi non la contava: chiunque poteva far interrogare il DB senza fine.
 * Oltre FAILED_SESSIONS al minuto, 429 `RATE_LIMITED` prima della query.
 *
 * In memoria come gli altri limiti; API_RATE_LIMIT=off lo spegne (e2e).
 */
@Injectable()
export class FailedSessionLimit {
  private readonly logger = new Logger(FailedSessionLimit.name);
  private readonly limiter = new FixedWindowLimiter();
  private readonly enabled = process.env['API_RATE_LIMIT'] !== 'off';
  private readonly proxies = proxyBlockList(trustedProxies(), (message) => this.logger.warn(message));

  /** 429 se da questo IP sono arrivati troppi token non validi. */
  assertAllowed(request: Request, response: Response): void {
    if (!this.enabled) {
      return;
    }
    const retryAfter = this.limiter.peek(this.ipOf(request), FAILED_SESSIONS);
    if (retryAfter > 0) {
      response.setHeader('Retry-After', String(retryAfter));
      throw new HttpException(
        { statusCode: HttpStatus.TOO_MANY_REQUESTS, code: 'RATE_LIMITED', message: 'RATE_LIMITED' },
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }
  }

  /** Conta un token non valido arrivato da questo IP. */
  failed(request: Request): void {
    if (this.enabled) {
      this.limiter.hit(this.ipOf(request), FAILED_SESSIONS);
    }
  }

  private ipOf(request: Request): string {
    return clientIp(request.socket.remoteAddress, forwardedFor(request), this.proxies);
  }
}
