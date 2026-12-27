import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { TestContext } from './helpers.js';
import { buildTestContext } from './helpers.js';

describe('Health and security headers', () => {
  let ctx: TestContext;

  beforeAll(async () => {
    ctx = await buildTestContext();
  });

  afterAll(async () => {
    await ctx.close();
  });

  it('returns 200 on /healthz with OWASP security headers', async () => {
    const res = await ctx.app.inject({ method: 'GET', url: '/healthz' });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ status: 'ok' });

    const csp = res.headers['content-security-policy'];
    expect(typeof csp).toBe('string');
    expect(csp).toContain("default-src 'self'");
    expect(csp).toContain("script-src 'self' https://open.spotify.com");
    expect(csp).toContain('https://open.spotify.com');
    expect(res.headers['x-content-type-options']).toBe('nosniff');
    expect(res.headers['referrer-policy']).toBe('strict-origin-when-cross-origin');
    expect(res.headers['x-frame-options']).toBe('SAMEORIGIN');
  });

  it('returns 200 on /readyz when MongoDB is connected', async () => {
    const res = await ctx.app.inject({ method: 'GET', url: '/readyz' });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ status: 'ok', database: 'up' });
  });

  it('sets no-store Cache-Control on /api/* and returns 404 JSON on unknown API routes', async () => {
    const res = await ctx.app.inject({ method: 'GET', url: '/api/v1/does-not-exist' });
    expect(res.statusCode).toBe(404);
    expect(res.headers['cache-control']).toBe('no-store, no-cache, must-revalidate, private');
    expect(res.headers['pragma']).toBe('no-cache');
    expect(res.json()).toEqual({
      error: {
        code: 'NOT_FOUND',
        message: 'Endpoint not found',
      },
    });
  });
});
