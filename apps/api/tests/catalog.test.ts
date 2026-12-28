import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { seedCatalog } from '../src/scripts/seed-catalog.js';
import type { TestContext } from './helpers.js';
import { buildTestContext, createUserAndLogin } from './helpers.js';

describe('Dynamic catalog management', () => {
  let ctx: TestContext;
  let cookieHeader: string;
  let csrfToken: string;

  beforeAll(async () => {
    ctx = await buildTestContext({ seed: true });
    const auth = await createUserAndLogin(ctx, {
      email: 'florist@example.com',
      displayName: 'Florist',
      password: 'VeryStrongPassword123!',
    });
    cookieHeader = auth.cookieHeader;
    csrfToken = auth.csrfToken;
  });

  afterAll(async () => {
    await ctx.close();
  });

  it('seeds catalog idempotently without creating duplicates', async () => {
    const beforeFlowers = await ctx.db.catalogFlowers.countDocuments();
    const beforeAssets = await ctx.db.catalogAssets.countDocuments();

    await seedCatalog(ctx.db);

    const afterFlowers = await ctx.db.catalogFlowers.countDocuments();
    const afterAssets = await ctx.db.catalogAssets.countDocuments();

    expect(afterFlowers).toBe(beforeFlowers);
    expect(afterAssets).toBe(beforeAssets);
    expect(afterFlowers).toBe(16);
  });

  it('allows creating a new parametric flower dynamically via API', async () => {
    const createRes = await ctx.app.inject({
      method: 'POST',
      url: '/api/v1/catalog/flowers',
      headers: {
        cookie: cookieHeader,
        'x-csrf-token': csrfToken,
      },
      payload: {
        slug: 'camellia-japonica',
        displayName: 'Camélia Imperial',
        botanicalName: 'Camellia japonica',
        meaning: 'Admiração serena, perfeição e carinho constante.',
        geometrySpec: {
          botanicalForm: 'rosette',
          petalLayers: 6,
          petalsPerLayer: 8,
          radialHarmonic: 6,
          cupCurvature: 1.05,
          spiralTwist: 0.4,
          bloomSpread: 1.15,
          centerStyle: 'spiral',
          centerRadiusRatio: 0.14,
          stemCurvature: 0.1,
          stemHeight: 1.5,
          leafPairs: 2,
          leafShape: 'oval',
          hasThorns: false,
          headCount: 1,
        },
        defaultPaletteSlugs: ['blush-pink', 'moonlight-white'],
        tags: ['romantic', 'bouquet'],
        active: true,
      },
    });
    expect(createRes.statusCode).toBe(201);

    const listRes = await ctx.app.inject({ method: 'GET', url: '/api/v1/catalog/flowers' });
    expect(listRes.statusCode).toBe(200);
    const items = listRes.json<{ items: Array<{ slug: string }> }>().items;
    expect(items.some((item) => item.slug === 'camellia-japonica')).toBe(true);
  });

  it('filters assets by kind dynamically', async () => {
    const res = await ctx.app.inject({
      method: 'GET',
      url: '/api/v1/catalog/assets?kind=palette',
    });
    expect(res.statusCode).toBe(200);
    const items = res.json<{ items: Array<{ kind: string }> }>().items;
    expect(items.length).toBe(9);
    expect(items.every((item) => item.kind === 'palette')).toBe(true);
  });
});
