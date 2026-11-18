-- Adds storage for expiring offline access tokens (refresh token + its expiry).
--
-- Additive, nullable and idempotent: safe to run more than once and safe for
-- the currently deployed code, so apply it BEFORE deploying the new build.
--
-- Run with:  npm run db:add-refresh-token-columns
--
-- Do not use `prisma db push` / `prisma migrate dev` on this database instead:
-- it is shared with the Retner backend (stores, subscriptions, ...) and Prisma
-- would try to drop every table that is not in prisma/schema.prisma.

ALTER TABLE "Session" ADD COLUMN IF NOT EXISTS "refreshToken" TEXT;
ALTER TABLE "Session" ADD COLUMN IF NOT EXISTS "refreshTokenExpires" TIMESTAMP(3);
