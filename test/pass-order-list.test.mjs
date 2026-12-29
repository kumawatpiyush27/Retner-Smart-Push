// node --import ./test/register-hooks.mjs --test test/pass-order-list.test.mjs
// Which orders a logged-in shopper sees on the account page, against a stand-in for Shopify's Admin API
// that behaves like the real one where it matters: a 60-day window unless every order is allowed, a search
// that also returns orders of other people, and paged lists.
import { test } from "node:test";
import assert from "node:assert/strict";
import { ORDERS_PAGE, customersByPhone, shopperOrders, shopperOrdersByIds } from "../app/pass-order-list.js";

const DAY = 86400e3;
const ago = (days) => new Date(Date.now() - days * DAY).toISOString();
const digits = (s) => String(s || "").replace(/\D/g, "");

// orders: [{ id, customer, days, phone?, email?, ship?, bill?, note? }]
function fakeShop({ orders, customers = {}, allOrders = true, fail = {} }) {
  const calls = [];
  const visible = () => orders.filter((o) => allOrders || o.days <= 60).sort((a, b) => a.days - b.days);
  const full = (o) => ({
    id: `gid://shopify/Order/${o.id}`, name: "#" + o.id, processedAt: ago(o.days), cancelledAt: null, displayFinancialStatus: "PAID", displayFulfillmentStatus: "FULFILLED",
    statusPageUrl: "https://shop.test/o/" + o.id, subtotalLineItemsQuantity: 1, currentTotalPriceSet: { presentmentMoney: { amount: "100.0", currencyCode: "INR" } },
    lineItems: { nodes: [{ title: "Thing", variantTitle: "", quantity: 1, image: null, variant: null }] }, fulfillments: [],
    phone: o.phone || null, email: o.email || null, shippingAddress: o.ship ? { phone: o.ship } : null, billingAddress: o.bill ? { phone: o.bill } : null,
    customer: o.customer ? { legacyResourceId: String(o.customer) } : null,
  });
  const found = (o, q) => q.split(" OR ").some((t) => [o.phone, o.ship, o.bill, o.note].some((x) => digits(x).includes(t)));
  const answer = (name, v) => {
    if (fail[name]) return { errors: [{ message: fail[name] }] };
    if (name === "RetnerPassOrderRefs") {
      const mine = visible().filter((o) => String(o.customer) === v.id.split("/").pop());
      const size = Number(/first: (\d+)/.exec(v.__q)[1]), from = v.after ? Number(v.after) : 0, page = mine.slice(from, from + size);
      return { data: { customer: { orders: { nodes: page.map(full), pageInfo: { hasNextPage: from + size < mine.length, endCursor: String(from + size) } } } } };
    }
    if (name === "RetnerPassOrdersByPhone") return { data: { orders: { nodes: visible().filter((o) => found(o, v.q)).slice(0, 50).map(full) } } };
    if (name === "RetnerPassCustomersByPhone") {
      const ids = Object.keys(customers).filter((id) => v.q.split(" OR ").some((t) => (customers[id].phones || []).some((p) => digits(p).includes(t))));
      const address = (id, phone, i) => ({
        id: `gid://shopify/MailingAddress/${id}${i}?model_name=CustomerAddress`, firstName: "Name" + id, lastName: "", address1: `${i + 1} Street ${id}`, address2: "", city: "Jaipur",
        province: "Rajasthan", provinceCode: "RJ", zip: "302001", country: "India", countryCodeV2: "IN", phone,
      });
      return { data: { customers: { nodes: ids.slice(0, 5).map((id) => ({ legacyResourceId: id, addressesV2: { nodes: (customers[id].phones || []).map((p, i) => address(id, p, i)) } })) } } };
    }
    if (name === "RetnerPassOrderRefsById" || name === "RetnerPassOrdersById") {
      return { data: { nodes: v.ids.map((gid) => { const o = visible().find((x) => String(x.id) === gid.split("/").pop()); return o ? full(o) : null; }) } };
    }
    if (name === "RetnerPassCustomerByEmail") {
      const id = Object.keys(customers).find((k) => customers[k].email === v.email);
      return { data: { customerByIdentifier: id ? { legacyResourceId: id } : null } };
    }
    if (name === "RetnerPassCustomerEmail") return { data: { customer: { defaultEmailAddress: { emailAddress: (customers[v.id.split("/").pop()] || {}).email || null } } } };
    throw new Error("unexpected query " + name);
  };
  return {
    calls,
    graphql: async (q, opts = {}) => {
      const name = /(?:query|mutation) (\w+)/.exec(q)[1];
      calls.push(name);
      return Response.json(answer(name, { ...(opts.variables || {}), __q: q }));
    },
  };
}

const ME = "+918239061209";
// The case from the store: the number is the phone of customer 1 (one old order) and only an address phone
// on customer 2, who is known by email and has four old orders plus one sent to somebody else.
const realCase = () => ({
  customers: {
    1: { email: "one@example.com", phones: ["+918239061209"] }, 2: { email: "two@example.com", phones: ["8239061209", "9000000002", "+91 82390 61209"] },
    3: { email: "three@example.com", phones: [] }, 4: { email: "four@example.com", phones: ["98239061209"] },   // 4: search finds it, another number
  },
  orders: [
    { id: 1014, customer: 1, days: 1140 },
    { id: 2001, customer: 2, days: 900, ship: "8239061209" },
    { id: 2002, customer: 2, days: 800, ship: "+91 82390 61209" },
    { id: 2003, customer: 2, days: 760, bill: "08239061209", ship: "9000000001" },
    { id: 2596, customer: 2, days: 720, phone: "+918239061209" },
    { id: 2999, customer: 2, days: 700, ship: "9000000002" },                       // customer 2's gift to someone else
    { id: 3001, customer: 3, days: 30, ship: "9111111111", note: "call 8239061209" }, // search finds it, the number is not its phone
    { id: 3002, customer: 3, days: 20, ship: "98239061209" },                          // a longer number that only ends the same
    { id: 4001, customer: 4, days: 10, ship: "98239061209" },
  ],
});

test("every order that carries the proven number is listed, however old, and nobody else's", async () => {
  const admin = fakeShop(realCase());
  const r = await shopperOrders(admin, "1", { phone: ME, customerEmail: "one@example.com", orderIds: [] });
  assert.deepEqual(r.orders.map((o) => o.id), ["2596", "2003", "2002", "2001", "1014"]);
  assert.deepEqual(r.moreOrderIds, []);
  assert.equal(r.orders[0].name, "#2596");
  assert.ok(!admin.calls.includes("RetnerPassCustomerByEmail"), "no email was proven, so no customer is looked up by email");
});

test("without Shopify's all-orders access only the last 60 days exist", async () => {
  const shop = realCase();
  shop.orders.push({ id: 4100, customer: 2, days: 12, ship: "8239061209" });
  const r = await shopperOrders(fakeShop({ ...shop, allOrders: false }), "1", { phone: ME, customerEmail: "one@example.com" });
  assert.deepEqual(r.orders.map((o) => o.id), ["4100"]);
});

test("a long history comes ten at a time, newest first, and the next ids are checked again", async () => {
  const orders = [];
  for (let i = 1; i <= 230; i++) orders.push({ id: 5000 + i, customer: 1, days: i });
  orders.push({ id: 9001, customer: 7, days: 3, ship: "9000000009" }, { id: 9002, customer: 7, days: 3.5, ship: "82390 61209" });
  const admin = fakeShop({ orders, customers: { 1: { email: "one@example.com", phones: [ME] }, 7: { email: "seven@example.com", phones: [] } } });
  const mine = { phone: ME, customerEmail: "one@example.com" };
  const r = await shopperOrders(admin, "1", mine);
  assert.equal(admin.calls.filter((c) => c === "RetnerPassOrderRefs").length, 3, "230 orders are read as three pages of light rows");
  assert.equal(r.orders.length, ORDERS_PAGE);
  assert.deepEqual(r.orders.map((o) => o.id).slice(0, 5), ["5001", "5002", "5003", "9002", "5004"]);
  assert.equal(r.moreOrderIds.length, 231 - ORDERS_PAGE);
  assert.equal(r.moreOrderIds[0], "5010");

  const next = await shopperOrdersByIds(admin, "1", mine, r.moreOrderIds.slice(0, 10));
  assert.deepEqual(next.orders.map((o) => o.id), ["5010", "5011", "5012", "5013", "5014", "5015", "5016", "5017", "5018", "5019"]);

  // A browser that asks for ids it was never given gets only what is the shopper's own.
  const sneaky = await shopperOrdersByIds(admin, "1", mine, ["9001", "5200", "9002", "abc", "1; drop"]);
  assert.deepEqual(sneaky.orders.map((o) => o.id), ["9002", "5200"]);
  const many = await shopperOrdersByIds(admin, "1", mine, orders.map((o) => String(o.id)));
  assert.equal(many.orders.length, ORDERS_PAGE, "never more than one page per request");
  assert.deepEqual((await shopperOrdersByIds(admin, "1", mine, [])).orders, []);
});

test("an email the shopper proved brings that customer's orders; an unproven one does not", async () => {
  const shop = {
    customers: { 1: { email: "", phones: [ME] }, 2: { email: "me@example.com", phones: [] } },
    orders: [{ id: 11, customer: 1, days: 5 }, { id: 21, customer: 2, days: 400, email: "me@example.com" }, { id: 22, customer: 2, days: 500 }, { id: 31, customer: 3, days: 2, email: "me@example.com" }],
  };
  const proved = await shopperOrders(fakeShop(shop), "1", { phone: ME, verifiedEmail: "Me@Example.com", customerEmail: "" });
  assert.deepEqual(proved.orders.map((o) => o.id), ["11", "21", "22"]);
  const notProved = await shopperOrders(fakeShop(shop), "1", { phone: ME, verifiedEmail: null, customerEmail: "" });
  assert.deepEqual(notProved.orders.map((o) => o.id), ["11"]);
  // Order 31 carries the proven email on another customer: it shows once it is known (the backend's webhook ids).
  const known = await shopperOrders(fakeShop(shop), "1", { phone: ME, verifiedEmail: "me@example.com", customerEmail: "", orderIds: ["31", "999"] });
  assert.deepEqual(known.orders.map((o) => o.id), ["31", "11", "21", "22"]);
});

test("orders the backend saw in webhooks are listed only when they carry the proven number", async () => {
  const shop = { customers: { 1: { phones: [ME] } }, orders: [{ id: 41, customer: 5, days: 3, ship: "8239061209" }, { id: 42, customer: 5, days: 2, ship: "9000000000" }] };
  const admin = fakeShop({ ...shop, fail: { RetnerPassOrdersByPhone: "Internal error", RetnerPassCustomersByPhone: "Internal error" } });
  const quiet = console.error; console.error = () => {};
  const r = await shopperOrders(admin, "1", { phone: ME, orderIds: ["41", "42"] });
  console.error = quiet;
  assert.deepEqual(r.orders.map((o) => o.id), ["41"]);
});

test("Shopify's search failing never hides the shopper's own orders; a refused scope is reported", async () => {
  const shop = { customers: { 1: { phones: [ME] } }, orders: [{ id: 51, customer: 1, days: 3 }, { id: 52, customer: 1, days: 300 }] };
  const quiet = console.error; console.error = () => {};
  const a = await shopperOrders(fakeShop({ ...shop, fail: { RetnerPassOrdersByPhone: "Throttled", RetnerPassCustomersByPhone: "Throttled" } }), "1", { phone: ME });
  const b = await shopperOrders(fakeShop({ ...shop, fail: { RetnerPassOrderRefs: "Access denied for orders field." } }), "1", { phone: ME });
  const c = await shopperOrders(fakeShop({ ...shop, fail: { RetnerPassOrdersById: "Throttled" } }), "1", { phone: ME });
  const d = await shopperOrdersByIds(fakeShop({ ...shop, fail: { RetnerPassOrdersById: "Throttled" } }), "1", { phone: ME }, ["51"]);
  console.error = quiet;
  assert.deepEqual(a.orders.map((o) => o.id), ["51", "52"]);
  assert.deepEqual(b, { orders: [], moreOrderIds: [], denied: true });
  assert.deepEqual([c.orders, c.moreOrderIds], [[], []]);
  assert.equal(d.ok, false);
});

test("a session without a proven phone runs no phone search", async () => {
  const admin = fakeShop({ customers: { 1: {} }, orders: [{ id: 61, customer: 1, days: 1 }] });
  const r = await shopperOrders(admin, "1", {});
  assert.deepEqual(r.orders.map((o) => o.id), ["61"]);
  assert.ok(!admin.calls.includes("RetnerPassOrdersByPhone") && !admin.calls.includes("RetnerPassCustomersByPhone"));
});

test("addresses saved with the proven number on other customers are found; other people's are not", async () => {
  const admin = fakeShop(realCase());
  const r = await customersByPhone(admin, ME);
  assert.deepEqual(r.customers.map((c) => c.id), ["1", "2"], "customer 4 has a longer number that only ends the same");
  const two = r.customers[1].addresses;
  assert.deepEqual(two.map((a) => a.address1), ["1 Street 2", "3 Street 2"], "the address with another phone stays out");
  assert.deepEqual([two[0].id, two[0].found, two[0].first_name, two[0].country_code, two[0].province_code, two[0].zip], [null, true, "Name2", "IN", "RJ", "302001"]);
  assert.deepEqual((await customersByPhone(admin, "123")).customers, []);
  assert.ok(!admin.calls.slice(1).length, "a number too short to search asks Shopify nothing");
  const failed = await customersByPhone(fakeShop({ ...realCase(), fail: { RetnerPassCustomersByPhone: "Throttled" } }), ME);
  assert.deepEqual(failed, { customers: [], error: "Throttled" });
});

test("customers already found by phone are not searched for again", async () => {
  const admin = fakeShop(realCase());
  const r = await shopperOrders(admin, "1", { phone: ME, customerEmail: "one@example.com", phoneCustomerIds: ["1", "2"] });
  assert.deepEqual(r.orders.map((o) => o.id), ["2596", "2003", "2002", "2001", "1014"]);
  assert.ok(!admin.calls.includes("RetnerPassCustomersByPhone"));
});
