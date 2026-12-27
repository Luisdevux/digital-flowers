import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { TestContext } from './helpers.js';
import { buildTestContext, createUserAndLogin, validGiftPayload } from './helpers.js';

describe('Gifts CRUD, IDOR isolation, and public passcode unlock', () => {
  let ctx: TestContext;
  let userA: { cookieHeader: string; csrfToken: string };
  let userB: { cookieHeader: string; csrfToken: string };

  beforeAll(async () => {
    ctx = await buildTestContext({
      seed: true,
      envOverrides: { RATE_LIMIT_MAX_UNLOCK: '20' },
    });
    userA = await createUserAndLogin(ctx, {
      email: 'alice@example.com',
      displayName: 'Alice',
      password: 'AliceStrongPassword123!',
    });
    userB = await createUserAndLogin(ctx, {
      email: 'bob@example.com',
      displayName: 'Bob',
      password: 'BobStrongPassword123!',
    });
  });

  afterAll(async () => {
    await ctx.close();
  });

  it('rejects gifts referencing unknown catalog flowers', async () => {
    const res = await ctx.app.inject({
      method: 'POST',
      url: '/api/v1/gifts',
      headers: {
        cookie: userA.cookieHeader,
        'x-csrf-token': userA.csrfToken,
      },
      payload: validGiftPayload({
        bouquet: {
          items: [{ flowerSlug: 'non-existent-flower', quantity: 1, paletteSlug: 'velvet-crimson' }],
          arrangement: 'single-stem',
          wrapSlug: 'translucent-veil',
          ribbonSlug: 'cream-satin',
        },
      }),
    });
    expect(res.statusCode).toBe(400);
    expect(res.json().error.code).toBe('VALIDATION_ERROR');
  });

  it('enforces strict owner isolation (prevents IDOR)', async () => {
    const createRes = await ctx.app.inject({
      method: 'POST',
      url: '/api/v1/gifts',
      headers: {
        cookie: userA.cookieHeader,
        'x-csrf-token': userA.csrfToken,
      },
      payload: validGiftPayload(),
    });
    expect(createRes.statusCode).toBe(201);
    const giftId = createRes.json<{ id: string }>().id;

    // User B tries GET, PUT, DELETE, PUBLISH on User A's gift
    const getRes = await ctx.app.inject({
      method: 'GET',
      url: `/api/v1/gifts/${giftId}`,
      headers: { cookie: userB.cookieHeader },
    });
    expect(getRes.statusCode).toBe(404);

    const putRes = await ctx.app.inject({
      method: 'PUT',
      url: `/api/v1/gifts/${giftId}`,
      headers: { cookie: userB.cookieHeader, 'x-csrf-token': userB.csrfToken },
      payload: { title: 'Hijacked' },
    });
    expect(putRes.statusCode).toBe(404);

    const publishRes = await ctx.app.inject({
      method: 'POST',
      url: `/api/v1/gifts/${giftId}/publish`,
      headers: { cookie: userB.cookieHeader, 'x-csrf-token': userB.csrfToken },
    });
    expect(publishRes.statusCode).toBe(404);

    const deleteRes = await ctx.app.inject({
      method: 'DELETE',
      url: `/api/v1/gifts/${giftId}`,
      headers: { cookie: userB.cookieHeader, 'x-csrf-token': userB.csrfToken },
    });
    expect(deleteRes.statusCode).toBe(404);

    // User A still owns it and can publish
    const ownerPublish = await ctx.app.inject({
      method: 'POST',
      url: `/api/v1/gifts/${giftId}/publish`,
      headers: { cookie: userA.cookieHeader, 'x-csrf-token': userA.csrfToken },
    });
    expect(ownerPublish.statusCode).toBe(200);
    const shareToken = ownerPublish.json<{ shareToken: string }>().shareToken;
    expect(shareToken.length).toBeGreaterThanOrEqual(32);

    // Public read returns sanitized DTO without internal fields
    const publicRes = await ctx.app.inject({
      method: 'GET',
      url: `/api/v1/public/gifts/${shareToken}`,
    });
    expect(publicRes.statusCode).toBe(200);
    const publicBody = publicRes.json<Record<string, unknown>>();
    expect(publicBody['locked']).toBe(false);
    expect(publicBody['ownerId']).toBeUndefined();
    expect(publicBody['passcodeHash']).toBeUndefined();
    expect(publicBody['shareTokenHash']).toBeUndefined();
    expect(publicBody['shareToken']).toBeUndefined();

    // Open metric incremented
    const refreshed = await ctx.app.inject({
      method: 'GET',
      url: `/api/v1/gifts/${giftId}`,
      headers: { cookie: userA.cookieHeader },
    });
    expect(refreshed.json().metrics.openedCount).toBe(1);
  });

  it('protects passcode gifts, unlocks with correct secret, and locks after maxAttempts', async () => {
    const createRes = await ctx.app.inject({
      method: 'POST',
      url: '/api/v1/gifts',
      headers: {
        cookie: userA.cookieHeader,
        'x-csrf-token': userA.csrfToken,
      },
      payload: validGiftPayload({
        accessControl: {
          mode: 'passcode',
          promptQuestion: 'Onde foi nosso primeiro encontro?',
          passcode: 'cafeteria',
          maxAttempts: 3,
        },
      }),
    });
    expect(createRes.statusCode).toBe(201);
    const giftId = createRes.json<{ id: string }>().id;

    const pubRes = await ctx.app.inject({
      method: 'POST',
      url: `/api/v1/gifts/${giftId}/publish`,
      headers: { cookie: userA.cookieHeader, 'x-csrf-token': userA.csrfToken },
    });
    const shareToken = pubRes.json<{ shareToken: string }>().shareToken;

    // Locked GET does not leak bouquet or letter
    const lockedRes = await ctx.app.inject({
      method: 'GET',
      url: `/api/v1/public/gifts/${shareToken}`,
    });
    expect(lockedRes.statusCode).toBe(200);
    const lockedBody = lockedRes.json<Record<string, unknown>>();
    expect(lockedBody).toEqual({
      locked: true,
      title: 'Buquê de Aniversário',
      promptQuestion: 'Onde foi nosso primeiro encontro?',
    });
    expect(lockedBody['bouquet']).toBeUndefined();
    expect(lockedBody['letter']).toBeUndefined();

    // Wrong passcode -> 401
    const wrong1 = await ctx.app.inject({
      method: 'POST',
      url: `/api/v1/public/gifts/${shareToken}/unlock`,
      payload: { passcode: 'errado' },
    });
    expect(wrong1.statusCode).toBe(401);

    // Correct passcode -> 200 unlocked & sanitized
    const unlockOk = await ctx.app.inject({
      method: 'POST',
      url: `/api/v1/public/gifts/${shareToken}/unlock`,
      payload: { passcode: 'cafeteria' },
    });
    expect(unlockOk.statusCode).toBe(200);
    expect(unlockOk.json().locked).toBe(false);
    expect(unlockOk.json().bouquet).toBeDefined();
    expect(unlockOk.json().ownerId).toBeUndefined();
    expect(unlockOk.json().passcodeHash).toBeUndefined();

    // Exhaust maxAttempts (3 wrong tries) -> 429 lockout
    const w1 = await ctx.app.inject({
      method: 'POST',
      url: `/api/v1/public/gifts/${shareToken}/unlock`,
      payload: { passcode: 'nope1' },
    });
    const w2 = await ctx.app.inject({
      method: 'POST',
      url: `/api/v1/public/gifts/${shareToken}/unlock`,
      payload: { passcode: 'nope2' },
    });
    const w3 = await ctx.app.inject({
      method: 'POST',
      url: `/api/v1/public/gifts/${shareToken}/unlock`,
      payload: { passcode: 'nope3' },
    });
    expect(w1.statusCode).toBe(401);
    expect(w2.statusCode).toBe(401);
    expect(w3.statusCode).toBe(429);

    // Even right passcode is blocked during lockout
    const duringLock = await ctx.app.inject({
      method: 'POST',
      url: `/api/v1/public/gifts/${shareToken}/unlock`,
      payload: { passcode: 'cafeteria' },
    });
    expect(duringLock.statusCode).toBe(429);
  });
});
