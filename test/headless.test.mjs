// node --test test/headless.test.mjs
// Storefront-key auth for headless storefronts, with an in-memory stand-in for
// the push_storefront_keys table. The app proxy path must behave exactly as
// before: a request carrying `signature` is never checked by key.
import { test } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";

process.env.SHOPIFY_API_SECRET = "test-secret";
process.env.NODE_ENV = "test";

const prisma = (await import("../app/db.server.js")).default;
const rows = new Map(); // key -> row
const log = [];
prisma.$executeRawUnsafe = async (sql, ...p) => {
  log.push(sql.trim().split(/\s+/).slice(0, 3).join(" "));
  if (sql.includes("INSERT INTO push_storefront_keys")) rows.set(p[0], { key: p[0], store_id: p[1], shop: p[2], label: p[3], origins: JSON.parse(p[4]), created_at: new Date(), revoked_at: null, last_used_at: null, uses: 0 });
  if (sql.includes("SET revoked_at = NOW()")) { const r = rows.get(p[0]); if (r && r.store_id === p[1]) r.revoked_at = new Date(); }
  if (sql.includes("SET origins =")) { const r = rows.get(p[0]); if (r && r.store_id === p[1]) r.origins = JSON.parse(p[2]); }
  return 1;
};
prisma.$queryRawUnsafe = async (sql, ...p) => {
  if (sql.includes("WHERE key = $1")) return rows.has(p[0]) ? [rows.get(p[0])] : [];
  if (sql.includes("origins @>")) { const o = JSON.parse(p[0])[0]; return [...rows.values()].some((r) => !r.revoked_at && r.origins.includes(o)) ? [{ ok: 1 }] : []; }
  if (sql.includes("WHERE store_id = $1")) return [...rows.values()].filter((r) => r.store_id === p[0]);
  return [];
};

const H = await import("../app/headless.server.js");
const { computeProxySignature } = await import("../app/app-proxy.server.js");

const req = (url, { method = "GET", headers = {} } = {}) => new Request(url, { method, headers });

test("normalizeOrigin / parseOrigins", () => {
  assert.equal(H.normalizeOrigin("Brand.com/path?x=1"), "https://brand.com");
  assert.equal(H.normalizeOrigin("https://WWW.Brand.com/"), "https://www.brand.com");
  assert.equal(H.normalizeOrigin("http://localhost:3000"), "http://localhost:3000");
  assert.equal(H.normalizeOrigin("http://brand.com"), null, "plain http only for localhost");
  assert.equal(H.normalizeOrigin("javascript:alert(1)"), null);
  assert.equal(H.normalizeOrigin(""), null);
  assert.deepEqual(H.parseOrigins("https://a.com\nhttps://a.com, b.com https://c.com/x"), ["https://a.com", "https://b.com", "https://c.com"]);
});

test("createKey / listKeys / verifyStorefront by key and origin", async () => {
  const key = await H.createKey("brand.myshopify.com", { origins: ["https://brand.com"], label: "prod" });
  assert.match(key, /^rsk_[a-f0-9]{32}$/);
  const list = await H.listKeys("brand");
  assert.equal(list.length, 1);
  assert.equal(list[0].origins[0], "https://brand.com");

  const ok = await H.verifyStorefront(req(`https://app.test/config?key=${key}`, { headers: { origin: "https://brand.com" } }));
  assert.deepEqual({ shop: ok.shop, storeId: ok.storeId, headless: ok.headless, origin: ok.origin }, { shop: "brand.myshopify.com", storeId: "brand", headless: true, origin: "https://brand.com" });

  const viaHeader = await H.verifyStorefront(req("https://app.test/config", { headers: { origin: "https://brand.com", "x-retner-key": key } }));
  assert.equal(viaHeader.storeId, "brand");

  assert.equal(await H.verifyStorefront(req(`https://app.test/config?key=${key}`, { headers: { origin: "https://evil.com" } })), null, "origin not on allowlist");
  assert.equal(await H.verifyStorefront(req(`https://app.test/config?key=${key}`)), null, "no origin at all");
  assert.equal(await H.verifyStorefront(req("https://app.test/config?key=rsk_deadbeef", { headers: { origin: "https://brand.com" } })), null, "bad key format");
  assert.equal(await H.verifyStorefront(req("https://app.test/config?key=rsk_" + "0".repeat(32), { headers: { origin: "https://brand.com" } })), null, "unknown key");

  // Referer works when Origin is missing (some GET navigations).
  const viaRef = await H.verifyStorefront(req(`https://app.test/config?key=${key}`, { headers: { referer: "https://brand.com/products/x" } }));
  assert.equal(viaRef.origin, "https://brand.com");
});

test("allowSelf: hosted withdraw page on our own domain", async () => {
  const key = await H.createKey("two.myshopify.com", { origins: ["https://two.com"] });
  const noOrigin = await H.verifyStorefront(req(`https://app.test/withdraw?key=${key}`), { allowSelf: true });
  assert.equal(noOrigin.storeId, "two");
  assert.equal(noOrigin.origin, null);
  const selfPost = await H.verifyStorefront(req(`https://app.test/withdraw?key=${key}`, { method: "POST", headers: { origin: "https://app.test" } }), { allowSelf: true });
  assert.equal(selfPost.storeId, "two");
  assert.equal(await H.verifyStorefront(req(`https://app.test/withdraw?key=${key}`, { headers: { origin: "https://evil.com" } }), { allowSelf: true }), null);
});

test("revoked keys stop working (cache cleared on revoke)", async () => {
  const key = await H.createKey("three.myshopify.com", { origins: ["https://three.com"] });
  assert.ok(await H.verifyStorefront(req(`https://app.test/config?key=${key}`, { headers: { origin: "https://three.com" } })));
  await H.revokeKey("three", key);
  assert.equal(await H.verifyStorefront(req(`https://app.test/config?key=${key}`, { headers: { origin: "https://three.com" } })), null);
  await H.revokeKey("other-store", key); // wrong store: no effect, already revoked anyway
});

test("app proxy requests are untouched: signature path, no CORS headers", async () => {
  const params = new URLSearchParams({ shop: "theme.myshopify.com", timestamp: String(Math.floor(Date.now() / 1000)), path_prefix: "/apps/push" });
  params.set("signature", computeProxySignature(params, "test-secret"));
  const ctx = await H.verifyStorefront(req(`https://app.test/config?${params}`, { headers: { origin: "https://anything.com" } }));
  assert.deepEqual({ shop: ctx.shop, storeId: ctx.storeId, headless: ctx.headless }, { shop: "theme.myshopify.com", storeId: "theme", headless: false });
  const res = H.cors(ctx, new Response("x"));
  assert.equal(res.headers.get("access-control-allow-origin"), null);

  // A tampered signature fails even if a valid key is also present.
  const key = await H.createKey("theme.myshopify.com", { origins: ["https://anything.com"] });
  params.set("signature", "0".repeat(64));
  assert.equal(await H.verifyStorefront(req(`https://app.test/config?${params}&key=${key}`, { headers: { origin: "https://anything.com" } })), null);
});

test("cors() and preflight()", async () => {
  const key = await H.createKey("four.myshopify.com", { origins: ["https://four.com"] });
  const ctx = await H.verifyStorefront(req(`https://app.test/lead?key=${key}`, { method: "POST", headers: { origin: "https://four.com" } }));
  const res = H.cors(ctx, new Response("{}", { headers: { "Cache-Control": "no-store" } }));
  assert.equal(res.headers.get("access-control-allow-origin"), "https://four.com");
  assert.equal(res.headers.get("vary"), "Origin");
  assert.equal(res.headers.get("cache-control"), "no-store");

  const pf = await H.preflight(req("https://app.test/lead", { method: "OPTIONS", headers: { origin: "https://four.com" } }));
  assert.equal(pf.status, 204);
  assert.equal(pf.headers.get("access-control-allow-origin"), "https://four.com");
  assert.equal((await H.preflight(req("https://app.test/lead", { method: "OPTIONS", headers: { origin: "https://nope.com" } }))).status, 403);
  assert.equal((await H.preflight(req("https://app.test/lead", { method: "OPTIONS" }))).status, 403);

  const pa = await H.preflightAction({ request: req("https://app.test/config", { method: "OPTIONS", headers: { origin: "https://four.com" } }) });
  assert.equal(pa.status, 204);
  assert.equal((await H.preflightAction({ request: req("https://app.test/config", { method: "POST" }) })).status, 405);
});

test("table is created additively (CREATE TABLE IF NOT EXISTS only)", () => {
  assert.ok(log.some((l) => l.startsWith("CREATE TABLE IF")));
  assert.ok(!log.some((l) => /^(DROP|TRUNCATE|DELETE)/i.test(l)));
});
