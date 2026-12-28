import test from "node:test";
import assert from "node:assert/strict";
import { samePhone, ownsOrder, cleanOrderIds, mayShow, phoneTerms, newestFirst, newAddresses } from "../app/pass-orders.js";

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

test("an order on the shopper's own customer shows without a phone; on another customer only with what was proven", () => {
  const owner = { customerIds: ["11", "12"], phone: "+919876543210", email: null };
  assert.equal(mayShow({ customer: { legacyResourceId: "12" } }, owner), true);
  assert.equal(mayShow({ customer: { legacyResourceId: 11 } }, owner), true);
  assert.equal(mayShow({ customer: { legacyResourceId: "99" } }, owner), false);
  assert.equal(mayShow({ customer: { legacyResourceId: "99" }, shippingAddress: { phone: "98765 43210" } }, owner), true);
  assert.equal(mayShow({ customer: null, email: "a@b.co" }, owner), false);
  assert.equal(mayShow({ customer: null, email: "a@b.co" }, { ...owner, email: "a@b.co" }), true);
  assert.equal(mayShow(null, owner), false);
  assert.equal(mayShow({ customer: { legacyResourceId: "" } }, { customerIds: [""] }), false);
});

test("search terms for a number: with and without the country code", () => {
  assert.deepEqual(phoneTerms("+918239061209"), ["918239061209", "8239061209"]);
  assert.deepEqual(phoneTerms("+14155550100"), ["14155550100", "4155550100"]);
  assert.deepEqual(phoneTerms("82390 61209"), ["8239061209"]);
  assert.deepEqual(phoneTerms("12345"), []);
  assert.deepEqual(phoneTerms('+91 82390" OR x'), [], "only digits ever reach the search");
});

test("order rows from several lists: one id once, newest first, bad ids dropped", () => {
  const ids = newestFirst([[{ id: "5", at: "2024-01-01T00:00:00Z" }, { id: "7", at: "2026-01-01T00:00:00Z" }], [{ id: "5", at: "2024-01-01T00:00:00Z" }, { id: "x", at: "2026-02-02T00:00:00Z" }, { id: "9", at: null }], null]);
  assert.deepEqual(ids, ["7", "5", "9"]);
  assert.deepEqual(newestFirst([[{ id: "1", at: "2026-01-01T00:00:00Z" }, { id: "2", at: "2026-01-01T00:00:00Z" }]]), ["2", "1"]);
  assert.equal(newestFirst([Array.from({ length: 700 }, (_, i) => ({ id: String(i + 1), at: "2026-01-01T00:00:00Z" }))]).length, 500);
});

test("found addresses: one street address once, and not one the shopper already has", () => {
  const own = [{ address1: "12, MG Road", zip: "302 001" }];
  const found = [{ address1: "12 mg road", zip: "302001", n: 1 }, { address1: "5 Park St", zip: "700016", n: 2 }, { address1: "5 PARK ST.", zip: "700016", n: 3 }, { address1: "", zip: "", n: 4 }, { address1: "9 Hill", zip: "", n: 5 }];
  assert.deepEqual(newAddresses(found, own).map((a) => a.n), [2, 5]);
  assert.deepEqual(newAddresses(null, null), []);
  assert.equal(newAddresses(Array.from({ length: 30 }, (_, i) => ({ address1: "A" + i, zip: "1" })), []).length, 10);
});
