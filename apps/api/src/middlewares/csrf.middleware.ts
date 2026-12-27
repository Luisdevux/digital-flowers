import type { FastifyReply, FastifyRequest, preHandlerAsyncHookHandler } from 'fastify';
import type { AppEnv } from '../config/env.js';
import type { CryptoService } from '../services/crypto.service.js';
import { ForbiddenError } from '../services/errors.js';

export function createCsrfMiddleware(
  env: AppEnv,
  cryptoService: CryptoService,
): preHandlerAsyncHookHandler {
  return function requireCsrf(request: FastifyRequest, _reply: FastifyReply): Promise<void> {
    const auth = request.auth;
    if (auth === undefined) {
      return Promise.reject(new ForbiddenError('Missing authenticated session for CSRF check'));
    }

    const headerValue = request.headers['x-csrf-token'];
    const csrfCookie = request.cookies[env.CSRF_COOKIE_NAME];

    if (typeof headerValue !== 'string' || headerValue.length === 0) {
      return Promise.reject(new ForbiddenError('Missing X-CSRF-Token header'));
    }
    if (typeof csrfCookie !== 'string' || csrfCookie.length === 0) {
      return Promise.reject(new ForbiddenError('Missing CSRF cookie'));
    }

    const matchesCookie = cryptoService.timingSafeEqualStrings(headerValue, csrfCookie);
    const headerHash = cryptoService.sha256Hex(headerValue);
    const matchesSession = cryptoService.timingSafeEqualStrings(headerHash, auth.csrfTokenHash);

    if (!matchesCookie || !matchesSession) {
      return Promise.reject(new ForbiddenError('Invalid CSRF token'));
    }

    return Promise.resolve();
  };
}
