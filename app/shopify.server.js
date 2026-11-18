import "@shopify/shopify-app-remix/adapters/node";
import {
  ApiVersion,
  AppDistribution,
  shopifyApp,
} from "@shopify/shopify-app-remix/server";
import { PrismaSessionStorage } from "@shopify/shopify-app-session-storage-prisma";
import prisma from "./db.server";

const shopify = shopifyApp({
  apiKey: process.env.SHOPIFY_API_KEY,
  apiSecretKey: process.env.SHOPIFY_API_SECRET || "",
  apiVersion: ApiVersion.January25,
  // Required scopes are managed by Shopify from shopify.app.toml (currently
  // none). Keep this in sync with the toml: it is sent as `scope` when we ask
  // a merchant for optional scopes (e.g. order detection), so a stale env value
  // would make merchants grant permissions the app does not need.
  scopes: [],
  appUrl: process.env.SHOPIFY_APP_URL || "",
  authPathPrefix: "/auth",
  sessionStorage: new PrismaSessionStorage(prisma),
  distribution: AppDistribution.AppStore,
  future: {
    unstable_newEmbeddedAuthStrategy: true,
    // Shopify requires expiring offline tokens for public apps (new installs
    // blocked from 2027-01-01, non-expiring tokens rejected from 2027-04-01).
    // New token exchanges request `expiring=1`; the library stores the refresh
    // token and refreshes automatically. Stores installed before this change
    // are migrated once with `npm run migrate:expiring-tokens`.
    expiringOfflineAccessTokens: true,
  },
});

export default shopify;
export const apiVersion = ApiVersion.January25;
export const addDocumentResponseHeaders = shopify.addDocumentResponseHeaders;
export const authenticate = shopify.authenticate;
export const unauthenticated = shopify.unauthenticated;
export const login = shopify.login;
export const registerWebhooks = shopify.registerWebhooks;
export const sessionStorage = shopify.sessionStorage;
