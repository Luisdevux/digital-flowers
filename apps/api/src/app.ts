import fs from 'node:fs';
import path from 'node:path';
import fastifyCookie from '@fastify/cookie';
import fastifyCors from '@fastify/cors';
import fastifyHelmet from '@fastify/helmet';
import fastifyRateLimit from '@fastify/rate-limit';
import fastifyStatic from '@fastify/static';
import Fastify, { type FastifyInstance } from 'fastify';
import type { AppEnv } from './config/env.js';
import { AuthController } from './controllers/auth.controller.js';
import { CatalogController } from './controllers/catalog.controller.js';
import { GiftController } from './controllers/gift.controller.js';
import { HealthController } from './controllers/health.controller.js';
import { PublicGiftController } from './controllers/public-gift.controller.js';
import { SpotifyController } from './controllers/spotify.controller.js';
import type { MongoDatabase } from './database/mongo.js';
import { createAuthMiddleware } from './middlewares/auth.middleware.js';
import { createCsrfMiddleware } from './middlewares/csrf.middleware.js';
import { errorHandler } from './middlewares/error-handler.middleware.js';
import { nosqlSanitizeHook } from './middlewares/nosql-sanitize.middleware.js';
import { AuditLogRepository } from './repositories/audit-log.repository.js';
import { CatalogRepository } from './repositories/catalog.repository.js';
import { GiftRepository } from './repositories/gift.repository.js';
import { SessionRepository } from './repositories/session.repository.js';
import { UserRepository } from './repositories/user.repository.js';
import { registerAuthRoutes } from './routes/auth.routes.js';
import { registerCatalogRoutes } from './routes/catalog.routes.js';
import { registerGiftRoutes } from './routes/gift.routes.js';
import { registerHealthRoutes } from './routes/health.routes.js';
import { registerPublicGiftRoutes } from './routes/public-gift.routes.js';
import { registerSpotifyRoutes } from './routes/spotify.routes.js';
import { AuthService } from './services/auth.service.js';
import { CatalogService } from './services/catalog.service.js';
import { CryptoService } from './services/crypto.service.js';
import { GiftService } from './services/gift.service.js';
import {
  GoogleOAuthService,
  type GoogleIdTokenVerifier,
} from './services/google-oauth.service.js';
import { SpotifyService } from './services/spotify.service.js';

export interface BuildAppDependencies {
  env: AppEnv;
  db: MongoDatabase;
  spotifyFetch?: typeof fetch;
  googleFetch?: typeof fetch;
  googleIdTokenVerifier?: GoogleIdTokenVerifier;
  webDistDir?: string;
}

export async function buildApp({
  env,
  db,
  spotifyFetch,
  googleFetch,
  googleIdTokenVerifier,
  webDistDir,
}: BuildAppDependencies): Promise<FastifyInstance> {
  const app = Fastify({
    logger: {
      level: env.LOG_LEVEL,
      redact: [
        'req.headers.authorization',
        'req.headers.cookie',
        'req.headers["x-csrf-token"]',
        'res.headers["set-cookie"]',
      ],
    },
    // Confia apenas em proxies locais/rede privada (K3s Traefik/cluster), bloqueando X-Forwarded-For spoofado
    trustProxy: ['loopback', 'uniquelocal'],
    bodyLimit: 256 * 1024, // 256 KiB
  });

  await app.register(fastifyHelmet, {
    contentSecurityPolicy: {
      directives: {
        defaultSrc: ["'self'"],
        baseUri: ["'self'"],
        formAction: ["'self'"],
        frameAncestors: ["'none'"],
        frameSrc: ["'self'", env.SPOTIFY_EMBED_ORIGIN],
        objectSrc: ["'none'"],
        scriptSrc: ["'self'", env.SPOTIFY_EMBED_ORIGIN],
        styleSrc: ["'self'", "'unsafe-inline'", 'https://fonts.googleapis.com'],
        fontSrc: ["'self'", 'https://fonts.gstatic.com', 'data:'],
        imgSrc: ["'self'", 'data:', 'blob:', 'https:'],
        mediaSrc: [
          "'self'",
          'https://audio-ssl.itunes.apple.com',
          'https://*.mzstatic.com',
          'https://p.scdn.co',
          'https://*.dzcdn.net',
        ],
        connectSrc: ["'self'", ...env.CORS_ALLOWED_ORIGINS],
        upgradeInsecureRequests: env.NODE_ENV === 'production' ? [] : null,
      },
    },
    referrerPolicy: { policy: 'strict-origin-when-cross-origin' },
    crossOriginEmbedderPolicy: false,
  });

  // OWASP A02/A05: impede cache de respostas sensíveis da API e mantém assets/SPA otimizados
  app.addHook('onSend', (request, reply, _payload, done) => {
    const pathname = request.url.split('?')[0] ?? '';
    if (pathname.startsWith('/api/')) {
      reply.header('Cache-Control', 'no-store, no-cache, must-revalidate, private');
      reply.header('Pragma', 'no-cache');
    } else if (pathname.startsWith('/assets/')) {
      reply.header(
        'Cache-Control',
        reply.statusCode < 400 ? 'public, max-age=31536000, immutable' : 'no-store',
      );
    } else if (pathname === '/' || pathname === '/index.html') {
      reply.header('Cache-Control', 'no-cache, must-revalidate');
    }
    done();
  });

  await app.register(fastifyCors, {
    origin: env.CORS_ALLOWED_ORIGINS,
    credentials: true,
    methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
    allowedHeaders: ['Content-Type', 'X-CSRF-Token'],
  });

  await app.register(fastifyCookie, {
    secret: env.SESSION_SECRET,
  });

  await app.register(fastifyRateLimit, {
    global: true,
    max: env.RATE_LIMIT_MAX_GLOBAL,
    timeWindow: env.RATE_LIMIT_WINDOW_MS,
  });

  app.addHook('preValidation', nosqlSanitizeHook);
  app.setErrorHandler(errorHandler);

  // Repositories
  const userRepository = new UserRepository(db);
  const sessionRepository = new SessionRepository(db);
  const catalogRepository = new CatalogRepository(db);
  const giftRepository = new GiftRepository(db);
  const auditLogRepository = new AuditLogRepository(db);

  // Services
  const cryptoService = new CryptoService();
  const authService = new AuthService(
    env,
    userRepository,
    sessionRepository,
    auditLogRepository,
    cryptoService,
  );
  const catalogService = new CatalogService(catalogRepository);
  const giftService = new GiftService(
    giftRepository,
    catalogRepository,
    auditLogRepository,
    cryptoService,
  );
  const spotifyService = new SpotifyService(env, spotifyFetch);
  const googleOAuthService = new GoogleOAuthService(
    env,
    cryptoService,
    googleFetch,
    googleIdTokenVerifier,
  );

  // Middlewares
  const requireAuth = createAuthMiddleware(env, authService);
  const requireCsrf = createCsrfMiddleware(env, cryptoService);

  // Controllers
  const healthController = new HealthController(db);
  const authController = new AuthController(
    env,
    authService,
    googleOAuthService,
    cryptoService,
  );
  const catalogController = new CatalogController(catalogService);
  const giftController = new GiftController(giftService);
  const publicGiftController = new PublicGiftController(giftService, spotifyService);
  const spotifyController = new SpotifyController(env, spotifyService);

  // Routes
  registerHealthRoutes(app, healthController);
  registerAuthRoutes(app, env, authController, requireAuth, requireCsrf);
  registerCatalogRoutes(app, catalogController, requireAuth, requireCsrf);
  registerGiftRoutes(app, giftController, requireAuth, requireCsrf);
  registerPublicGiftRoutes(app, env, publicGiftController);
  registerSpotifyRoutes(app, env, spotifyController, requireAuth);

  // Serve a SPA React compilada diretamente pelo Fastify (sem Nginx), seguindo o padrão do painel-vm
  const resolvedWebDist =
    webDistDir ?? path.resolve(import.meta.dirname, '../../web/dist');
  const hasWebDist = fs.existsSync(resolvedWebDist);
  if (hasWebDist) {
    await app.register(fastifyStatic, {
      root: resolvedWebDist,
      prefix: '/',
      wildcard: false,
    });
  }

  app.setNotFoundHandler((request, reply) => {
    const pathname = request.url.split('?')[0] ?? '';
    const isStaticAssetPath =
      pathname.startsWith('/assets/') ||
      /\.(?:js|mjs|css|map|png|jpg|jpeg|svg|ico|webp|woff2?|json|webmanifest|txt)$/i.test(pathname);
    if (
      !hasWebDist ||
      pathname === '/api' ||
      pathname.startsWith('/api/') ||
      isStaticAssetPath ||
      (request.method !== 'GET' && request.method !== 'HEAD')
    ) {
      void reply.code(404).send({
        error: {
          code: 'NOT_FOUND',
          message: 'Endpoint not found',
        },
      });
      return;
    }
    void reply.sendFile('index.html');
  });

  return app;
}
