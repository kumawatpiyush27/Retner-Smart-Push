// Headless storefronts (Hydrogen, Next.js, any custom site).
//
// On an Online Store theme Shopify signs every storefront call through the app
// proxy (/apps/push/*). A headless storefront has no app proxy, so it calls the
// same routes on our own domain with a per-store "storefront key" instead:
//   GET  https://retner-smart-push.vercel.app/config?key=rsk_…
//   POST https://retner-smart-push.vercel.app/subscribe?key=rsk_…   (text/plain body)
// The key is public (it ships in the storefront's JavaScript) just like the
// proxy URL is; what protects the store is the Origin allowlist attached to
// the key and the fact that these routes can only write data about one store.
//
// verifyStorefront() keeps the proxy path exactly as before (a request with a
// `signature` param is checked by verifyAppProxy and never by key), so theme
// stores are untouched.
import crypto from "node:crypto";
import prisma from "./db.server";
import { verifyAppProxy } from "./app-proxy.server";

const KEY_RE = /^rsk_[a-f0-9]{32}$/;
const MAX_ORIGINS = 10;
const CACHE_MS = 60 * 1000;
const TOUCH_MS = 10 * 60 * 1000;

let tableReady = null;
function ensureTable() {
  if (!tableReady) {
    tableReady = prisma
      .$executeRawUnsafe(
        `CREATE TABLE IF NOT EXISTS push_storefront_keys (
           key          TEXT PRIMARY KEY,
           store_id     TEXT NOT NULL,
           shop         TEXT NOT NULL,
           label        TEXT,
           origins      JSONB NOT NULL DEFAULT '[]'::jsonb,
           created_at   TIMESTAMPTZ NOT NULL DEFAULT NOW(),
           revoked_at   TIMESTAMPTZ,
           last_used_at TIMESTAMPTZ,
           uses         BIGINT NOT NULL DEFAULT 0
         )`
      )
      .then(() => prisma.$executeRawUnsafe(`CREATE INDEX IF NOT EXISTS push_storefront_keys_store ON push_storefront_keys (store_id)`))
      .catch((e) => {
        tableReady = null;
        throw e;
      });
  }
  return tableReady;
}

// "https://Brand.com/path" -> "https://brand.com"; null when not a usable origin.
export function normalizeOrigin(value) {
  if (typeof value !== "string") return null;
  const s = value.trim();
  if (!s) return null;
  let u;
  try {
    u = new URL(/^https?:\/\//i.test(s) ? s : `https://${s}`);
  } catch {
    return null;
  }
  if (u.protocol !== "https:" && !(u.protocol === "http:" && /^(localhost|127\.0\.0\.1)$/.test(u.hostname))) return null;
  if (!u.hostname || u.username || u.password) return null;
  return `${u.protocol}//${u.host}`.toLowerCase();
}

export function parseOrigins(text) {
  const out = [];
  for (const part of String(text || "").split(/[\s,]+/)) {
    const o = normalizeOrigin(part);
    if (o && !out.includes(o)) out.push(o);
  }
  return out.slice(0, MAX_ORIGINS);
}

function rowOut(r) {
  return {
    key: r.key,
    storeId: r.store_id,
    shop: r.shop,
    label: r.label || "",
    origins: Array.isArray(r.origins) ? r.origins : [],
    createdAt: r.created_at ? new Date(r.created_at).toISOString() : null,
    revokedAt: r.revoked_at ? new Date(r.revoked_at).toISOString() : null,
    lastUsedAt: r.last_used_at ? new Date(r.last_used_at).toISOString() : null,
    uses: Number(r.uses || 0),
  };
}

export async function listKeys(storeId) {
  await ensureTable();
  const rows = await prisma.$queryRawUnsafe(
    `SELECT * FROM push_storefront_keys WHERE store_id = $1 ORDER BY revoked_at NULLS FIRST, created_at DESC`,
    storeId
  );
  return rows.map(rowOut);
}

export async function createKey(shop, { origins, label }) {
  await ensureTable();
  const storeId = shop.split(".")[0];
  const key = `rsk_${crypto.randomBytes(16).toString("hex")}`;
  await prisma.$executeRawUnsafe(
    `INSERT INTO push_storefront_keys (key, store_id, shop, label, origins) VALUES ($1, $2, $3, $4, $5::jsonb)`,
    key,
    storeId,
    shop,
    String(label || "").slice(0, 80) || null,
    JSON.stringify(origins || [])
  );
  return key;
}

export async function updateOrigins(storeId, key, origins) {
  await ensureTable();
  await prisma.$executeRawUnsafe(
    `UPDATE push_storefront_keys SET origins = $3::jsonb WHERE key = $1 AND store_id = $2`,
    key,
    storeId,
    JSON.stringify(origins || [])
  );
  cache.delete(key);
}

export async function revokeKey(storeId, key) {
  await ensureTable();
  await prisma.$executeRawUnsafe(
    `UPDATE push_storefront_keys SET revoked_at = NOW() WHERE key = $1 AND store_id = $2 AND revoked_at IS NULL`,
    key,
    storeId
  );
  cache.delete(key);
}

// ---------------------------------------------------------------- lookup
const cache = new Map(); // key -> { row, at }
const touched = new Map(); // key -> last touch time

async function findKey(key) {
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < CACHE_MS) return hit.row;
  await ensureTable();
  const rows = await prisma.$queryRawUnsafe(`SELECT * FROM push_storefront_keys WHERE key = $1`, key);
  const row = rows[0] ? rowOut(rows[0]) : null;
  cache.set(key, { row, at: Date.now() });
  return row;
}

function touch(key) {
  const last = touched.get(key) || 0;
  if (Date.now() - last < TOUCH_MS) return;
  touched.set(key, Date.now());
  prisma
    .$executeRawUnsafe(`UPDATE push_storefront_keys SET last_used_at = NOW(), uses = uses + 1 WHERE key = $1`, key)
    .catch(() => {});
}

export function requestOrigin(request) {
  const origin = request.headers.get("origin");
  if (origin) return normalizeOrigin(origin);
  const referer = request.headers.get("referer");
  if (referer) return normalizeOrigin(referer);
  return null;
}

function selfOrigin(request) {
  return normalizeOrigin(new URL(request.url).origin);
}

// Returns { shop, storeId, headless, origin } for a valid request, otherwise null.
// - proxy request (has `signature`): exactly verifyAppProxy, headless = false
// - headless request: key from `X-Retner-Key` or `?key=`, Origin (or Referer)
//   must be on the key's allowlist. `allowSelf` additionally accepts
//   navigations on our own domain (the hosted withdraw page) where the browser
//   sends no cross-site Origin.
export async function verifyStorefront(request, { allowSelf = false } = {}) {
  const url = new URL(request.url);
  if (url.searchParams.has("signature")) {
    const proxy = verifyAppProxy(request);
    return proxy ? { ...proxy, headless: false, origin: null } : null;
  }
  const key = request.headers.get("x-retner-key") || url.searchParams.get("key") || "";
  if (!KEY_RE.test(key)) return null;
  const row = await findKey(key);
  if (!row || row.revokedAt) return null;

  const origin = requestOrigin(request);
  const self = selfOrigin(request);
  const ok = (origin && row.origins.includes(origin)) || (allowSelf && (!origin || origin === self));
  if (!ok) return null;
  touch(key);
  return { shop: row.shop, storeId: row.storeId, headless: true, origin: origin && row.origins.includes(origin) ? origin : null, key };
}

// Adds CORS headers for headless callers; proxy responses are returned as-is.
export function cors(ctx, response) {
  if (!ctx || !ctx.headless || !ctx.origin) return response;
  const h = response.headers;
  h.set("Access-Control-Allow-Origin", ctx.origin);
  h.append("Vary", "Origin");
  h.set("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
  h.set("Access-Control-Allow-Headers", "Content-Type, X-Retner-Key");
  h.set("Access-Control-Expose-Headers", "Content-Type");
  return response;
}

// Answers a CORS preflight. The embed sends text/plain bodies with the key in the
// query string so browsers normally skip the preflight; this is the fallback for
// callers that send JSON or the X-Retner-Key header.
export async function preflight(request) {
  const origin = requestOrigin(request);
  if (!origin) return new Response(null, { status: 403 });
  let allowed = false;
  try {
    await ensureTable();
    const rows = await prisma.$queryRawUnsafe(
      `SELECT 1 AS ok FROM push_storefront_keys WHERE revoked_at IS NULL AND origins @> $1::jsonb LIMIT 1`,
      JSON.stringify([origin])
    );
    allowed = rows.length > 0;
  } catch (e) {
    console.error("Preflight lookup error:", e.message);
  }
  if (!allowed) return new Response(null, { status: 403 });
  return new Response(null, {
    status: 204,
    headers: {
      "Access-Control-Allow-Origin": origin,
      Vary: "Origin",
      "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
      "Access-Control-Allow-Headers": "Content-Type, X-Retner-Key",
      "Access-Control-Max-Age": "86400",
    },
  });
}

// For routes that only have a loader: answer OPTIONS, refuse everything else.
export const preflightAction = async ({ request }) => {
  if (request.method === "OPTIONS") return preflight(request);
  return new Response("Method not allowed", { status: 405 });
};
