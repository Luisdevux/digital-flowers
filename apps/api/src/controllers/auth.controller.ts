import type { FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import type { AppEnv } from '../config/env.js';
import {
  GoogleLoginInputSchema,
  LoginInputSchema,
  RegisterInputSchema,
} from '../schemas/auth.schema.js';
import type { AuthService, AuthSessionResult } from '../services/auth.service.js';
import type { CryptoService } from '../services/crypto.service.js';
import { UnauthorizedError } from '../services/errors.js';
import type { GoogleOAuthService } from '../services/google-oauth.service.js';

const OAUTH_STATE_COOKIE = 'df_google_oauth';
const OAUTH_COOKIE_TTL_SECONDS = 600;

const GoogleCallbackQuerySchema = z.object({
  code: z.string().min(1).max(2048).optional(),
  state: z.string().min(1).max(512).optional(),
  error: z.string().max(128).optional(),
});

interface OAuthStatePayload {
  state: string;
  nonce: string;
  codeVerifier: string;
}

export class AuthController {
  constructor(
    private readonly env: AppEnv,
    private readonly authService: AuthService,
    private readonly googleOAuthService: GoogleOAuthService,
    private readonly cryptoService: CryptoService,
  ) {}

  providers = async (_request: FastifyRequest, reply: FastifyReply): Promise<void> => {
    await reply.code(200).send({
      googleEnabled: this.googleOAuthService.isRedirectFlowEnabled(),
      googleIdTokenEnabled: this.googleOAuthService.isIdTokenEnabled(),
      registrationEnabled: this.env.ALLOW_PUBLIC_REGISTRATION,
    });
  };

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

  /** Direct Google ID token login (same contract as tcc-despesas-api POST /auth/google). */
  googleLogin = async (request: FastifyRequest, reply: FastifyReply): Promise<void> => {
    const input = GoogleLoginInputSchema.parse(request.body);
    const profile = await this.googleOAuthService.verifyIdToken(input.idToken);
    const result = await this.authService.loginWithGoogle(profile, request.ip);
    this.setSessionCookies(reply, result);
    await reply.code(200).send({
      user: result.user,
      csrfToken: result.csrfToken,
    });
  };

  /** Browser OAuth 2.0 + PKCE S256 entry point: redirects to Google consent screen. */
  googleRedirect = async (_request: FastifyRequest, reply: FastifyReply): Promise<void> => {
    const session = this.googleOAuthService.createAuthorizationRequest();
    const secure = this.env.NODE_ENV === 'production';

    const serialized = JSON.stringify({
      state: session.state,
      nonce: session.nonce,
      codeVerifier: session.codeVerifier,
    } satisfies OAuthStatePayload);

    reply.setCookie(OAUTH_STATE_COOKIE, serialized, {
      httpOnly: true,
      sameSite: 'lax',
      secure,
      signed: true,
      path: '/api/v1/auth/google',
      maxAge: OAUTH_COOKIE_TTL_SECONDS,
    });

    await reply.redirect(session.authorizationUrl);
  };

  /** Browser OAuth 2.0 callback: verifies state/PKCE/nonce/JWKS, auto-creates or links account, sets cookies. */
  googleCallback = async (request: FastifyRequest, reply: FastifyReply): Promise<void> => {
    const secure = this.env.NODE_ENV === 'production';
    const clearOAuthCookie = (): void => {
      reply.clearCookie(OAUTH_STATE_COOKIE, {
        path: '/api/v1/auth/google',
        secure,
        sameSite: 'lax',
      });
    };

    const queryParsed = GoogleCallbackQuerySchema.safeParse(request.query);
    if (!queryParsed.success) {
      clearOAuthCookie();
      await reply.redirect('/?authError=google_invalid_request');
      return;
    }

    const { code, state, error } = queryParsed.data;
    if (error !== undefined && error.length > 0) {
      clearOAuthCookie();
      const codeParam = error === 'access_denied' ? 'google_cancelled' : 'google_failed';
      await reply.redirect(`/?authError=${codeParam}`);
      return;
    }

    const rawCookie = request.cookies[OAUTH_STATE_COOKIE];
    clearOAuthCookie();

    if (rawCookie === undefined || code === undefined || state === undefined) {
      await reply.redirect('/?authError=google_state_invalid');
      return;
    }

    const unsigned = request.unsignCookie(rawCookie);
    if (!unsigned.valid) {
      await reply.redirect('/?authError=google_state_invalid');
      return;
    }

    let stored: OAuthStatePayload;
    try {
      stored = JSON.parse(unsigned.value) as OAuthStatePayload;
    } catch {
      await reply.redirect('/?authError=google_state_invalid');
      return;
    }

    if (
      typeof stored.state !== 'string' ||
      typeof stored.nonce !== 'string' ||
      typeof stored.codeVerifier !== 'string' ||
      !this.cryptoService.timingSafeEqualStrings(stored.state, state)
    ) {
      await reply.redirect('/?authError=google_state_invalid');
      return;
    }

    try {
      const profile = await this.googleOAuthService.exchangeCodeForProfile(
        code,
        stored.codeVerifier,
        stored.nonce,
      );
      const result = await this.authService.loginWithGoogle(profile, request.ip);
      this.setSessionCookies(reply, result);
      await reply.redirect('/');
    } catch {
      await reply.redirect('/?authError=google_failed');
    }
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
