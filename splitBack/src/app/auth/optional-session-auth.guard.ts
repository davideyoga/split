import { CanActivate, ExecutionContext, Inject, Injectable } from '@nestjs/common';
import type { Request, Response } from 'express';
import { BETTER_AUTH, type Auth } from './auth.factory';
import type { AuthUser } from './auth-user';
import { FailedSessionLimit } from './failed-session-limit';

/**
 * Come SessionAuthGuard, ma per le rotte pubbliche: con una sessione valida
 * mette l'utente in `request.user`, senza non blocca niente. Lo usa
 * l'anteprima dei link d'invito, che a chi e' gia' membro dice di esserlo.
 */
@Injectable()
export class OptionalSessionAuthGuard implements CanActivate {
  constructor(
    @Inject(BETTER_AUTH) private readonly auth: Auth,
    private readonly failedSessions: FailedSessionLimit,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<Request & { user?: AuthUser }>();
    const authorization = request.headers.authorization;
    if (!authorization) {
      return true;
    }
    this.failedSessions.assertAllowed(request, context.switchToHttp().getResponse<Response>());
    // Solo l'header Authorization, mai i cookie (vedi SessionAuthGuard).
    const session = await this.auth.api.getSession({ headers: new Headers({ authorization }) });
    if (!session) {
      this.failedSessions.failed(request);
    } else {
      request.user = {
        publicId: session.user.publicId as string,
        nickName: session.user.name,
        email: session.user.email,
      };
    }
    return true;
  }
}
