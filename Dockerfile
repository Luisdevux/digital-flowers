# Unified multi-stage ARM64 build for Digital Flowers (Fastify API + React SPA, no Nginx)
# All production dependencies are pure JavaScript (node:crypto scrypt instead of native argon2),
# so build, prod-deps, and runtime smoke checks run natively on $BUILDPLATFORM — zero QEMU SIGILL.

# Stage 1: Build all TypeScript & Vite workspaces
FROM --platform=$BUILDPLATFORM node:22-alpine AS builder
WORKDIR /app

COPY package.json package-lock.json ./
COPY packages/domain/package.json ./packages/domain/
COPY packages/engine/package.json ./packages/engine/
COPY apps/api/package.json ./apps/api/
COPY apps/web/package.json ./apps/web/

RUN npm ci

COPY tsconfig.base.json ./
COPY packages ./packages
COPY apps ./apps

ARG VITE_API_BASE_URL=""
ARG VITE_SPOTIFY_EMBED_ORIGIN="https://open.spotify.com"
ARG VITE_CSRF_COOKIE_NAME="df_csrf"

ENV VITE_API_BASE_URL=$VITE_API_BASE_URL
ENV VITE_SPOTIFY_EMBED_ORIGIN=$VITE_SPOTIFY_EMBED_ORIGIN
ENV VITE_CSRF_COOKIE_NAME=$VITE_CSRF_COOKIE_NAME

RUN npm run build

# Stage 2: Clean production-only dependencies + native-host runtime smoke check
FROM --platform=$BUILDPLATFORM node:22-alpine AS prod-deps
WORKDIR /app

COPY package.json package-lock.json ./
COPY packages/domain/package.json ./packages/domain/
COPY packages/engine/package.json ./packages/engine/
COPY apps/api/package.json ./apps/api/
COPY apps/web/package.json ./apps/web/

RUN npm ci --omit=dev --workspace=@digital-flowers/domain --workspace=@digital-flowers/api --include-workspace-root \
  && mkdir -p /app/packages/domain/node_modules /app/apps/api/node_modules

COPY --from=builder /app/packages/domain/dist ./packages/domain/dist
COPY --from=builder /app/apps/api/dist ./apps/api/dist
COPY --from=builder /app/apps/web/dist ./apps/web/dist

# Build-time smoke check from apps/api workspace (where mongodb@8 resides)
RUN cd /app/apps/api && node -e "Promise.all([import('./dist/app.js'), import('mongodb'), import('fastify'), import('@fastify/static'), import('zod'), import('@digital-flowers/domain')]).then(() => console.log('RUNTIME_IMPORTS_OK'))"

# Stage 3: Minimal non-root linux/arm64 runtime image (zero Node steps under QEMU)
FROM node:22-alpine AS runner
WORKDIR /app

ENV NODE_ENV=production

RUN addgroup --system --gid 1001 nodejs \
  && adduser --system --uid 1001 dfapp

COPY --from=prod-deps --chown=dfapp:nodejs /app/package.json ./package.json
COPY --from=prod-deps --chown=dfapp:nodejs /app/node_modules ./node_modules
COPY --from=prod-deps --chown=dfapp:nodejs /app/packages/domain/package.json ./packages/domain/package.json
COPY --from=prod-deps --chown=dfapp:nodejs /app/packages/domain/node_modules ./packages/domain/node_modules
COPY --from=prod-deps --chown=dfapp:nodejs /app/packages/domain/dist ./packages/domain/dist
COPY --from=prod-deps --chown=dfapp:nodejs /app/apps/api/package.json ./apps/api/package.json
COPY --from=prod-deps --chown=dfapp:nodejs /app/apps/api/node_modules ./apps/api/node_modules
COPY --from=prod-deps --chown=dfapp:nodejs /app/apps/api/dist ./apps/api/dist
COPY --from=prod-deps --chown=dfapp:nodejs /app/apps/web/dist ./apps/web/dist

USER dfapp

EXPOSE 3000

HEALTHCHECK --interval=30s --timeout=5s --start-period=15s --retries=3 \
  CMD wget -qO- http://127.0.0.1:3000/healthz || exit 1

CMD ["node", "apps/api/dist/server.js"]
