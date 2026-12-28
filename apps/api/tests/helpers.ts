import type { CreateGiftInput } from '@digital-flowers/domain';
import type { FastifyInstance } from 'fastify';
import { MongoMemoryServer } from 'mongodb-memory-server';
import { buildApp } from '../src/app.js';
import type { AppEnv } from '../src/config/env.js';
import { loadEnv } from '../src/config/env.js';
import { MongoDatabase } from '../src/database/mongo.js';
import { UserRepository } from '../src/repositories/user.repository.js';
import { seedCatalog } from '../src/scripts/seed-catalog.js';
import { CryptoService } from '../src/services/crypto.service.js';
import type { GoogleIdTokenVerifier } from '../src/services/google-oauth.service.js';

export interface TestContext {
  mongod: MongoMemoryServer;
  db: MongoDatabase;
  env: AppEnv;
  app: FastifyInstance;
  close: () => Promise<void>;
}

export function createTestEnv(
  mongoUri: string,
  overrides: Record<string, string> = {},
): AppEnv {
  return loadEnv({
    NODE_ENV: 'test',
    API_HOST: '127.0.0.1',
    API_PORT: '3000',
    LOG_LEVEL: 'silent',
    MONGODB_URI: mongoUri,
    MONGODB_DB_NAME: 'digital_flowers_test',
    SESSION_COOKIE_NAME: 'df_session',
    CSRF_COOKIE_NAME: 'df_csrf',
    SESSION_SECRET: 'test-only-secret-with-more-than-thirty-two-chars-123456',
    SESSION_TTL_HOURS: '24',
    ALLOW_PUBLIC_REGISTRATION: 'false',
    CORS_ALLOWED_ORIGINS: 'http://localhost:5173',
    SPOTIFY_EMBED_ORIGIN: 'https://open.spotify.com',
    RATE_LIMIT_MAX_GLOBAL: '500',
    RATE_LIMIT_WINDOW_MS: '60000',
    RATE_LIMIT_MAX_AUTH: '5',
    RATE_LIMIT_MAX_UNLOCK: '5',
    PUBLIC_APP_URL: 'http://localhost:5173',
    ...overrides,
  });
}

export async function buildTestContext(
  options: {
    seed?: boolean;
    envOverrides?: Record<string, string>;
    spotifyFetch?: typeof fetch;
    googleFetch?: typeof fetch;
    googleIdTokenVerifier?: GoogleIdTokenVerifier;
  } = {},
): Promise<TestContext> {
  const mongod = await MongoMemoryServer.create();
  const uri = mongod.getUri();
  const env = createTestEnv(uri, options.envOverrides);
  const db = new MongoDatabase(env.MONGODB_URI, env.MONGODB_DB_NAME);
  await db.connect();

  if (options.seed === true) {
    await seedCatalog(db);
  }

  const app = await buildApp({
    env,
    db,
    ...(options.spotifyFetch !== undefined ? { spotifyFetch: options.spotifyFetch } : {}),
    ...(options.googleFetch !== undefined ? { googleFetch: options.googleFetch } : {}),
    ...(options.googleIdTokenVerifier !== undefined
      ? { googleIdTokenVerifier: options.googleIdTokenVerifier }
      : {}),
  });

  return {
    mongod,
    db,
    env,
    app,
    close: async () => {
      await app.close();
      await db.disconnect();
      await mongod.stop();
    },
  };
}

export function buildCookieHeader(
  cookies: ReadonlyArray<{ name: string; value: string }>,
): string {
  return cookies
    .filter((cookie) => cookie.value.length > 0)
    .map((cookie) => `${cookie.name}=${cookie.value}`)
    .join('; ');
}

export async function createUserAndLogin(
  ctx: TestContext,
  user: { email: string; displayName: string; password: string },
): Promise<{
  cookieHeader: string;
  csrfToken: string;
  sessionCookie: string;
  userId: string;
}> {
  const userRepository = new UserRepository(ctx.db);
  const cryptoService = new CryptoService();
  const passwordHash = await cryptoService.hashSecret(user.password);
  const created = await userRepository.create({
    email: user.email,
    displayName: user.displayName,
    passwordHash,
    role: 'creator',
  });

  const loginRes = await ctx.app.inject({
    method: 'POST',
    url: '/api/v1/auth/login',
    payload: {
      email: user.email,
      password: user.password,
    },
  });

  if (loginRes.statusCode !== 200) {
    throw new Error(`Expected login 200, got ${loginRes.statusCode}: ${loginRes.body}`);
  }

  const body = loginRes.json<{ csrfToken: string }>();
  const cookieHeader = buildCookieHeader(loginRes.cookies);
  const sessionCookie =
    loginRes.cookies.find((c) => c.name === ctx.env.SESSION_COOKIE_NAME)?.value ?? '';

  return {
    cookieHeader,
    csrfToken: body.csrfToken,
    sessionCookie,
    userId: created._id?.toHexString() ?? '',
  };
}

export function validGiftPayload(overrides: Partial<CreateGiftInput> = {}): CreateGiftInput {
  return {
    title: 'Buquê de Aniversário',
    recipientName: 'Meu Amor',
    sceneTemplateSlug: 'bouquet-with-letter',
    bouquet: {
      items: [
        { flowerSlug: 'classic-rose', quantity: 7, paletteSlug: 'velvet-crimson' },
        { flowerSlug: 'blush-peony', quantity: 3, paletteSlug: 'blush-pink' },
      ],
      arrangement: 'spiral-classic',
      wrapSlug: 'translucent-veil',
      ribbonSlug: 'cream-satin',
      tagText: 'Para você',
    },
    letter: {
      envelopeColor: '#241b1e',
      sealSlug: 'wax-heart',
      openingLine: 'Flores reais murcham. Estas não.',
      pages: ['Se eu pudesse te dar uma coisa, seria te ver pelos meus olhos.'],
      closingLine: 'Para sempre teu.',
      signature: 'Luís',
      typewriterSpeedMs: 42,
    },
    visual: {
      renderMode: 'ascii-3d',
      glyphSetSlug: 'matrix-petal',
      paletteSlug: 'velvet-crimson',
      showLiveCode: true,
      aspectPreset: '9:16',
      particleIntensity: 1.0,
    },
    music: {
      provider: 'spotify',
      trackId: '4uLU6hMCjMI75M1A2tKUQC',
      title: 'Nossa Música',
      artist: 'Artista Exemplo',
    },
    accessControl: { mode: 'link_only' },
    ...overrides,
  };
}
