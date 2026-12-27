import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { TestContext } from './helpers.js';
import { buildTestContext, createUserAndLogin } from './helpers.js';

describe('NoSQL injection protection', () => {
  let ctx: TestContext;
  let cookieHeader: string;
  let csrfToken: string;

  beforeAll(async () => {
    ctx = await buildTestContext({ seed: true });
    const auth = await createUserAndLogin(ctx, {
      email: 'safe@example.com',
      displayName: 'Safe User',
      password: 'VeryStrongPassword123!',
    });
    cookieHeader = auth.cookieHeader;
    csrfToken = auth.csrfToken;
  });

  afterAll(async () => {
    await ctx.close();
  });

  it('rejects MongoDB operator payloads on login', async () => {
    const res = await ctx.app.inject({
      method: 'POST',
      url: '/api/v1/auth/login',
      payload: {
        email: { $ne: null },
        password: { $ne: null },
      },
    });
    expect(res.statusCode).toBe(400);
    expect(res.json().error.code).toBe('UNSAFE_INPUT');
  });

  it('rejects nested $where and dotted keys on gift creation', async () => {
    const res = await ctx.app.inject({
      method: 'POST',
      url: '/api/v1/gifts',
      headers: {
        cookie: cookieHeader,
        'x-csrf-token': csrfToken,
      },
      payload: {
        title: 'Test',
        bouquet: {
          items: [{ $gt: '' }],
        },
      },
    });
    expect(res.statusCode).toBe(400);
    expect(res.json().error.code).toBe('UNSAFE_INPUT');

    const dottedRes = await ctx.app.inject({
      method: 'POST',
      url: '/api/v1/gifts',
      headers: {
        cookie: cookieHeader,
        'x-csrf-token': csrfToken,
      },
      payload: {
        'ownerId.override': 'evil',
      },
    });
    expect(dottedRes.statusCode).toBe(400);
    expect(dottedRes.json().error.code).toBe('UNSAFE_INPUT');
  });

  it('rejects operator keys in query parameters', async () => {
    const res = await ctx.app.inject({
      method: 'GET',
      url: '/api/v1/catalog/assets?kind[$ne]=palette',
    });
    expect(res.statusCode).toBe(400);
    expect(res.json().error.code).toBe('UNSAFE_INPUT');
  });
});
