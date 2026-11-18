#!/usr/bin/env node
/**
 * One-time migration of stored NON-expiring offline access tokens to expiring
 * ones ("Option 2" in Shopify's guide):
 * https://shopify.dev/docs/apps/build/authentication-authorization/migrate-to-expiring-offline-access-tokens
 *
 * Why this is needed: enabling `future.expiringOfflineAccessTokens` only
 * affects NEW token exchanges. A store that installed earlier keeps its old,
 * never-expiring token in the Session table, and the library keeps using it
 * because a token without an expiry always counts as "active".
 *
 * For each offline session without a refresh token, this script exchanges the
 * old token for an expiring access token + refresh token and saves the pair.
 * Shopify invalidates the old token once it is exchanged.
 *
 * Safe to re-run:
 *   - Already-migrated sessions (refreshToken set) are skipped.
 *   - If a run dies after Shopify answered but before the DB write, the old
 *     token is still in the DB. Re-running within 7 days returns the SAME
 *     token pair (Shopify's documented recovery window).
 *
 * Usage (from shopify-public-app/retner-smart-push):
 *   SHOPIFY_API_KEY=<client id> SHOPIFY_API_SECRET=<client secret> \
 *     npm run migrate:expiring-tokens -- --dry-run
 *   SHOPIFY_API_KEY=<client id> SHOPIFY_API_SECRET=<client secret> \
 *     npm run migrate:expiring-tokens
 *
 * DATABASE_URL is read from the environment or from .env by Prisma.
 * Use the "Retner SmartPush Live" app's credentials, the same ones the
 * production deployment uses.
 */
import "@shopify/shopify-api/adapters/node";
import {
  ApiVersion,
  HttpResponseError,
  LogSeverity,
  shopifyApi,
} from "@shopify/shopify-api";
import { PrismaSessionStorage } from "@shopify/shopify-app-session-storage-prisma";
import { PrismaClient } from "@prisma/client";

const DRY_RUN = process.argv.includes("--dry-run");

const apiKey = process.env.SHOPIFY_API_KEY;
const apiSecretKey = process.env.SHOPIFY_API_SECRET;

if (!DRY_RUN && (!apiKey || !apiSecretKey)) {
  console.error(
    "SHOPIFY_API_KEY and SHOPIFY_API_SECRET must be set (Retner SmartPush Live app credentials).",
  );
  process.exit(1);
}

const prisma = new PrismaClient();
const storage = new PrismaSessionStorage(prisma);

const shopify = DRY_RUN
  ? null
  : shopifyApi({
      apiKey,
      apiSecretKey,
      // Only used to satisfy config validation; the migration call doesn't use it.
      hostName: new URL(
        process.env.SHOPIFY_APP_URL || "https://retner-smart-push.vercel.app",
      ).host,
      apiVersion: ApiVersion.January25,
      isEmbeddedApp: true,
      logger: { level: LogSeverity.Warning },
    });

async function loadLegacySessions() {
  try {
    return await prisma.session.findMany({
      where: { isOnline: false, refreshToken: null, NOT: { accessToken: "" } },
      select: { id: true, shop: true, accessToken: true },
      orderBy: { shop: "asc" },
    });
  } catch (error) {
    // P2022: column does not exist -> the SQL migration hasn't been applied yet.
    if (error?.code === "P2022") {
      console.error(
        'The "Session" table has no refreshToken column yet. Run `npm run db:add-refresh-token-columns` first.',
      );
      process.exit(1);
    }
    throw error;
  }
}

function describeError(error) {
  if (error instanceof HttpResponseError) {
    const body = error.response?.body;
    const code = typeof body === "object" && body ? body.error : undefined;
    return { status: error.response?.code, code, message: error.message };
  }
  return { status: undefined, code: undefined, message: error?.message || String(error) };
}

async function main() {
  const sessions = await loadLegacySessions();
  const alreadyMigrated = await prisma.session.count({
    where: { isOnline: false, NOT: { refreshToken: null } },
  });

  console.log(
    `${sessions.length} offline session(s) still on non-expiring tokens; ${alreadyMigrated} already expiring.`,
  );

  if (DRY_RUN) {
    for (const s of sessions) console.log(`  would migrate  ${s.shop}`);
    console.log("Dry run: nothing was changed.");
    return 0;
  }

  const migrated = [];
  const needsReauth = [];
  const failed = [];

  // One store at a time, as Shopify recommends for token operations.
  for (const row of sessions) {
    try {
      const { session } = await shopify.auth.migrateToExpiringToken({
        shop: row.shop,
        nonExpiringOfflineAccessToken: row.accessToken,
      });

      if (session.id !== row.id) {
        // The library always keys offline sessions as offline_<shop>. A row with
        // another id would be orphaned; flag it rather than guess.
        console.warn(`  ! ${row.shop}: stored id "${row.id}" differs from "${session.id}"`);
      }

      const stored = await storage.storeSession(session);
      if (!stored) throw new Error("storeSession returned false");

      migrated.push(row.shop);
      console.log(
        `  ✓ ${row.shop}  (access token expires ${session.expires?.toISOString()}, refresh token ${session.refreshTokenExpires?.toISOString()})`,
      );
    } catch (error) {
      const { status, code, message } = describeError(error);
      if (status === 400 && code === "invalid_subject_token") {
        // Token is revoked/unknown (typically: store uninstalled and the
        // uninstall webhook was missed). Nothing to migrate. If the store is
        // still installed, the next time the merchant opens the app the
        // library gets a fresh expiring token via token exchange.
        needsReauth.push(row.shop);
        console.log(`  - ${row.shop}  skipped: token no longer valid (invalid_subject_token)`);
      } else {
        failed.push(row.shop);
        console.error(`  ✗ ${row.shop}  failed: ${status ?? ""} ${code ?? ""} ${message}`);
      }
    }
  }

  console.log("");
  console.log(`Migrated:            ${migrated.length}`);
  console.log(`Token invalid/skip:  ${needsReauth.length}${needsReauth.length ? `  (${needsReauth.join(", ")})` : ""}`);
  console.log(`Failed (re-run):     ${failed.length}${failed.length ? `  (${failed.join(", ")})` : ""}`);

  return failed.length ? 1 : 0;
}

main()
  .then((code) => {
    process.exitCode = code;
  })
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
