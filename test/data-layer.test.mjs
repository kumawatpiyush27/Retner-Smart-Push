// retner-events.js: third-party checkout steps read from the storefront data
// layer (postMessage / Shopify.analytics.publish), run in a sandboxed page.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";
import { webcrypto } from "node:crypto";

const SCRIPT = fs.readFileSync(new URL("../extensions/push-notification-popup/assets/retner-events.js", import.meta.url), "utf8");

function page({ privacy } = {}) {
  const listeners = {};
  const on = (type, fn) => { (listeners[type] = listeners[type] || []).push(fn); };
  const fire = (type, ev) => (listeners[type] || []).forEach((fn) => fn(ev));
  const store = new Map();
  const sent = [];
  const cartUpdates = [];
  const published = [];
  const record = (body) => { const b = JSON.parse(typeof body === "string" ? body : body.text); sent.push(...b.events); };
  const window = {
    addEventListener: on,
    location: { href: "https://brand.example/products/x", pathname: "/products/x", search: "", origin: "https://brand.example", protocol: "https:" },
    localStorage: { getItem: (k) => (store.has(k) ? store.get(k) : null), setItem: (k, v) => store.set(k, String(v)), removeItem: (k) => store.delete(k) },
    navigator: { userAgent: "Mozilla/5.0 Chrome/131.0", sendBeacon: (url, blob) => { record(blob); return true; } },
    crypto: webcrypto,
    fetch: async (url, init) => {
      if (String(url).endsWith("/apps/push/e")) record(init.body);
      if (String(url).endsWith("/cart/update.js")) cartUpdates.push(JSON.parse(init.body));
      return { ok: false, status: 204, json: async () => null };
    },
    Shopify: {
      routes: { root: "/" },
      customerPrivacy: privacy || { analyticsProcessingAllowed: () => true },
      analytics: { publish: (name, data) => { published.push(name); } },
    },
    XMLHttpRequest: function () {},
    URLSearchParams, URL, Blob: class { constructor(parts) { this.text = parts.join(""); } },
    setTimeout, clearTimeout, JSON, Date, Math, Object, Array, String, Number, RegExp, isFinite, Uint8Array, encodeURIComponent, decodeURIComponent,
  };
  window.XMLHttpRequest.prototype = { open() {} };
  window.window = window;
  const doc = {
    readyState: "complete", cookie: "", referrer: "", title: "Product",
    addEventListener: on, querySelector: () => null, visibilityState: "visible",
  };
  let cookies = "";
  Object.defineProperty(doc, "cookie", {
    get: () => cookies,
    set: (v) => {   // keeps only name=value; max-age=0 deletes
      const [pair] = v.split(";"); const [name] = pair.split("=");
      const jar = cookies ? cookies.split("; ").filter((c) => !c.startsWith(name + "=")) : [];
      if (!/max-age=0(;|$)/.test(v)) jar.push(pair);
      cookies = jar.join("; ");
    },
  });
  window.document = doc;
  vm.createContext(window);
  vm.runInContext(SCRIPT, window);
  const flush = () => fire("pagehide", {});
  const message = (data, origin = "https://brand.example") => fire("message", { data, origin });
  const consentEvent = (analyticsAllowed) => fire("visitorConsentCollected", { detail: { analyticsAllowed } });
  return { window, sent, published, flush, message, store, cartUpdates, consentEvent };
}
const steps = (sent) => sent.filter((e) => e.props && e.props.provider).map((e) => `${e.props.provider}:${e.type}`);

test("GoKwik: steps, phone hint and cart token from gokwik_events", () => {
  const p = page();
  p.message({ type: "gokwik_events", data: { eventname: "Started_Checkout_GK", cart_token: "ct1", total_price: 899 } });
  p.message({ type: "gokwik_events", data: { eventname: "Mobile_Added_GK", "Mobile Number": "+919876500001", cart_token: "ct1" } });
  p.message({ type: "gokwik_events", data: { eventname: "Mobile_Added_GK", "Mobile Number": "+919876500001", cart_token: "ct1" } }); // repeat
  p.message({ type: "gokwik_events", data: { eventname: "Coupon_Applied_Success_GK" } });
  p.message({ type: "gokwik_events", data: { eventname: "Address_Added_GK" } });
  p.flush();
  assert.deepEqual(steps(p.sent), ["gokwik:checkout_started", "gokwik:contact_entered", "gokwik:address_entered"]);
  const contact = p.sent.find((e) => e.type === "contact_entered");
  assert.equal(contact.props.phone, "+919876500001");
  assert.equal(contact.props.cart_token, "ct1");
  assert.equal(contact.props.cart_url, undefined, "no cart_url is sent");
  assert.equal(p.sent.find((e) => e.type === "checkout_started").props.cart_value, 899);
});

test("Shopflo: frame close is a drop-off at the last step; PurchaseSF through Shopify.analytics is the order", () => {
  const p = page();
  p.window.Shopify.analytics.publish("BeginCheckoutSF", { order_total: 500 });
  assert.deepEqual(p.published, ["BeginCheckoutSF"], "the store's own publish still runs");
  p.message({ type: "analytics", payload: { name: "AddresssSelected" } }, "https://checkout.shopflo.co");
  p.message({ type: "analytics", payload: { name: "AddresssSelected" } }, "https://evil.example");   // not Shopflo's frame
  p.message({ type: "CLOSE_IFRAME" }, "https://checkout.shopflo.co");
  p.window.Shopify.analytics.publish("PurchaseSF", { order_id: "#1001", order_total: 500, customer: { phone: "9876500002" } });
  p.flush();
  assert.deepEqual(steps(p.sent), ["shopflo:checkout_started", "shopflo:address_entered", "shopflo:checkout_closed", "shopflo:contact_entered", "shopflo:order_placed"]);
  assert.equal(p.sent.find((e) => e.type === "checkout_closed").props.step, "address");
  assert.equal(p.sent.find((e) => e.type === "order_placed").props.order_id, "#1001");
});

test("FlexyPe, Shiprocket and Breeze message formats", () => {
  const p = page();
  p.message(`flexy-checkout-custom-event|-|-|begin_checkout|-|-|${JSON.stringify({ pricing: { total_payable: 650 }, userData: {} })}|-|-|{}`, "https://checkout.flexype.in");
  p.message(`flexy-checkout-custom-event|-|-|add_shipping_info|-|-|${JSON.stringify({ userData: { phone: "9876500003" } })}|-|-|{}`, "https://checkout.flexype.in");
  p.message("flexy-checkout-close|-|-|", "https://checkout.flexype.in");
  p.message({ actions: [{ action: "ucNotifyHandler", data: { phone: "9876500004", md5_phone: "x" } }, { action: "notifyParentAboutExit", data: { type: "close" } }] }, "https://fastrr-boost-ui.pickrr.com");
  const breeze = (message, payload) => JSON.stringify({ source: "breeze", message, payload: payload && JSON.stringify(payload) });
  p.message(breeze("breeze-event-stream", { event: "InitiateCheckout", totalPrice: 300 }), "https://app.breeze.in");
  p.message(breeze("breeze-event-stream", { event: "AddPaymentInfo", userDetails: { phone: "9876500005" } }), "https://app.breeze.in");
  p.message(breeze("checkout-complete", {}), "https://app.breeze.in");
  p.message(breeze("close-app", {}), "https://app.breeze.in");   // after the order: nothing open
  p.flush();
  assert.deepEqual(steps(p.sent), [
    "flexype:checkout_started", "flexype:address_entered", "flexype:checkout_closed",
    "fastrr:contact_entered", "fastrr:checkout_closed",
    "breeze:checkout_started", "breeze:payment_selected", "breeze:order_placed",
  ]);
  assert.equal(p.sent.find((e) => e.props.provider === "breeze" && e.type === "checkout_started").props.cart_value, 300);
  assert.equal(p.sent.find((e) => e.props.provider === "breeze" && e.type === "payment_selected").props.phone, "9876500005");
  assert.equal(p.sent.find((e) => e.props.provider === "flexype" && e.type === "address_entered").props.phone, "9876500003");
  assert.equal(p.sent.find((e) => e.props.provider === "fastrr").props.phone, "9876500004");
});

test("visitor batches carry the pixel's clientId", () => {
  const p = page();
  p.store.set("_rtnr_cid", "cid-123");
  p.message({ type: "gokwik_events", data: { eventname: "Started_Checkout_GK" } });
  let body = null;
  p.window.navigator.sendBeacon = (url, blob) => { body = JSON.parse(blob.text); return true; };
  p.flush();
  assert.equal(body.cid, "cid-123");
});

test("theme and popup events: standard names kept, others become custom_<name>", () => {
  const p = page();
  p.window.RetnerEvents.track("popup_shown", { popup: "lead" });
  p.window.RetnerEvents.track("Wishlist Added", { product_id: "5" });
  p.flush();
  assert.deepEqual(p.sent.map((e) => e.type).filter((t) => t !== "page_viewed"), ["popup_shown", "custom_wishlist_added"]);
});

test("checkout messages from look-alike or wrong origins are ignored", () => {
  const p = page();
  p.message({ type: "analytics", payload: { name: "AddressSelected" } }, "https://checkout.shopflo.co.evil.example");
  p.message({ type: "analytics", payload: { name: "AddressSelected" } }, "http://checkout.shopflo.co");
  p.message({ actions: [{ action: "ucNotifyHandler", data: { phone: "9876500006" } }] }, "https://pickrr.com.evil.example");
  p.message(JSON.stringify({ source: "breeze", message: "checkout-complete" }), "https://notbreeze.in");
  p.message("flexy-checkout-success|-|-|", "https://evil.example");
  p.message({ type: "gokwik_events", data: { eventname: "Mobile_Added_GK", "Mobile Number": "+919876500007" } }, "https://evil.example");
  p.flush();
  assert.deepEqual(steps(p.sent), []);
});

test("cart tokens are sent without their ?key= suffix", () => {
  const p = page();
  p.message({ type: "gokwik_events", data: { eventname: "Started_Checkout_GK", cart_token: "ct9?key=secret" } });
  p.flush();
  assert.equal(p.sent.find((e) => e.type === "checkout_started").props.cart_token, "ct9");
});

test("before consent is known nothing is stored; denial sends nothing", () => {
  const p = page({ privacy: { shouldShowBanner: () => true } });   // the consent API has not answered
  // No answer and a banner is due: treated as denied.
  p.window.RetnerEvents.track("popup_shown", {});
  p.flush();
  assert.equal(p.sent.length, 0);
  assert.equal(p.store.size, 0);
  assert.equal(p.window.document.cookie, "");
  assert.equal(p.window.RetnerEvents.vid(), null);
});

test("no consent answer and no banner due: tracking runs", () => {
  const p = page({ privacy: { shouldShowBanner: () => false } });
  p.flush();
  assert.ok(p.sent.some((e) => e.type === "page_viewed"));
  assert.ok(p.store.get("_rtnr_vid"));
});

test("withdrawing consent deletes ids, the cookie and the cart attribute", () => {
  const p = page();
  p.store.set("_rtnr_cid", "cid-1");
  const id = p.window.RetnerEvents.vid();
  assert.ok(id && p.store.get("_rtnr_vid") === id);
  assert.match(p.window.document.cookie, /_rtnr_vid=/);
  p.consentEvent(false);
  for (const k of ["_rtnr_vid", "_rtnr_sid", "_rtnr_cart", "_rtnr_cid"]) assert.equal(p.store.has(k), false, k);
  assert.doesNotMatch(p.window.document.cookie, /_rtnr_vid=/);
  assert.deepEqual(p.cartUpdates.at(-1), { attributes: { _rtnr_vid: "" } });
  p.window.RetnerEvents.track("popup_shown", {});
  const before = p.sent.length;
  p.flush();
  assert.equal(p.sent.length, before, "nothing sent after withdrawal");
  assert.equal(p.window.RetnerEvents.vid(), null);
});
