# Unified multi-stage ARM64 build for Digital Flowers (Fastify API + React SPA, no Nginx)
# Stage 1: Fast native-host JS/TS compilation for all workspaces
FROM --platform=$BUILDPLATFORM node:22-alpine AS builder
WORKDIR /app

COPY package.json package-lock.json ./
COPY packages/domain/package.json ./packages/domain/
COPY packages/engine/package.json ./packages/engine/
COPY apps/api/package.json ./apps/api/
COPY apps/web/package.json ./apps/web/

RUN npm ci --ignore-scripts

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

# Stage 2: Clean production-only dependencies compiled natively for linux/arm64 (argon2 + mongodb@8 hoisted)
FROM node:22-alpine AS prod-deps
WORKDIR /app

RUN apk add --no-cache python3 make g++

COPY package.json package-lock.json ./
COPY packages/domain/package.json ./packages/domain/
COPY packages/engine/package.json ./packages/engine/
COPY apps/api/package.json ./apps/api/
COPY apps/web/package.json ./apps/web/

RUN npm ci --omit=dev --workspace=@digital-flowers/domain --workspace=@digital-flowers/api --include-workspace-root \
  && mkdir -p /app/packages/domain/node_modules /app/apps/api/node_modules

# Stage 3: Minimal non-root runtime image
FROM node:22-alpine AS runner
WORKDIR /app

ENV NODE_ENV=production

RUN addgroup --system --gid 1001 nodejs \
  && adduser --system --uid 1001 dfapp

COPY --from=prod-deps --chown=dfapp:nodejs /app/package.json ./package.json
COPY --from=prod-deps --chown=dfapp:nodejs /app/node_modules ./node_modules
COPY --from=prod-deps --chown=dfapp:nodejs /app/packages/domain/package.json ./packages/domain/package.json
COPY --from=prod-deps --chown=dfapp:nodejs /app/packages/domain/node_modules ./packages/domain/node_modules
COPY --from=prod-deps --chown=dfapp:nodejs /app/apps/api/package.json ./apps/api/package.json
COPY --from=prod-deps --chown=dfapp:nodejs /app/apps/api/node_modules ./apps/api/node_modules
COPY --from=builder --chown=dfapp:nodejs /app/packages/domain/dist ./packages/domain/dist
COPY --from=builder --chown=dfapp:nodejs /app/apps/api/dist ./apps/api/dist
COPY --from=builder --chown=dfapp:nodejs /app/apps/web/dist ./apps/web/dist

# Build-time smoke check: fail fast if any runtime dependency is missing from the final image
RUN node -e "Promise.all([import('mongodb'), import('fastify'), import('@fastify/static'), import('@fastify/helmet'), import('@fastify/cors'), import('@fastify/cookie'), import('@fastify/rate-limit'), import('argon2'), import('zod'), import('@digital-flowers/domain')]).then(() => console.log('RUNTIME_IMPORTS_OK'))"

USER dfapp

EXPOSE 3000

HEALTHCHECK --interval=30s --timeout=5s --start-period=15s --retries=3 \
  CMD wget -qO- http://127.0.0.1:3000/healthz || exit 1

CMD ["node", "apps/api/dist/server.js"]
