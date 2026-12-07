// The app's MongoDB adapter (app/db-mongo.server.js) against a local MongoDB,
// driven through the real app modules (storefront keys, tracking, order
// detection state, storefront heartbeat, subscriber upsert, store rows).
//
//   DB_BACKEND=mongo npm run prisma:generate          # client from prisma/schema.mongo.prisma
//   MONGODB_URI=mongodb://127.0.0.1:27100/retner_push_app?replicaSet=rs0 npm run test:mongo
//   npm run prisma:generate                            # back to the Postgres client
//
// Refuses Atlas URIs. Test data uses the zz-mtest-0 store and is removed at the end.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";

process.env.NODE_ENV = "test";
process.env.SHOPIFY_API_SECRET ||= "test-secret";
if (process.env.DB_BACKEND !== "mongo") throw new Error("run with DB_BACKEND=mongo");
if (!process.env.MONGODB_URI) process.env.MONGODB_URI = "mongodb://127.0.0.1:27100/retner_push_app?replicaSet=rs0";
if (/mongodb\+srv|mongodb\.net/i.test(process.env.MONGODB_URI)) throw new Error("refusing to run tests against Atlas");

const dbMod = await import("../app/db.server.js");
const prisma = dbMod.default;
const { db } = dbMod;
const H = await import("../app/headless.server.js");
const T = await import("../app/tracking.server.js");
const OD = await import("../app/order-detection.server.js");
const SS = await import("../app/storefront-status.server.js");

// A shop name the pixel's validation accepts (letters/digits/dashes) that no real store has.
const STORE = "zz-mtest-0";
const SHOP = `${STORE}.myshopify.com`;
const EP = `https://fcm.googleapis.com/fcm/send/zz-mtest-${Date.now()}`;
const raw = (c) => prisma.$runCommandRaw(c);
const docs = async (coll, filter) => (await raw({ find: coll, filter })).cursor.firstBatch;

async function cleanup() {
  const targets = [
    ["subscriptions", { store_id: STORE }], ["push_carts", { store_id: STORE }], ["push_product_views", { store_id: STORE }],
    ["push_orders", { store_id: STORE }], ["push_storefront_keys", { store_id: STORE }], ["stores", { store_id: STORE }],
    ["push_system_state", { key: { $in: [`pixel:${STORE}`, `storefront:${STORE}`] } }], ["Session", { shop: SHOP }],
  ];
  for (const [coll, q] of targets) await raw({ delete: coll, deletes: [{ q, limit: 0 }] });
}
await cleanup();
after(async () => { await cleanup(); await prisma.$disconnect(); });

test("adapter is the Mongo one and every SQL statement in the app has a handler", () => {
  assert.equal(db.backend, "mongo");
  const files = ["app/headless.server.js", "app/order-detection.server.js", "app/storefront-status.server.js", "app/tracking.server.js", "app/routes/subscribe.jsx", "app/routes/config.jsx", "app/routes/app._index.jsx"];
  let n = 0;
  for (const f of files) {
    const src = fs.readFileSync(new URL("../" + f, import.meta.url), "utf8");
    for (const m of src.matchAll(/db\s*\.\s*(?:query|run)\(\s*`([^`]*)`/g)) {
      const sql = m[1];
      assert.ok(!sql.includes("${"), `${f}: statement built at run time: ${sql.slice(0, 60)}`);
      if (/^\s*CREATE\b/i.test(sql)) continue;
      assert.ok(db.hasHandler(sql), `${f}: no Mongo handler for: ${sql.slice(0, 100)}`);
      n++;
    }
  }
  assert.ok(n >= 30, `found only ${n} statements`);
});

test("storefront keys: create, list, verify, preflight, update, revoke", async () => {
  const key = await H.createKey(SHOP, { origins: ["https://mtest.example"], label: "prod" });
  const list = await H.listKeys(STORE);
  assert.equal(list.length, 1);
  assert.deepEqual(list[0].origins, ["https://mtest.example"]);
  assert.equal(list[0].uses, 0);
  assert.ok(list[0].createdAt);

  const req = (url, headers = {}) => new Request(url, { headers });
  const ok = await H.verifyStorefront(req(`https://app.test/config?key=${key}`, { origin: "https://mtest.example" }));
  assert.equal(ok && ok.storeId, STORE);
  assert.equal(await H.verifyStorefront(req(`https://app.test/config?key=${key}`, { origin: "https://evil.example" })), null);
  const pre = await H.preflight(req("https://app.test/subscribe", { origin: "https://mtest.example" }));
  assert.equal(pre.status, 204);
  assert.equal((await H.preflight(req("https://app.test/subscribe", { origin: "https://nobody.example" }))).status, 403);

  await new Promise((r) => setTimeout(r, 50)); // touch() is fire-and-forget
  const [row] = await docs("push_storefront_keys", { key });
  assert.equal(row._id, key, "_id is the key, like the backend expects");
  assert.equal(row.uses, 1);
  assert.ok(row.last_used_at);

  await H.updateOrigins(STORE, key, ["https://other.example"]);
  assert.deepEqual((await H.listKeys(STORE))[0].origins, ["https://other.example"]);
  await H.revokeKey(STORE, key);
  assert.ok((await H.listKeys(STORE))[0].revokedAt);
  assert.equal(await H.verifyStorefront(req(`https://app.test/config?key=${key}`, { origin: "https://other.example" })), null);
});

test("system state: pixel state upsert and storefront heartbeat throttle", async () => {
  await db.run(
    `INSERT INTO push_system_state (key, value, updated_at) VALUES ($1, $2::jsonb, NOW())
     ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = NOW()`,
    [`pixel:${STORE}`, JSON.stringify({ pixel_id: "p1" })]
  );
  await db.run(
    `INSERT INTO push_system_state (key, value, updated_at) VALUES ($1, $2::jsonb, NOW())
     ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = NOW()`,
    [`pixel:${STORE}`, JSON.stringify({ pixel_id: "p2" })]
  );
  const state = await OD.readState(STORE);
  assert.equal(state.pixel_id, "p2");
  assert.ok(state.updated_at instanceof Date);
  assert.equal((await docs("push_system_state", { key: `pixel:${STORE}` })).length, 1);

  await SS.recordStorefrontHeartbeat(STORE, db);
  const [first] = await docs("push_system_state", { _id: `storefront:${STORE}` });
  assert.ok(first, "heartbeat row keyed by _id");
  await SS.recordStorefrontHeartbeat(STORE, db);
  const [second] = await docs("push_system_state", { _id: `storefront:${STORE}` });
  assert.deepEqual(second.updated_at, first.updated_at, "no rewrite within 10 minutes");
  const status = await SS.storefrontStatus(STORE, { new_subscribers_7d: 0, visitors_seen_24h: 0, carts_tracked_7d: 0, product_views_7d: 0 }, { db });
  assert.equal(status.known, true);
  assert.equal(status.live, true);
});

const SUBSCRIBE_SQL = (() => {
  const src = fs.readFileSync(new URL("../app/routes/subscribe.jsx", import.meta.url), "utf8");
  const m = src.match(/db\.query\(\s*`(INSERT INTO subscriptions[^`]*)`/);
  if (!m) throw new Error("subscribe statement not found");
  return m[1];
})();

test("subscriber upsert: inserted once, updated after, COALESCE keeps cart/customer", async () => {
  const keys = JSON.stringify({ p256dh: "k", auth: "a" });
  const r1 = await db.query(SUBSCRIBE_SQL, [EP, keys, STORE, "M Test", "mtest.example", "tok_first1", "cust1"]);
  assert.equal(r1[0].inserted, true);
  const r2 = await db.query(SUBSCRIBE_SQL, [EP, keys, STORE, "M Test 2", null, null, null]);
  assert.equal(r2[0].inserted, false);
  const [sub] = await docs("subscriptions", { endpoint: EP });
  assert.equal(typeof sub.id, "number");
  assert.equal(sub._id, sub.id);
  assert.equal(sub.store_name, "M Test 2");
  assert.equal(sub.cart_token, "tok_first1", "COALESCE kept the old cart token");
  assert.equal(sub.customer_id, "cust1");
  assert.equal(sub.status, null);
  assert.ok("winback_sent_at" in sub && "profile_id" in sub, "every column present");
  assert.equal((await docs("subscriptions", { endpoint: EP })).length, 1);
});

test("tracking: cart, superseded cart, product views, link, visit", async () => {
  const cart = (token, variant = 777) => ({
    event: "cart", endpoint: EP, storeDomain: "mtest.example",
    cart: { token, item_count: 1, total_price: 1250, currency: "INR", items: [{ variant_id: variant, product_id: 555, quantity: 1, title: "Thing", price: 1250 }] },
  });
  assert.equal((await T.ingestEvent(db, { storeId: STORE, body: cart("tok_first1") })).status, 200);
  assert.equal((await T.ingestEvent(db, { storeId: STORE, body: cart("tok_first1") })).status, 200);
  let carts = await docs("push_carts", { store_id: STORE });
  assert.equal(carts.length, 1);
  assert.equal(carts[0].status, "active");
  assert.equal(carts[0].total_price, 12.5);
  assert.equal(carts[0].item_count, 1);
  assert.equal(carts[0].items[0].variant_id, 777);
  assert.equal(carts[0]._id, carts[0].id);

  assert.equal((await T.ingestEvent(db, { storeId: STORE, body: cart("tok_second2") })).status, 200);
  carts = await docs("push_carts", { store_id: STORE });
  assert.deepEqual(carts.map((c) => [c.cart_token, c.status]).sort(), [["tok_first1", "superseded"], ["tok_second2", "active"]]);
  const latest = await db.query(`SELECT endpoint FROM push_carts WHERE store_id = $1 AND cart_token = $2 ORDER BY updated_at DESC LIMIT 1`, [STORE, "tok_second2"]);
  assert.equal(latest[0].endpoint, EP);

  const view = { event: "product_view", endpoint: EP, storeDomain: "mtest.example", product: { id: 555, title: "Thing", url: "/products/thing", price: 1250 } };
  assert.equal((await T.ingestEvent(db, { storeId: STORE, body: view })).status, 200);
  assert.equal((await T.ingestEvent(db, { storeId: STORE, body: view })).status, 200);
  const views = await docs("push_product_views", { store_id: STORE });
  assert.equal(views.length, 1);
  assert.equal(views[0].view_count, 2);
  assert.equal(views[0].product_id, "555");
  assert.equal(views[0].notified_at, null);

  assert.equal((await T.ingestEvent(db, { storeId: STORE, body: { event: "link", endpoint: EP, cartToken: null, customerId: "cust2" } })).status, 200);
  assert.equal((await T.ingestEvent(db, { storeId: STORE, body: { event: "visit", endpoint: EP } })).status, 200);
  const [sub] = await docs("subscriptions", { endpoint: EP });
  assert.equal(sub.customer_id, "cust2");
  assert.equal(sub.cart_token, "tok_second2", "link with null cart token keeps the tracked one");
  assert.ok(sub.last_seen_at);

  assert.equal((await T.ingestEvent(db, { storeId: "someone-else", body: { event: "visit", endpoint: EP } })).status, 404);
  // Empty cart stops reminders.
  assert.equal((await T.ingestEvent(db, { storeId: STORE, body: { event: "cart", endpoint: EP, cart: { token: "tok_second2", item_count: 0, items: [] } } })).status, 200);
  assert.equal((await docs("push_carts", { cart_token: "tok_second2" }))[0].status, "empty");
  assert.equal((await T.ingestEvent(db, { storeId: STORE, body: cart("tok_third33") })).status, 200);
});

test("orders from the pixel: recorded once, cart purchased, browse reminder closed", async () => {
  await raw({ insert: "Session", documents: [{ _id: `offline_${SHOP}`, id: `offline_${SHOP}`, shop: SHOP, state: "", isOnline: false, scope: "read_products", expires: null, accessToken: "shpat_test", userId: null, firstName: null, lastName: null, email: null, accountOwner: false, locale: null, collaborator: false, emailVerified: false, refreshToken: null, refreshTokenExpires: null }] });
  const order = { event: "order", shop: SHOP, source: "shopify_checkout", orderId: "gid://shopify/Order/987654321", endpoint: EP, cartToken: "tok_third33", total: "12.5", currency: "INR", items: [{ product_id: "gid://shopify/Product/555", variant_id: "777", quantity: 1, title: "Thing" }] };
  assert.equal((await T.ingestOrder(db, order)).status, 201);
  assert.equal((await T.ingestOrder(db, order)).status, 200, "same order again is a no-op");
  const orders = await docs("push_orders", { store_id: STORE });
  assert.equal(orders.length, 1);
  assert.equal(orders[0].order_id, "987654321");
  assert.equal(orders[0].total_price, 12.5);
  assert.equal(orders[0].attributed_automation, null);
  assert.equal(orders[0]._id, orders[0].id);
  const [cart] = await docs("push_carts", { cart_token: "tok_third33" });
  assert.equal(cart.status, "purchased");
  assert.ok(cart.purchased_at);
  const [view] = await docs("push_product_views", { store_id: STORE, product_id: "555" });
  assert.ok(view.notified_at, "browse reminder closed for the bought product");
  assert.equal((await T.ingestOrder(db, { ...order, shop: "unknown-shop.myshopify.com", orderId: "1" })).status, 404);
});

test("stores: create once, read, rename, complete setup", async () => {
  assert.equal(await db.run(`INSERT INTO stores (store_id, store_name, is_onboarded) VALUES ($1, $2, false) ON CONFLICT (store_id) DO NOTHING`, [STORE, STORE]), 1);
  assert.equal(await db.run(`INSERT INTO stores (store_id, store_name, is_onboarded) VALUES ($1, $2, false) ON CONFLICT (store_id) DO NOTHING`, [STORE, STORE]), 0);
  let [row] = await db.query(`SELECT is_onboarded, logo_url, store_name FROM stores WHERE store_id = $1`, [STORE]);
  assert.deepEqual(row, { is_onboarded: false, logo_url: null, store_name: STORE });
  await db.run(`UPDATE stores SET store_name = $1 WHERE store_id = $2`, ["M Test Store", STORE]);
  await db.run(`UPDATE stores SET logo_url = $1 WHERE store_id = $2`, ["https://cdn.example/logo.png", STORE]);
  await db.run(`INSERT INTO stores (store_id, store_name, is_onboarded, logo_url) VALUES ($1, $2, true, $3) ON CONFLICT (store_id) DO UPDATE SET is_onboarded = true, logo_url = $3`, [STORE, STORE, "https://cdn.example/logo2.png"]);
  [row] = await db.query(`SELECT direct_prompt_enabled, logo_url, store_name FROM stores WHERE store_id = $1`, [STORE]);
  assert.deepEqual(row, { direct_prompt_enabled: false, logo_url: "https://cdn.example/logo2.png", store_name: "M Test Store" });
  const [doc] = await docs("stores", { store_id: STORE });
  assert.equal(doc.is_onboarded, true);
  assert.equal(doc.monthly_limit, 1000, "backend defaults present on app-created stores");
  assert.equal(doc._id, doc.id);
  assert.equal((await docs("stores", { store_id: STORE })).length, 1);
});

test("unknown SQL is refused loudly", async () => {
  await assert.rejects(() => db.query("SELECT 1 FROM nowhere"), /no handler/);
});
