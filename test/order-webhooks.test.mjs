// node --import ./test/register-hooks.mjs --test test/order-webhooks.test.mjs
// Order and checkout webhooks are subscribed per shop, pointing at the backend,
// once read_orders is granted; running it again creates nothing new.
import { test } from "node:test";
import assert from "node:assert/strict";

process.env.SHOPIFY_API_SECRET = "test-secret";
process.env.RETNER_BACKEND_URL = "https://backend.test";
process.env.NODE_ENV = "test";

const prisma = (await import("../app/db.server.js")).default;
const state = new Map();
prisma.$executeRawUnsafe = async (sql, ...p) => { if (sql.includes("push_system_state")) state.set(p[0], JSON.parse(p[1])); return 1; };
prisma.$queryRawUnsafe = async (sql, ...p) => (sql.includes("push_system_state") && state.has(p[0]) ? [{ value: state.get(p[0]), updated_at: new Date() }] : []);

const O = await import("../app/order-detection.server.js");

// A stand-in for Shopify's Admin GraphQL API with webhook subscriptions and a web pixel.
function fakeAdmin({ failTopic, failMessage = "Access denied" } = {}) {
  const subs = [{ id: "w0", topic: "ORDERS_CREATE", uri: "https://old.example/orders" }];
  const calls = [];
  return {
    subs, calls,
    graphql: async (q, opts = {}) => {
      calls.push(q.match(/(query|mutation) (\w+)/)[2]);
      const v = opts.variables || {};
      if (q.includes("RetnerWebhooks")) return Response.json({ data: { webhookSubscriptions: { edges: subs.map((node) => ({ node })) } } });
      if (q.includes("RetnerWebhookCreate")) {
        if (v.topic === failTopic) return Response.json({ data: { webhookSubscriptionCreate: { userErrors: [{ message: failMessage }], webhookSubscription: null } } });
        subs.push({ id: "w" + subs.length, topic: v.topic, uri: v.url });
        return Response.json({ data: { webhookSubscriptionCreate: { userErrors: [], webhookSubscription: { id: "w" + subs.length } } } });
      }
      if (q.includes("RetnerWebPixel ")) return Response.json({ data: { webPixel: { id: "p1" } } });
      return Response.json({ data: {} });
    },
  };
}
const scopes = (granted) => ({ query: async () => ({ granted }) });

test("subscribes the three topics to the backend; a second run adds nothing", async () => {
  const admin = fakeAdmin();
  const r = await O.ensureOrderWebhooks(admin);
  assert.deepEqual(r, { ok: true, created: 3, needsApproval: false, error: null }, "an old subscription to another URL does not count");
  const ours = admin.subs.filter((s) => s.uri.startsWith("https://backend.test"));
  assert.deepEqual(ours.map((s) => [s.topic, s.uri]), [
    ["ORDERS_CREATE", "https://backend.test/webhooks/shopify/order"],
    ["CHECKOUTS_CREATE", "https://backend.test/webhooks/shopify/checkouts"],
    ["CHECKOUTS_UPDATE", "https://backend.test/webhooks/shopify/checkouts"],
  ]);
  assert.equal((await O.ensureOrderWebhooks(admin)).created, 0);
});

test("a refused topic is reported, the others are still created", async () => {
  const r = await O.ensureOrderWebhooks(fakeAdmin({ failTopic: "CHECKOUTS_UPDATE" }));
  assert.equal(r.ok, false);
  assert.equal(r.created, 2);
  assert.match(r.error, /CHECKOUTS_UPDATE: Access denied/);
  assert.equal(r.needsApproval, false);
});

test("missing Protected Customer Data approval gets a clear message", async () => {
  const r = await O.ensureOrderWebhooks(fakeAdmin({
    failTopic: "CHECKOUTS_UPDATE",
    failMessage: "You do not have permission to create webhooks with checkouts/update topic. This topic contains protected customer data.",
  }));
  assert.equal(r.ok, false);
  assert.equal(r.needsApproval, true);
  assert.equal(r.error, O.PCD_MESSAGE);
});

test("order detection sets up webhooks only when read_orders is granted", async () => {
  const pixelOnly = fakeAdmin();
  const a = await O.syncOrderDetection({ admin: pixelOnly, scopes: scopes(O.PIXEL_SCOPES), storeId: "s1" });
  assert.equal(a.active, true, "pixel still works");
  assert.deepEqual(a.orders, { granted: false, active: false, error: null });
  assert.ok(!pixelOnly.calls.includes("RetnerWebhookCreate"));

  const all = fakeAdmin();
  const b = await O.syncOrderDetection({ admin: all, scopes: scopes(O.ALL_SCOPES), storeId: "s2" });
  assert.deepEqual(b.orders, { granted: true, active: true, error: null, needsApproval: false });
  assert.equal(state.get("pixel:s2").orders.active, true, "saved for the dashboard");
});
