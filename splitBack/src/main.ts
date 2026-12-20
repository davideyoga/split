/**
 * This is not a production server yet!
 * This is only a minimal backend to get started.
 */

// Load .env before anything else so process.env (DATABASE_URL,
// BETTER_AUTH_SECRET, MAIL_*, …) is populated when the Nest modules are
// evaluated.
import 'dotenv/config';

import { Logger, ValidationPipe } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import type { Express } from 'express';
import { toNodeHandler } from 'better-auth/node';
import { AppModule } from './app/app.module';
import { BETTER_AUTH, CLIENT_IP_HEADER, trustedOrigins, trustedProxies, type Auth } from './app/auth/auth.factory';
import { AUTH_BODY_LIMIT, AUTH_ROUTES, BodyTooLargeError, isAllowedAuthRoute, readLimitedBody } from './app/auth/auth-request';
import { clientIpChain } from './app/auth/client-ip';
import { RejectNulPipe } from './app/reject-nul.pipe';
import { securityHeaders } from './app/security-headers';

async function bootstrap() {
  const app = await NestFactory.create(AppModule);
  const server = app.getHttpAdapter().getInstance() as Express;

  // Header di sicurezza su ogni risposta, e niente `X-Powered-By: Express`.
  server.disable('x-powered-by');
  server.use(securityHeaders);

  // Validazione di tutti i body (DTO con class-validator): i campi non
  // dichiarati nel DTO si scartano. Prima ancora, un carattere nullo in body,
  // parametri o query si rifiuta con 400: Postgres non lo accetta nel testo e
  // rispondeva 500.
  app.useGlobalPipes(new RejectNulPipe(), new ValidationPipe({ whitelist: true }));

  // CORS solo per le origini del frontend, le stesse di cui Better Auth si fida
  // per il login (AUTH_TRUSTED_ORIGINS): un sito qualsiasi non puo' leggere le
  // risposte dell'API dal browser di un utente. Senza `credentials`: la
  // sessione viaggia come Bearer, mai come cookie.
  app.enableCors({ origin: trustedOrigins() });

  // Rotte di login di Better Auth (/api/auth/*). Registrate direttamente su
  // Express qui, cioe' dopo CORS ma prima del body parser che Nest aggiunge in
  // app.listen(): Better Auth legge il body della richiesta da se'.
  // - Better Auth riceve una Request web senza l'indirizzo del socket, quindi
  //   l'IP del client (per il rate limit per IP) gli arriva in
  //   CLIENT_IP_HEADER, sempre sovrascritto qui: un valore mandato dal client
  //   non conta. Dietro un proxy (AUTH_TRUSTED_PROXIES) include la catena
  //   X-Forwarded-For, vedi client-ip.ts.
  // - I cookie si scartano: la sessione viaggia solo come Bearer (plugin
  //   bearer), come in SessionAuthGuard, cosi' un cookie rimasto nel browser
  //   non autentica nulla da solo.
  // - Passano solo le rotte che l'app usa (AUTH_ROUTES), le altre 404.
  // - Il body si legge qui, con un tetto (AUTH_BODY_LIMIT): Better Auth da
  //   solo non ne ha. Gia' letto, Better Auth usa `req.body`.
  const auth = app.get<Auth>(BETTER_AUTH);
  const authHandler = toNodeHandler(auth);
  const behindProxy = trustedProxies().length > 0;
  server.all('/api/auth/*splat', async (req, res) => {
    if (!isAllowedAuthRoute(AUTH_ROUTES, req.method, req.path)) {
      res.status(404).json({ statusCode: 404, message: 'Not Found' });
      return;
    }
    try {
      req.body = await readLimitedBody(req, AUTH_BODY_LIMIT);
    } catch (error) {
      if (error instanceof BodyTooLargeError) {
        res.setHeader('Connection', 'close');
        res.status(413).json({ statusCode: 413, code: 'BODY_TOO_LARGE', message: 'BODY_TOO_LARGE' });
      } else {
        res.status(400).json({ statusCode: 400, message: 'Bad Request' });
      }
      return;
    }
    req.headers[CLIENT_IP_HEADER] = clientIpChain(req.socket.remoteAddress, req.headers['x-forwarded-for'] as string | undefined, behindProxy);
    delete req.headers.cookie;
    return authHandler(req, res);
  });

  const globalPrefix = 'api';
  app.setGlobalPrefix(globalPrefix);
  const port = process.env.PORT || 3000;
  await app.listen(port);
  Logger.log(
    `🚀 Application is running on: http://localhost:${port}/${globalPrefix}`
  );
}

bootstrap();
