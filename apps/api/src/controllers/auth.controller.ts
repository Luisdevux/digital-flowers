import type { FastifyReply, FastifyRequest } from 'fastify';
import type { AppEnv } from '../config/env.js';
import { LoginInputSchema, RegisterInputSchema } from '../schemas/auth.schema.js';
import type { AuthService, AuthSessionResult } from '../services/auth.service.js';
import { UnauthorizedError } from '../services/errors.js';

export class AuthController {
  constructor(
    private readonly env: AppEnv,
    private readonly authService: AuthService,
  ) {}

  register = async (request: FastifyRequest, reply: FastifyReply): Promise<void> => {
    const input = RegisterInputSchema.parse(request.body);
    const result = await this.authService.register(input, request.ip);
    this.setSessionCookies(reply, result);
    await reply.code(201).send({
      user: result.user,
      csrfToken: result.csrfToken,
    });
  };

  login = async (request: FastifyRequest, reply: FastifyReply): Promise<void> => {
    const input = LoginInputSchema.parse(request.body);
    const result = await this.authService.login(input, request.ip);
    this.setSessionCookies(reply, result);
    await reply.code(200).send({
      user: result.user,
      csrfToken: result.csrfToken,
    });
  };

  logout = async (request: FastifyRequest, reply: FastifyReply): Promise<void> => {
    const sessionToken = request.cookies[this.env.SESSION_COOKIE_NAME];
    await this.authService.logout(sessionToken, request.auth?.user.id, request.ip);
    this.clearSessionCookies(reply);
    await reply.code(204).send();
  };

  me = async (request: FastifyRequest, reply: FastifyReply): Promise<void> => {
    if (request.auth === undefined) {
      throw new UnauthorizedError('Authentication required');
    }
    await reply.code(200).send({
      user: request.auth.user,
    });
  };

  private setSessionCookies(reply: FastifyReply, session: AuthSessionResult): void {
    const secure = this.env.NODE_ENV === 'production';
    const maxAgeSeconds = this.env.SESSION_TTL_HOURS * 60 * 60;

    reply.setCookie(this.env.SESSION_COOKIE_NAME, session.sessionToken, {
      httpOnly: true,
      sameSite: 'lax',
      secure,
      path: '/',
      maxAge: maxAgeSeconds,
    });

    reply.setCookie(this.env.CSRF_COOKIE_NAME, session.csrfToken, {
      httpOnly: false,
      sameSite: 'lax',
      secure,
      path: '/',
      maxAge: maxAgeSeconds,
    });
  }

  private clearSessionCookies(reply: FastifyReply): void {
    const secure = this.env.NODE_ENV === 'production';
    reply.clearCookie(this.env.SESSION_COOKIE_NAME, { path: '/', secure, sameSite: 'lax' });
    reply.clearCookie(this.env.CSRF_COOKIE_NAME, { path: '/', secure, sameSite: 'lax' });
  }
}
