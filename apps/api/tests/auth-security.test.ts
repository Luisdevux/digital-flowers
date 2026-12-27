import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { TestContext } from './helpers.js';
import { buildTestContext, createUserAndLogin, validGiftPayload } from './helpers.js';

describe('Authentication, CSRF, and rate limiting', () => {
  let ctx: TestContext;

  beforeAll(async () => {
    ctx = await buildTestContext({
      seed: true,
      envOverrides: {
        ALLOW_PUBLIC_REGISTRATION: 'false',
        RATE_LIMIT_MAX_AUTH: '5',
      },
    });
  });

  afterAll(async () => {
    await ctx.close();
  });

  it('blocks public registration when ALLOW_PUBLIC_REGISTRATION=false', async () => {
    const res = await ctx.app.inject({
      method: 'POST',
      url: '/api/v1/auth/register',
      payload: {
        email: 'intruder@example.com',
        displayName: 'Intruder',
        password: 'VeryStrongPassword123!',
      },
    });
    expect(res.statusCode).toBe(403);
    expect(res.json().error.code).toBe('FORBIDDEN');
  });

  it('sets HttpOnly SameSite=Lax cookie, verifies /me, enforces CSRF, and revokes on logout', async () => {
    const auth = await createUserAndLogin(ctx, {
      email: 'creator@example.com',
      displayName: 'Creator',
      password: 'VeryStrongPassword123!',
    });

    // /me succeeds with cookie
    const meRes = await ctx.app.inject({
      method: 'GET',
      url: '/api/v1/auth/me',
      headers: { cookie: auth.cookieHeader },
    });
    expect(meRes.statusCode).toBe(200);
    expect(meRes.json().user.email).toBe('creator@example.com');
    expect(meRes.json().user.passwordHash).toBeUndefined();

    // Mutating route WITHOUT X-CSRF-Token returns 403
    const noCsrfRes = await ctx.app.inject({
      method: 'POST',
      url: '/api/v1/gifts',
      headers: { cookie: auth.cookieHeader },
      payload: validGiftPayload(),
    });
    expect(noCsrfRes.statusCode).toBe(403);

    // Logout WITH X-CSRF-Token succeeds and revokes session
    const logoutRes = await ctx.app.inject({
      method: 'POST',
      url: '/api/v1/auth/logout',
      headers: {
        cookie: auth.cookieHeader,
        'x-csrf-token': auth.csrfToken,
      },
    });
    expect(logoutRes.statusCode).toBe(204);

    // Reusing old cookie immediately fails with 401
    const meAfterLogout = await ctx.app.inject({
      method: 'GET',
      url: '/api/v1/auth/me',
      headers: { cookie: auth.cookieHeader },
    });
    expect(meAfterLogout.statusCode).toBe(401);
  });

  it('enforces HttpOnly and SameSite=Lax attributes on session cookie', async () => {
    const loginRes = await ctx.app.inject({
      method: 'POST',
      url: '/api/v1/auth/login',
      payload: {
        email: 'creator@example.com',
        password: 'VeryStrongPassword123!',
      },
    });
    expect(loginRes.statusCode).toBe(200);
    const setCookieHeader = loginRes.headers['set-cookie'];
    const rawCookies = Array.isArray(setCookieHeader) ? setCookieHeader : [String(setCookieHeader)];
    const sessionSetCookie = rawCookies.find((entry) => entry.startsWith('df_session=')) ?? '';
    expect(sessionSetCookie).toContain('HttpOnly');
    expect(sessionSetCookie).toContain('SameSite=Lax');
  });

  it('rate limits repeated login attempts with 429', async () => {
    const isolatedCtx = await buildTestContext({
      envOverrides: { RATE_LIMIT_MAX_AUTH: '3', RATE_LIMIT_WINDOW_MS: '60000' },
    });
    try {
      const codes: number[] = [];
      for (let i = 0; i < 4; i += 1) {
        const res = await isolatedCtx.app.inject({
          method: 'POST',
          url: '/api/v1/auth/login',
          payload: {
            email: 'nobody@example.com',
            password: 'WrongPassword123!',
          },
        });
        codes.push(res.statusCode);
      }
      expect(codes.slice(0, 3)).toEqual([401, 401, 401]);
      expect(codes[3]).toBe(429);
    } finally {
      await isolatedCtx.close();
    }
  });
});
