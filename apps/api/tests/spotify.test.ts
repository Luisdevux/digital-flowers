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

        if (url.startsWith('https://itunes.apple.com/search')) {
          return Promise.resolve(
            new Response(
              JSON.stringify({
                results: [
                  {
                    trackName: 'Never Gonna Give You Up',
                    artistName: 'Rick Astley',
                    previewUrl: 'https://audio-ssl.itunes.apple.com/itunes-assets/preview-rick.m4a',
                    trackTimeMillis: 213000,
                  },
                ],
              }),
              { status: 200, headers: { 'content-type': 'application/json' } },
            ),
          );
        }

        if (url.startsWith('https://api.spotify.com/v1/tracks/')) {
          return Promise.resolve(
            new Response(
              JSON.stringify({
                id: '4uLU6hMCjMI75M1A2tKUQC',
                name: 'Never Gonna Give You Up',
                duration_ms: 213000,
                artists: [{ name: 'Rick Astley' }],
                album: { images: [{ url: 'https://i.scdn.co/image/validcover' }] },
              }),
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
                    duration_ms: 213000,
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

      const items = res1.json<{
        items: Array<{ trackId: string; title: string; previewUrl?: string; durationSeconds?: number }>;
      }>().items;
      expect(items).toHaveLength(1);
      expect(items[0]?.trackId).toBe('4uLU6hMCjMI75M1A2tKUQC');
      expect(items[0]?.previewUrl).toBe(
        'https://audio-ssl.itunes.apple.com/itunes-assets/preview-rick.m4a',
      );
      expect(items[0]?.durationSeconds).toBe(213);

      const tokenCalls = mockFetch.mock.calls.filter(([u]) => {
        const str = typeof u === 'string' ? u : u instanceof URL ? u.toString() : u.url;
        return str.startsWith('https://accounts.spotify.com/api/token');
      });
      expect(tokenCalls).toHaveLength(1);
    });

    it('resolves single Spotify track metadata and preview via /track/:trackId and sets CSP media-src', async () => {
      const res = await ctx.app.inject({
        method: 'GET',
        url: '/api/v1/spotify/track/4uLU6hMCjMI75M1A2tKUQC',
        headers: { cookie: cookieHeader },
      });
      expect(res.statusCode).toBe(200);
      const { track } = res.json<{
        track: { trackId: string; title: string; previewUrl?: string; durationSeconds?: number };
      }>();
      expect(track.trackId).toBe('4uLU6hMCjMI75M1A2tKUQC');
      expect(track.previewUrl).toBe(
        'https://audio-ssl.itunes.apple.com/itunes-assets/preview-rick.m4a',
      );
      expect(track.durationSeconds).toBe(213);

      const csp = String(res.headers['content-security-policy'] ?? '');
      expect(csp).toContain('media-src');
      expect(csp).toContain('https://audio-ssl.itunes.apple.com');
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

    it('rejects sped-up, remix, cover and wrong-artist previews, and prefers exact Spotify embed p.scdn.co audio', async () => {
      const { SpotifyService } = await import('../src/services/spotify.service.js');
      const { createTestEnv } = await import('./helpers.js');
      const env = createTestEnv('mongodb://127.0.0.1:27017/test');

      // Case 1: iTunes returns sped-up, cover, wrong-artist and duration-mismatched candidates -> MUST reject all!
      const badPreviewFetch = vi.fn<typeof fetch>((input) => {
        const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
        if (url.startsWith('https://open.spotify.com/embed/track/')) {
          return Promise.resolve(new Response('<html>no audioPreview here</html>', { status: 200 }));
        }
        if (url.startsWith('https://itunes.apple.com/search')) {
          return Promise.resolve(
            new Response(
              JSON.stringify({
                results: [
                  {
                    trackName: 'Animal (Sped Up)',
                    artistName: 'Dandelion',
                    previewUrl: 'https://audio-ssl.itunes.apple.com/sped-up.m4a',
                    trackTimeMillis: 150000,
                  },
                  {
                    trackName: 'Animal (Remix)',
                    artistName: 'Dandelion',
                    previewUrl: 'https://audio-ssl.itunes.apple.com/remix.m4a',
                    trackTimeMillis: 208000,
                  },
                  {
                    trackName: 'Animal',
                    artistName: 'Neon Trees',
                    previewUrl: 'https://audio-ssl.itunes.apple.com/wrong-artist.m4a',
                    trackTimeMillis: 210000,
                  },
                  {
                    trackName: 'Animal',
                    artistName: 'Dandelion',
                    previewUrl: 'https://audio-ssl.itunes.apple.com/wrong-duration.m4a',
                    trackTimeMillis: 145000,
                  },
                ],
              }),
              { status: 200, headers: { 'content-type': 'application/json' } },
            ),
          );
        }
        return Promise.resolve(new Response(JSON.stringify({ data: [] }), { status: 200 }));
      });

      const svc1 = new SpotifyService(env, badPreviewFetch);
      const unverified = await svc1.enrichMusicPreview({
        provider: 'spotify',
        trackId: '4uLU6hMCjMI75M1A2tKUQC',
        title: 'Animal',
        artist: 'Dandelion',
        durationSeconds: 208,
      });
      expect(unverified.previewUrl).toBeUndefined();

      // Case 2: Spotify official embed provides exact p.scdn.co preview -> MUST prefer exact Spotify track audio!
      const embedFetch = vi.fn<typeof fetch>((input) => {
        const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
        if (url.startsWith('https://open.spotify.com/embed/track/')) {
          return Promise.resolve(
            new Response(
              '{"audioPreview":{"url":"https://p.scdn.co/mp3-preview/exacttrack123456"}}',
              { status: 200 },
            ),
          );
        }
        return Promise.resolve(new Response('{}', { status: 404 }));
      });

      const svc2 = new SpotifyService(env, embedFetch);
      const exactSpotify = await svc2.enrichMusicPreview({
        provider: 'spotify',
        trackId: '4uLU6hMCjMI75M1A2tKUQC',
        title: 'Animal',
        artist: 'Dandelion',
        durationSeconds: 208,
      });
      expect(exactSpotify.previewUrl).toBe('https://p.scdn.co/mp3-preview/exacttrack123456');

      // Case 3: useOfficialEmbedOnly strips/skips external preview
      const officialOnly = await svc2.enrichMusicPreview({
        provider: 'spotify',
        trackId: '4uLU6hMCjMI75M1A2tKUQC',
        title: 'Animal',
        artist: 'Dandelion',
        useOfficialEmbedOnly: true,
        previewUrl: 'https://audio-ssl.itunes.apple.com/old.m4a',
      });
      expect(officialOnly.previewUrl).toBeUndefined();
    });
  });
});
