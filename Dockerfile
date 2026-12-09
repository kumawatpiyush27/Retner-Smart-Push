# Retner SmartPush - Shopify app (Remix + Vite), self-hosted image.
#
# Build:  docker build --build-arg DB_BACKEND=postgres -t retner-smart-push .
#         (DB_BACKEND=mongo generates the Prisma client from prisma/schema.mongo.prisma)
# Run:    see docker-compose.yml; runtime config comes from environment variables.

ARG NODE_VERSION=22

# ---------------------------------------------------------------- build
FROM node:${NODE_VERSION}-alpine AS build
RUN apk add --no-cache openssl
WORKDIR /app

ARG DB_BACKEND=postgres
ENV DB_BACKEND=${DB_BACKEND}

# Manifests first so the dependency layer is cached. The extensions/* workspace
# manifest is needed by `npm ci`, and the postinstall hook runs
# scripts/prisma-generate.mjs against prisma/*.prisma.
COPY package.json package-lock.json .npmrc ./
COPY extensions/retner-pixel/package.json extensions/retner-pixel/package.json
COPY scripts/prisma-generate.mjs scripts/prisma-generate.mjs
COPY prisma prisma

# Dev dependencies are needed here: `remix vite:build` needs vite.
RUN npm ci && npm cache clean --force

COPY . .
RUN npm run build

# ---------------------------------------------------------------- runtime
FROM node:${NODE_VERSION}-alpine AS runtime
RUN apk add --no-cache openssl
WORKDIR /app

ARG DB_BACKEND=postgres
ENV NODE_ENV=production \
    DB_BACKEND=${DB_BACKEND} \
    PORT=3000

COPY package.json package-lock.json .npmrc ./
COPY extensions/retner-pixel/package.json extensions/retner-pixel/package.json
COPY scripts scripts
COPY prisma prisma

# Production dependencies only, then generate the Prisma client for DB_BACKEND.
RUN npm ci --omit=dev --ignore-scripts \
 && node scripts/prisma-generate.mjs \
 && npm cache clean --force

COPY --from=build /app/build ./build

USER node
EXPOSE 3000

HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD wget -q -O /dev/null "http://127.0.0.1:${PORT}/privacy" || exit 1

# No `prisma db push` on start: the database is shared with the Retner backend
# and holds tables that are not in prisma/schema.prisma; a push would drop them.
CMD ["node_modules/.bin/remix-serve", "./build/server/index.js"]
