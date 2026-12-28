import { generateKeyPairSync, sign } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { UserRepository } from '../src/repositories/user.repository.js';
import { CryptoService } from '../src/services/crypto.service.js';
import type { TestContext } from './helpers.js';
import { buildCookieHeader, buildTestContext } from './helpers.js';

const TEST_GOOGLE_CLIENT_ID = '1234567890-test-client.apps.googleusercontent.com';
const TEST_GOOGLE_CLIENT_SECRET = 'GOCSPX-test-secret-value';

function createSignedGoogleJwt(
  privateKeyPem: string,
  kid: string,
  payload: Record<string, unknown>,
): string {
  const headerB64 = Buffer.from(JSON.stringify({ alg: 'RS256', typ: 'JWT', kid })).toString(
    'base64url',
  );
  const payloadB64 = Buffer.from(JSON.stringify(payload)).toString('base64url');
  const signingInput = Buffer.from(`${headerB64}.${payloadB64}`, 'utf8');
  const signature = sign('RSA-SHA256', signingInput, privateKeyPem).toString('base64url');
  return `${headerB64}.${payloadB64}.${signature}`;
}

describe('Google OAuth authentication & automatic creator signup', () => {
  const { publicKey, privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const publicJwk = {
    ...publicKey.export({ format: 'jwk' }),
    kid: 'test-google-kid-1',
    alg: 'RS256',
    use: 'sig',
  };
  const privateKeyPem = privateKey.export({ type: 'pkcs8', format: 'pem' }) as string;

  let ctx: TestContext;
  let capturedNonce = '';

  beforeAll(async () => {
    const mockGoogleFetch = vi.fn<typeof fetch>((input) => {
      const url =
        typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;

      if (url.startsWith('https://www.googleapis.com/oauth2/v3/certs')) {
        return Promise.resolve(
          new Response(JSON.stringify({ keys: [publicJwk] }), {
            status: 200,
            headers: {
              'content-type': 'application/json',
              'cache-control': 'public, max-age=3600',
            },
          }),
        );
      }

      if (url.startsWith('https://oauth2.googleapis.com/token')) {
        const now = Math.floor(Date.now() / 1000);
        const idToken = createSignedGoogleJwt(privateKeyPem, 'test-google-kid-1', {
          iss: 'https://accounts.google.com',
          aud: TEST_GOOGLE_CLIENT_ID,
          sub: 'google-pkce-user-99',
          email: 'pkce-lover@example.com',
          email_verified: true,
          name: 'Ana Florista',
          picture: 'https://lh3.googleusercontent.com/a/avatar-ana',
          nonce: capturedNonce,
          iat: now,
          exp: now + 3600,
        });
        return Promise.resolve(
          new Response(JSON.stringify({ id_token: idToken }), {
            status: 200,
            headers: { 'content-type': 'application/json' },
          }),
        );
      }

      return Promise.resolve(new Response('Not found', { status: 404 }));
    });

    ctx = await buildTestContext({
      envOverrides: {
        GOOGLE_CLIENT_ID: TEST_GOOGLE_CLIENT_ID,
        GOOGLE_CLIENT_SECRET: TEST_GOOGLE_CLIENT_SECRET,
        ALLOW_PUBLIC_REGISTRATION: 'false',
        RATE_LIMIT_MAX_AUTH: '50',
      },
      googleFetch: mockGoogleFetch,
    });
  });

  afterAll(async () => {
    await ctx.close();
  });

  it('reports Google provider availability via GET /api/v1/auth/providers', async () => {
    const res = await ctx.app.inject({ method: 'GET', url: '/api/v1/auth/providers' });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({
      googleEnabled: true,
      googleIdTokenEnabled: true,
      registrationEnabled: false,
    });
  });

  it('auto-creates a new creator account on first POST /api/v1/auth/google and blocks password login for it', async () => {
    const now = Math.floor(Date.now() / 1000);
    const idToken = createSignedGoogleJwt(privateKeyPem, 'test-google-kid-1', {
      iss: 'https://accounts.google.com',
      aud: TEST_GOOGLE_CLIENT_ID,
      sub: 'google-sub-001',
      email: 'new-google-creator@example.com',
      email_verified: true,
      name: 'Clara Jardim',
      picture: 'https://lh3.googleusercontent.com/a/clara',
      iat: now,
      exp: now + 3600,
    });

    const googleRes = await ctx.app.inject({
      method: 'POST',
      url: '/api/v1/auth/google',
      payload: { idToken },
    });
    expect(googleRes.statusCode).toBe(200);
    const body = googleRes.json<{
      user: { email: string; displayName: string; authProvider: string; avatarUrl: string; role: string };
      csrfToken: string;
    }>();
    expect(body.user.email).toBe('new-google-creator@example.com');
    expect(body.user.displayName).toBe('Clara Jardim');
    expect(body.user.authProvider).toBe('google');
    expect(body.user.avatarUrl).toBe('https://lh3.googleusercontent.com/a/clara');
    expect(body.user.role).toBe('creator');
    expect(body.csrfToken.length).toBeGreaterThan(20);

    // Session cookie works immediately on /me
    const cookieHeader = buildCookieHeader(googleRes.cookies);
    const meRes = await ctx.app.inject({
      method: 'GET',
      url: '/api/v1/auth/me',
      headers: { cookie: cookieHeader },
    });
    expect(meRes.statusCode).toBe(200);
    expect(meRes.json<{ user: { email: string } }>().user.email).toBe(
      'new-google-creator@example.com',
    );

    // Password login is rejected with clear Google guidance
    const pwRes = await ctx.app.inject({
      method: 'POST',
      url: '/api/v1/auth/login',
      payload: {
        email: 'new-google-creator@example.com',
        password: 'SomeRandomPassword123!',
      },
    });
    expect(pwRes.statusCode).toBe(401);
    expect(pwRes.json<{ error: { message: string } }>().error.message).toContain('Google');
  });

  it('links an existing local account when Google email matches', async () => {
    const userRepo = new UserRepository(ctx.db);
    const crypto = new CryptoService();
    const localUser = await userRepo.create({
      email: 'existing-local@example.com',
      displayName: 'Local Creator',
      passwordHash: await crypto.hashSecret('StrongLocalPassword123!'),
      role: 'creator',
    });

    const now = Math.floor(Date.now() / 1000);
    const idToken = createSignedGoogleJwt(privateKeyPem, 'test-google-kid-1', {
      iss: 'https://accounts.google.com',
      aud: TEST_GOOGLE_CLIENT_ID,
      sub: 'google-sub-linked-002',
      email: 'existing-local@example.com',
      email_verified: true,
      name: 'Local Creator',
      picture: 'https://lh3.googleusercontent.com/a/linked',
      iat: now,
      exp: now + 3600,
    });

    const res = await ctx.app.inject({
      method: 'POST',
      url: '/api/v1/auth/google',
      payload: { idToken },
    });
    expect(res.statusCode).toBe(200);
    expect(res.json<{ user: { id: string } }>().user.id).toBe(localUser._id?.toHexString());
  });

  it('rejects tampered or wrong-audience Google ID tokens', async () => {
    const now = Math.floor(Date.now() / 1000);
    const wrongAudToken = createSignedGoogleJwt(privateKeyPem, 'test-google-kid-1', {
      iss: 'https://accounts.google.com',
      aud: 'different-client-id.apps.googleusercontent.com',
      sub: 'google-attacker',
      email: 'attacker@example.com',
      email_verified: true,
      iat: now,
      exp: now + 3600,
    });

    const res = await ctx.app.inject({
      method: 'POST',
      url: '/api/v1/auth/google',
      payload: { idToken: wrongAudToken },
    });
    expect(res.statusCode).toBe(401);
  });

  it('completes OAuth 2.0 PKCE redirect + callback, creates account, and rejects forged state', async () => {
    const startRes = await ctx.app.inject({
      method: 'GET',
      url: '/api/v1/auth/google',
    });
    expect(startRes.statusCode).toBe(302);
    const redirectLocation = String(startRes.headers['location'] ?? '');
    const googleUrl = new URL(redirectLocation);
    expect(googleUrl.origin).toBe('https://accounts.google.com');
    expect(googleUrl.searchParams.get('code_challenge_method')).toBe('S256');
    const state = googleUrl.searchParams.get('state') ?? '';
    capturedNonce = googleUrl.searchParams.get('nonce') ?? '';
    const oauthCookieHeader = buildCookieHeader(startRes.cookies);

    // Forged state must be rejected cleanly
    const badStateRes = await ctx.app.inject({
      method: 'GET',
      url: '/api/v1/auth/google/callback?code=fake-code&state=forged-state',
      headers: { cookie: oauthCookieHeader },
    });
    expect(badStateRes.statusCode).toBe(302);
    expect(badStateRes.headers['location']).toBe('/?authError=google_state_invalid');

    // Valid callback creates account and sets session + CSRF cookies
    const okRes = await ctx.app.inject({
      method: 'GET',
      url: `/api/v1/auth/google/callback?code=valid-auth-code&state=${encodeURIComponent(state)}`,
      headers: { cookie: oauthCookieHeader },
    });
    expect(okRes.statusCode).toBe(302);
    expect(okRes.headers['location']).toBe('/');

    const sessionCookieHeader = buildCookieHeader(okRes.cookies);
    const meRes = await ctx.app.inject({
      method: 'GET',
      url: '/api/v1/auth/me',
      headers: { cookie: sessionCookieHeader },
    });
    expect(meRes.statusCode).toBe(200);
    expect(meRes.json<{ user: { email: string; displayName: string } }>().user).toMatchObject({
      email: 'pkce-lover@example.com',
      displayName: 'Ana Florista',
    });
  });
});
