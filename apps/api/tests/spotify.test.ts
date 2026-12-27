import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { TestContext } from './helpers.js';
import { buildTestContext, createUserAndLogin } from './helpers.js';

describe('Spotify proxy integration', () => {
  it('rejects unauthenticated requests and returns 503 when unconfigured', async () => {
    const ctx: TestContext = await buildTestContext({
      envOverrides: {
        SPOTIFY_CLIENT_ID: '',
        SPOTIFY_CLIENT_SECRET: '',
      },
    });
    try {
      const unauth = await ctx.app.inject({
        method: 'GET',
        url: '/api/v1/spotify/search?q=lovesong',
      });
      expect(unauth.statusCode).toBe(401);

      const auth = await createUserAndLogin(ctx, {
        email: 'dj@example.com',
        displayName: 'DJ',
        password: 'VeryStrongPassword123!',
      });

      const statusRes = await ctx.app.inject({
        method: 'GET',
        url: '/api/v1/spotify/status',
        headers: { cookie: auth.cookieHeader },
      });
      expect(statusRes.statusCode).toBe(200);
      expect(statusRes.json().configured).toBe(false);

      const searchRes = await ctx.app.inject({
        method: 'GET',
        url: '/api/v1/spotify/search?q=lovesong',
        headers: { cookie: auth.cookieHeader },
      });
      expect(searchRes.statusCode).toBe(503);
      expect(searchRes.json().error.code).toBe('SPOTIFY_NOT_CONFIGURED');
    } finally {
      await ctx.close();
    }
  });

  describe('with mocked Spotify upstream', () => {
    let ctx: TestContext;
    let cookieHeader: string;
    let mockFetch: ReturnType<typeof vi.fn<typeof fetch>>;

    beforeAll(async () => {
      mockFetch = vi.fn<typeof fetch>((input) => {
        const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
        if (url.startsWith('https://accounts.spotify.com/api/token')) {
          return Promise.resolve(
            new Response(
              JSON.stringify({ access_token: 'mock-access-token', expires_in: 3600 }),
              { status: 200, headers: { 'content-type': 'application/json' } },
            ),
          );
        }

        return Promise.resolve(
          new Response(
            JSON.stringify({
              tracks: {
                items: [
                  {
                    id: '4uLU6hMCjMI75M1A2tKUQC',
                    name: 'Never Gonna Give You Up',
                    artists: [{ name: 'Rick Astley' }],
                    album: { images: [{ url: 'https://i.scdn.co/image/validcover' }] },
                  },
                  {
                    id: 'invalid-short-id',
                    name: 'Should Be Filtered',
                    artists: [{ name: 'Bad' }],
                    album: { images: [{ url: 'http://insecure.example/x.png' }] },
                  },
                ],
              },
            }),
            { status: 200, headers: { 'content-type': 'application/json' } },
          ),
        );
      });

      ctx = await buildTestContext({
        envOverrides: {
          SPOTIFY_CLIENT_ID: 'client-id-test',
          SPOTIFY_CLIENT_SECRET: 'client-secret-test',
        },
        spotifyFetch: mockFetch,
      });

      const auth = await createUserAndLogin(ctx, {
        email: 'music@example.com',
        displayName: 'Music Lover',
        password: 'VeryStrongPassword123!',
      });
      cookieHeader = auth.cookieHeader;
    });

    afterAll(async () => {
      await ctx.close();
    });

    it('caches OAuth token across searches and validates returned tracks', async () => {
      const res1 = await ctx.app.inject({
        method: 'GET',
        url: '/api/v1/spotify/search?q=romantic&limit=5',
        headers: { cookie: cookieHeader },
      });
      const res2 = await ctx.app.inject({
        method: 'GET',
        url: '/api/v1/spotify/search?q=jazz&limit=5',
        headers: { cookie: cookieHeader },
      });

      expect(res1.statusCode).toBe(200);
      expect(res2.statusCode).toBe(200);

      const items = res1.json<{ items: Array<{ trackId: string; title: string }> }>().items;
      expect(items).toHaveLength(1);
      expect(items[0]?.trackId).toBe('4uLU6hMCjMI75M1A2tKUQC');

      const tokenCalls = mockFetch.mock.calls.filter(([u]) => {
        const str = typeof u === 'string' ? u : u instanceof URL ? u.toString() : u.url;
        return str.startsWith('https://accounts.spotify.com/api/token');
      });
      expect(tokenCalls).toHaveLength(1);
    });

    it('rejects NoSQLi operator keys in search query', async () => {
      const res = await ctx.app.inject({
        method: 'GET',
        url: '/api/v1/spotify/search?q[$ne]=a',
        headers: { cookie: cookieHeader },
      });
      expect(res.statusCode).toBe(400);
      expect(res.json().error.code).toBe('UNSAFE_INPUT');
    });
  });
});
