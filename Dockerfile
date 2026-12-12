# syntax=docker/dockerfile:1
# Retner SmartPush - Shopify app (Remix + Vite), self-hosted image.
#
# Build:  docker build -t retner-smart-push .   (production: MongoDB Atlas)
#         Prisma client comes from prisma/schema.mongo.prisma; pass
#         --build-arg DB_BACKEND=postgres only for the old Postgres setup.
# Run:    see docker-compose.yml; runtime config comes from environment variables.
#
# Build speed:
# - npm downloads live in a BuildKit cache mount (/root/.npm) that survives
#   between builds, so a changed lockfile only downloads what changed.
# - Dependencies are installed ONCE (build stage), pruned to production, and
#   copied into the runtime image; no second `npm ci`.
# - The install layer depends only on package*.json, so edits to code or to
#   prisma/ don't trigger a reinstall.

ARG NODE_VERSION=22

# ---------------------------------------------------------------- build
FROM node:${NODE_VERSION}-alpine AS build
RUN apk add --no-cache openssl
WORKDIR /app

ARG DB_BACKEND=mongo
ENV DB_BACKEND=${DB_BACKEND}

# Manifests only (the extensions/* workspace manifest is needed by `npm ci`).
COPY package.json package-lock.json .npmrc ./
COPY extensions/retner-pixel/package.json extensions/retner-pixel/package.json

# Dev dependencies are needed here: `remix vite:build` needs vite.
# --ignore-scripts skips the postinstall (prisma generate), run separately below.
RUN --mount=type=cache,target=/root/.npm \
    npm ci --ignore-scripts --prefer-offline --no-audit --no-fund

# Prisma client for DB_BACKEND (fetches the engines the skipped scripts would have).
COPY scripts/prisma-generate.mjs scripts/prisma-generate.mjs
COPY prisma prisma
RUN node scripts/prisma-generate.mjs

COPY . .
RUN npm run build

# Drop dev dependencies, then regenerate the Prisma client so it is certainly
# present in the pruned node_modules (takes a few seconds).
RUN npm prune --omit=dev --ignore-scripts --no-audit --no-fund \
 && node scripts/prisma-generate.mjs

# ---------------------------------------------------------------- runtime
FROM node:${NODE_VERSION}-alpine AS runtime
RUN apk add --no-cache openssl
WORKDIR /app

ARG DB_BACKEND=mongo
ENV NODE_ENV=production \
    DB_BACKEND=${DB_BACKEND} \
    PORT=3000

COPY package.json package-lock.json .npmrc ./
COPY scripts scripts
COPY prisma prisma
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/build ./build

USER node
EXPOSE 3000

HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD wget -q -O /dev/null "http://127.0.0.1:${PORT}/privacy" || exit 1

# No `prisma db push` on start: the database is shared with the Retner backend
# and holds tables that are not in prisma/schema.prisma; a push would drop them.
CMD ["node_modules/.bin/remix-serve", "./build/server/index.js"]
