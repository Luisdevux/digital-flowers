import type { FastifyReply, FastifyRequest } from 'fastify';
import type { AppEnv } from '../config/env.js';
import type { AuthService, VerifiedSession } from '../services/auth.service.js';
import { UnauthorizedError } from '../services/errors.js';

declare module 'fastify' {
  interface FastifyRequest {
    auth?: VerifiedSession;
  }
}

export function createAuthMiddleware(env: AppEnv, authService: AuthService) {
  return async function requireAuth(
    request: FastifyRequest,
    _reply: FastifyReply,
  ): Promise<void> {
    const sessionToken = request.cookies[env.SESSION_COOKIE_NAME];
    if (sessionToken === undefined || sessionToken.length === 0) {
      throw new UnauthorizedError('Authentication required');
    }

    const verified = await authService.verifySession(sessionToken);
    if (verified === null) {
      throw new UnauthorizedError('Invalid or expired session');
    }

    request.auth = verified;
  };
}
