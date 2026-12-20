import { PassThrough } from 'node:stream';
import type { IncomingMessage } from 'node:http';
import { AUTH_ROUTES, BodyTooLargeError, isAllowedAuthRoute, readLimitedBody } from './auth-request';

// Una richiesta finta: uno stream con gli header di IncomingMessage.
function request(chunks: string[], headers: Record<string, string> = {}) {
  const stream = new PassThrough();
  Object.assign(stream, { headers });
  setImmediate(() => {
    for (const chunk of chunks) {
      stream.write(chunk);
    }
    stream.end();
  });
  return stream as unknown as IncomingMessage;
}

describe('isAllowedAuthRoute', () => {
  it('lascia passare le rotte che usa l\'app', () => {
    expect(isAllowedAuthRoute(AUTH_ROUTES, 'POST', '/api/auth/email-otp/send-verification-otp')).toBe(true);
    expect(isAllowedAuthRoute(AUTH_ROUTES, 'POST', '/api/auth/sign-in/email-otp')).toBe(true);
    expect(isAllowedAuthRoute(AUTH_ROUTES, 'POST', '/api/auth/sign-in/social')).toBe(true);
    expect(isAllowedAuthRoute(AUTH_ROUTES, 'POST', '/api/auth/sign-out')).toBe(true);
  });

  it('rifiuta le altre rotte di Better Auth e le varianti', () => {
    for (const [method, path] of [
      ['GET', '/api/auth/get-session'],
      ['POST', '/api/auth/email-otp/verify-email'],
      ['POST', '/api/auth/forget-password/email-otp'],
      ['GET', '/api/auth/list-sessions'],
      ['GET', '/api/auth/sign-out'],
      ['POST', '/api/auth/sign-out/'],
      ['POST', '/api/auth//sign-out'],
      ['POST', '/api/auth/SIGN-OUT'],
      ['POST', '/api/authsign-out'],
    ]) {
      expect(isAllowedAuthRoute(AUTH_ROUTES, method, path)).toBe(false);
    }
  });
});

describe('readLimitedBody', () => {
  it('legge un body piccolo', async () => {
    await expect(readLimitedBody(request(['{"a":', '1}']), 100)).resolves.toBe('{"a":1}');
  });

  it('restituisce undefined per un body vuoto', async () => {
    await expect(readLimitedBody(request([]), 100)).resolves.toBeUndefined();
  });

  it('rifiuta un Content-Length oltre il limite senza leggere', async () => {
    await expect(readLimitedBody(request(['x'], { 'content-length': '101' }), 100)).rejects.toBeInstanceOf(
      BodyTooLargeError,
    );
  });

  it('rifiuta un body che supera il limite anche senza Content-Length', async () => {
    await expect(readLimitedBody(request(['x'.repeat(60), 'x'.repeat(60)]), 100)).rejects.toBeInstanceOf(
      BodyTooLargeError,
    );
  });
});
