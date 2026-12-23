import test from "node:test";
import assert from "node:assert/strict";
import { samePhone, ownsOrder, cleanOrderIds } from "../app/pass-orders.js";

test("a proven number matches the ways stores write the same number", () => {
  const p = "+919876543210";
  for (const o of ["+919876543210", "919876543210", "+91 98765 43210", "09876543210", "98765-43210", "(98765) 43210", "0091 9876543210"]) assert.equal(samePhone(p, o), true, o);
  for (const o of ["", null, undefined, "9876543211", "+919876543219", "43210", "876543210", "+449876543210", "1239876543210", "98765432100"]) assert.equal(samePhone(p, o), false, String(o));
  assert.equal(samePhone("+14155550100", "(415) 555-0100"), true);
  assert.equal(samePhone("", "9876543210"), false);
});

test("an order is the shopper's when it carries their proven phone or proven email, and not otherwise", () => {
  const me = { phone: "+919876543210", email: "Me@Example.com" };
  assert.equal(ownsOrder({ phone: null, shippingAddress: { phone: "98765 43210" } }, me), true);
  assert.equal(ownsOrder({ phone: "+919876543210" }, me), true);
  assert.equal(ownsOrder({ billingAddress: { phone: "09876543210" } }, me), true);
  assert.equal(ownsOrder({ email: "me@example.com", shippingAddress: { phone: "9000000000" } }, me), true);
  assert.equal(ownsOrder({ email: "other@example.com", shippingAddress: { phone: "9000000000" } }, me), false);
  assert.equal(ownsOrder({ email: "me@example.com" }, { phone: "+919876543210" }), false, "an email that was not proven does not count");
  assert.equal(ownsOrder(null, me), false);
  assert.equal(ownsOrder({ shippingAddress: null, billingAddress: null }, me), false);
});

test("order ids from the backend are cleaned before they go into a query", () => {
  assert.deepEqual(cleanOrderIds(["5551", 5552, "5551", "gid://x", "12; drop", "", null]), ["5551", "5552"]);
  assert.equal(cleanOrderIds(Array.from({ length: 40 }, (_, i) => String(1000 + i))).length, 20);
  assert.deepEqual(cleanOrderIds("5551"), []);
});
