// node --import ./test/register-hooks.mjs --test test/visitor-events.test.mjs
// Visitor events: the /e pass-through to the backend collector, the pixel's
// checkout steps (never phone or email), and /identify using Shopify's signed
// logged-in customer instead of the one in the body.
import { test } from "node:test";
import assert from "node:assert/strict";

process.env.SHOPIFY_API_SECRET = "test-secret";
process.env.RETNER_BACKEND_URL = "https://backend.test";
process.env.NODE_ENV = "test";

const prisma = (await import("../app/db.server.js")).default;
const installed = new Set(["demo.myshopify.com"]);
prisma.$queryRawUnsafe = async (sql, ...p) => (sql.includes('FROM "Session"') && installed.has(p[0]) ? [{ "?column?": 1 }] : []);
prisma.$executeRawUnsafe = async () => 0;

const { computeProxySignature, verifyAppProxy } = await import("../app/app-proxy.server.js");
const T = await import("../app/tracking.server.js");
const V = await import("../app/visitor-events.server.js");


const VID = "3f2b8c1e-4d5a-4b6c-8d7e-9f0a1b2c3d4e";
function proxyUrl(path, extra = {}) {
  const params = new URLSearchParams({ shop: "demo.myshopify.com", path_prefix: "/apps/push", timestamp: String(Math.floor(Date.now() / 1000)), logged_in_customer_id: "", ...extra });
  params.set("signature", computeProxySignature(params, "test-secret"));
  return `https://app.test${path}?${params.toString()}`;
}

// Records calls to the backend and answers like it.
const calls = [];
let answer = () => new Response(null, { status: 204 });
globalThis.fetch = async (url, init = {}) => {
  calls.push({ url: String(url), init });
  return answer(String(url), init);
};

test("verifyAppProxy returns Shopify's signed logged-in customer", () => {
  const out = verifyAppProxy(new Request(proxyUrl("/identify", { logged_in_customer_id: "7781" })));
  assert.equal(out.customerId, "7781");
  assert.equal(verifyAppProxy(new Request(proxyUrl("/identify"))).customerId, null);
});

test("/e passes the signed request through to the backend collector", async () => {
  calls.length = 0;
  const body = JSON.stringify({ vid: VID, ua: "Mozilla/5.0 Test", events: [{ type: "page_viewed" }] });
  const url = proxyUrl("/e");
  const res = await V.relayEvents(new Request(url, { method: "POST", body, headers: { "Content-Type": "text/plain" } }));
  assert.equal(res.status, 204);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, "https://backend.test/apps/push/e" + new URL(url).search, "same signed query string");
  assert.equal(calls[0].init.body, body, "body unchanged");
  assert.equal(calls[0].init.headers["User-Agent"], "Mozilla/5.0 Test", "shopper's user agent from the body");
});

test("/e: no signature, bad JSON, too big, and the backend's 429", async () => {
  calls.length = 0;
  const post = (url, body) => V.relayEvents(new Request(url, { method: "POST", body }));
  assert.equal((await post("https://app.test/e", "{}")).status, 401);
  assert.equal((await post(proxyUrl("/e"), "not json")).status, 400);
  assert.equal((await post(proxyUrl("/e"), JSON.stringify({ x: "a".repeat(70000) }))).status, 413);
  assert.equal(calls.length, 0, "nothing reached the backend");
  answer = () => new Response(null, { status: 429, headers: { "Retry-After": "60" } });
  const r = await post(proxyUrl("/e"), JSON.stringify({ vid: VID, events: [] }));
  assert.equal(r.status, 429);
  assert.equal(r.headers.get("Retry-After"), "60");
  answer = () => new Response(null, { status: 204 });
});

test("pixel checkout steps: only known steps and safe fields are relayed", () => {
  const v = T.validateVisitorEvents({
    event: "visitor", shop: "Demo.myshopify.com", vid: VID, cid: "c1", ua: "UA",
    events: [
      { id: "sh-12345678-aaaa", type: "contact_entered", ts: "2026-12-12T10:00:00Z", url: "https://demo.com/checkouts/x", props: { checkout_token: "ct1", phone: "9876500000", email: "a@b.com", first_name: "A", cart_value: 999 } },
      { type: "customer_logged_in", props: { customer_id: "1" } },
      { type: "order_placed", props: { order_id: "55", cart_value: 999, currency: "INR" } },
    ],
  });
  assert.equal(v.shop, "demo.myshopify.com");
  assert.equal(v.body.source, "pixel");
  assert.deepEqual(v.body.events.map((e) => e.type), ["contact_entered", "order_placed"], "login is never taken from the pixel");
  assert.deepEqual(v.body.events[0].props, { checkout_token: "ct1", cart_value: 999 }, "no phone, email or name");
  assert.equal(T.validateVisitorEvents({ event: "visitor", shop: "demo.myshopify.com", vid: "nope", events: [{ type: "checkout_started" }] }), null);
  assert.equal(T.validateVisitorEvents({ event: "visitor", shop: "evil.com", vid: VID, events: [{ type: "checkout_started" }] }), null);
});

test("pixel relay: only for installed shops", async () => {
  const { db } = await import("../app/db.server.js");
  const sent = [];
  const send = async (shop, body) => { sent.push({ shop, body }); return { ok: true }; };
  const ev = (shop) => ({ event: "visitor", shop, vid: VID, events: [{ type: "checkout_started", props: { cart_value: 10 } }] });
  assert.equal((await T.relayVisitorEvents(db, ev("other.myshopify.com"), send)).status, 404);
  assert.equal((await T.relayVisitorEvents(db, ev("demo.myshopify.com"), send)).status, 200);
  assert.equal(sent.length, 1);
  assert.equal(sent[0].shop, "demo.myshopify.com");
});

test("/identify uses the signed customer, not the body's", async () => {
  calls.length = 0;
  answer = () => Response.json({ success: true, contact_id: 1 });
  const post = (url, body) => V.identify(new Request(url, { method: "POST", body: JSON.stringify(body), headers: { "Content-Type": "application/json" } }));
  // Logged out at Shopify, body claims a customer: only the push link (endpoint + vid) goes through.
  await post(proxyUrl("/identify"), { endpoint: "https://fcm.googleapis.com/fcm/send/x", customerId: "999", vid: VID });
  let b = JSON.parse(calls[0].init.body);
  assert.equal(b.customer_id, undefined);
  assert.equal(b.vid, VID);
  // Logged in: Shopify's id is used, with the visitor id; no push subscription needed.
  calls.length = 0;
  await post(proxyUrl("/identify", { logged_in_customer_id: "7781" }), { customerId: "999", vid: VID });
  b = JSON.parse(calls[0].init.body);
  assert.equal(b.customer_id, "7781");
  assert.equal(b.vid, VID);
  // Nothing to link.
  calls.length = 0;
  const r = await post(proxyUrl("/identify"), { customerId: "999" });
  assert.equal(r.status, 400);
  assert.equal(calls.length, 0);
});
