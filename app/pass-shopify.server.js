// Retner Pass: the Shopify side of the storefront login.
// The backend proves who the shopper is (a code sent to their phone) and keeps
// the session. Only this app holds the Admin API token, so everything that
// reads or writes the Shopify customer lives here: find or create the customer
// for a verified phone, their addresses and recent orders, and edits made on
// the account page.
//
// Needs the optional scopes below and Shopify's Protected Customer Data
// approval (name, phone, email, address). Until both are there the login still
// works; the account page just has no addresses and orders.
import { unauthenticated } from "./shopify.server";
import { backendFetch } from "./backend.server";
import { cleanOrderIds, ownsOrder } from "./pass-orders";

export const CUSTOMER_SCOPES = ["read_customers", "write_customers"];
export const ORDER_SCOPES = ["read_orders"];
export const PASS_SCOPES = [...CUSTOMER_SCOPES, ...ORDER_SCOPES];
export const NEW_CUSTOMER_TAG = "Retner Pass";

const DENIED = /access denied|not approved|protected customer data|required access|access scope/i;
export const DENIED_MESSAGE = "Shopify has not given this app access to customers and orders yet.";

const ADDRESS = `id firstName lastName address1 address2 city province provinceCode zip country countryCodeV2 phone`;
const CUSTOMER = `id legacyResourceId firstName lastName numberOfOrders
  defaultEmailAddress { emailAddress }
  defaultPhoneNumber { phoneNumber }`;

function messageOf(e) {
  const list = e?.body?.errors?.graphQLErrors || e?.graphQLErrors || (Array.isArray(e?.body?.errors) ? e.body.errors : null);
  if (Array.isArray(list) && list.length) return list.map((x) => x.message || String(x)).join("; ");
  return String((e && e.message) || e || "Shopify error");
}

// Runs one Admin GraphQL call. Returns { data } or { error, denied }; never throws.
async function run(admin, query, variables) {
  try {
    const res = await admin.graphql(query, variables ? { variables } : undefined);
    const body = await res.json();
    if (body.errors && body.errors.length) {
      const error = body.errors.map((e) => e.message).join("; ");
      return { error, denied: DENIED.test(error) };
    }
    return { data: body.data || {} };
  } catch (e) {
    const error = messageOf(e);
    return { error, denied: DENIED.test(error) };
  }
}

async function adminOf(shop) {
  try {
    const { admin, session } = await unauthenticated.admin(shop);
    const scope = String((session && session.scope) || "").split(",").map((s) => s.trim());
    // write_x includes read_x in Shopify's scope list.
    const has = (s) => scope.includes(s) || (s.startsWith("read_") && scope.includes("write_" + s.slice(5)));
    return { admin, customers: CUSTOMER_SCOPES.every(has), orders: ORDER_SCOPES.every(has) };
  } catch (e) {
    console.error("Pass: no offline session for", shop, e.message);
    return null;
  }
}

// ------------------------------------------------------------------ access state
// What the app may do on this shop; the backend keeps it for the dashboard and
// the storefront script. Told to the backend only when it changes.
const told = new Map();
async function report(shop, state) {
  const key = JSON.stringify(state);
  const last = told.get(shop);
  if (last && last.key === key && Date.now() - last.at < 6 * 3600e3) return;
  told.set(shop, { key, at: Date.now() });
  await backendFetch(shop, "/my-store/pass/shopify-state", { method: "POST", body: state }).catch(() => null);
}

// Asks Shopify directly (two tiny queries). Used by the app's Login page.
export async function checkAccess(shop, given) {
  const ctx = given ? { admin: given, customers: true, orders: true } : await adminOf(shop);
  if (!ctx) return { customers: false, orders: false, error: "The app is not connected to this shop." };
  const [c, o] = await Promise.all([
    run(ctx.admin, `#graphql
      query RetnerPassCustomersProbe { customers(first: 1) { nodes { id firstName defaultPhoneNumber { phoneNumber } defaultEmailAddress { emailAddress } defaultAddress { address1 } } } }`),
    run(ctx.admin, `#graphql
      query RetnerPassOrdersProbe { orders(first: 1) { nodes { id } } }`),
  ]);
  const state = { customers: !c.error, orders: !o.error, error: c.error || o.error ? String(c.error || o.error).slice(0, 200) : null };
  state.needsApproval = /not approved|protected customer data/i.test(state.error || "");
  await report(shop, { customers: state.customers, orders: state.orders, error: state.error });
  return state;
}

// ------------------------------------------------------------------ customer
const numeric = (gid) => { const m = /\/(\d+)(\?|$)/.exec(String(gid || "")); return m ? m[1] : null; };
const customerGid = (id) => `gid://shopify/Customer/${id}`;
const ADDRESS_ID = /^gid:\/\/shopify\/MailingAddress\/\d+(\?model_name=CustomerAddress)?$/;

function customerOut(c) {
  if (!c) return null;
  return {
    id: String(c.legacyResourceId || numeric(c.id) || ""), first_name: c.firstName || "", last_name: c.lastName || "",
    email: c.defaultEmailAddress?.emailAddress || "", phone: c.defaultPhoneNumber?.phoneNumber || "", orders_count: Number(c.numberOfOrders || 0),
  };
}
function addressOut(a, defaultId) {
  return {
    id: a.id, first_name: a.firstName || "", last_name: a.lastName || "", address1: a.address1 || "", address2: a.address2 || "", city: a.city || "",
    province: a.province || "", province_code: a.provinceCode || "", zip: a.zip || "", country: a.country || "", country_code: a.countryCodeV2 || "",
    phone: a.phone || "", is_default: !!defaultId && numeric(a.id) === numeric(defaultId),
  };
}

// The Shopify customer for a phone the shopper has just proven. Creates one
// when the store has none (so the merchant sees every login in Shopify admin).
// Returns { ok, customer, created } or { ok: false, error, denied }.
export async function findOrCreateCustomer(shop, { phone, firstName, lastName, consent }) {
  const ctx = await adminOf(shop);
  if (!ctx) return { ok: false, error: "not connected" };
  if (!ctx.customers) return { ok: false, denied: true, error: "scope" };
  const find = () => run(ctx.admin, `#graphql
    query RetnerPassCustomerByPhone($phone: String!) { customerByIdentifier(identifier: { phoneNumber: $phone }) { ${CUSTOMER} } }`, { phone });
  let r = await find();
  if (r.error) { if (r.denied) await report(shop, { customers: false, orders: false, error: r.error.slice(0, 200) }); return { ok: false, error: r.error, denied: r.denied }; }
  if (r.data.customerByIdentifier) return { ok: true, created: false, customer: customerOut(r.data.customerByIdentifier) };

  const input = { phone, tags: [NEW_CUSTOMER_TAG] };
  if (firstName) input.firstName = firstName;
  if (lastName) input.lastName = lastName;
  if (consent) input.smsMarketingConsent = { marketingState: "SUBSCRIBED", marketingOptInLevel: "SINGLE_OPT_IN", consentUpdatedAt: new Date().toISOString() };
  const made = await run(ctx.admin, `#graphql
    mutation RetnerPassCustomerCreate($input: CustomerInput!) { customerCreate(input: $input) { customer { ${CUSTOMER} } userErrors { field message } } }`, { input });
  if (made.error) return { ok: false, error: made.error, denied: made.denied };
  const out = made.data.customerCreate || {};
  if (out.customer) return { ok: true, created: true, customer: customerOut(out.customer) };
  // Someone created it a moment ago (two tabs, or an order just came in).
  r = await find();
  if (r.data && r.data.customerByIdentifier) return { ok: true, created: false, customer: customerOut(r.data.customerByIdentifier) };
  return { ok: false, error: (out.userErrors || []).map((e) => e.message).join("; ") || "Shopify did not create the customer" };
}

const ORDER = `id name processedAt cancelledAt displayFinancialStatus displayFulfillmentStatus statusPageUrl subtotalLineItemsQuantity
  currentTotalPriceSet { presentmentMoney { amount currencyCode } }
  lineItems(first: 6) { nodes { title variantTitle quantity image { url(transform: { maxWidth: 160, maxHeight: 160 }) } variant { legacyResourceId availableForSale } } }
  fulfillments(first: 3) { trackingInfo { company number url } }`;

function orderOut(o) {
  const money = o.currentTotalPriceSet?.presentmentMoney || {};
  const items = (o.lineItems?.nodes || []).map((l) => ({
    title: l.title || "", variant: l.variantTitle || "", quantity: Number(l.quantity || 1), image: l.image?.url || "",
    variant_id: l.variant?.legacyResourceId ? String(l.variant.legacyResourceId) : null, available: !!l.variant?.availableForSale,
  }));
  let tracking = null;
  for (const f of o.fulfillments || []) for (const t of f.trackingInfo || []) if (!tracking && (t.url || t.number)) tracking = { company: t.company || "", number: t.number || "", url: t.url || "" };
  return {
    id: numeric(o.id), name: o.name, at: o.processedAt, cancelled: !!o.cancelledAt, payment: o.displayFinancialStatus || "", fulfillment: o.displayFulfillmentStatus || "",
    total: money.amount || "0", currency: money.currencyCode || "", item_count: Number(o.subtotalLineItemsQuantity || 0), items, tracking, status_url: o.statusPageUrl || "",
  };
}

async function ordersOf(admin, customerId) {
  const r = await run(admin, `#graphql
    query RetnerPassOrders($id: ID!) { customer(id: $id) { orders(first: 10, reverse: true, sortKey: PROCESSED_AT) { nodes { ${ORDER} } } } }`, { id: customerGid(customerId) });
  if (r.error) return { error: r.error, denied: r.denied };
  return { orders: (r.data.customer?.orders?.nodes || []).map(orderOut) };
}

// Orders the backend tied to this shopper from the store's order webhooks. They can sit on another Shopify
// customer (known by email, the phone only on the address), so each one is checked here: it is listed only
// when it carries the phone or the email the shopper has proven. An order Shopify no longer gives (older
// than its 60-day window without read_all_orders) simply comes back empty.
async function ordersByIds(admin, ids, proven) {
  if (!ids.length) return { orders: [] };
  const r = await run(admin, `#graphql
    query RetnerPassOrdersById($ids: [ID!]!) { nodes(ids: $ids) { ... on Order { ${ORDER} phone email shippingAddress { phone } billingAddress { phone } } } }`,
    { ids: ids.map((id) => `gid://shopify/Order/${id}`) });
  if (r.error) return { error: r.error, denied: r.denied };
  return { orders: (r.data.nodes || []).filter((o) => o && o.id && ownsOrder(o, proven)).map(orderOut) };
}

// Everything the account page shows from Shopify.
// `verifiedEmail`: an email the shopper proved with a code. Orders placed with
// that email as another Shopify customer (guest checkouts) are listed too.
// `phone` (proven by the login code) and `orderIds` (from the backend): see ordersByIds.
export async function accountData(shop, customerId, { verifiedEmail, phone, orderIds } = {}) {
  const ctx = await adminOf(shop);
  const access = { customers: !!(ctx && ctx.customers), orders: !!(ctx && ctx.orders) };
  if (!ctx || !customerId || !access.customers) return { access, customer: null, addresses: [], orders: [] };
  const c = await run(ctx.admin, `#graphql
    query RetnerPassAccount($id: ID!) { customer(id: $id) { ${CUSTOMER} defaultAddress { id } addressesV2(first: 20) { nodes { ${ADDRESS} } } } }`, { id: customerGid(customerId) });
  if (c.error) {
    if (c.denied) { access.customers = false; access.orders = false; await report(shop, { customers: false, orders: false, error: c.error.slice(0, 200) }); }
    else console.error("Pass account error:", c.error);
    return { access, customer: null, addresses: [], orders: [], error: c.denied ? null : "shopify" };
  }
  const node = c.data.customer;
  if (!node) return { access, customer: null, addresses: [], orders: [], gone: true };
  const customer = customerOut(node);
  const addresses = (node.addressesV2?.nodes || []).map((a) => addressOut(a, node.defaultAddress?.id)).sort((a, b) => Number(b.is_default) - Number(a.is_default));

  let orders = [];
  if (access.orders) {
    const ids = [customerId];
    const email = String(verifiedEmail || "").toLowerCase();
    if (email && email !== customer.email.toLowerCase()) {
      const other = await run(ctx.admin, `#graphql
        query RetnerPassCustomerByEmail($email: String!) { customerByIdentifier(identifier: { emailAddress: $email }) { legacyResourceId } }`, { email });
      const otherId = other.data?.customerByIdentifier?.legacyResourceId;
      if (otherId && String(otherId) !== String(customerId)) ids.push(String(otherId));
    }
    const lists = await Promise.all(ids.map((id) => ordersOf(ctx.admin, id)));
    if (lists[0].error) {
      if (lists[0].denied) access.orders = false; else console.error("Pass orders error:", lists[0].error);
    }
    const seen = new Set();
    for (const l of lists) for (const o of l.orders || []) if (!seen.has(o.id)) { seen.add(o.id); orders.push(o); }
    const extra = await ordersByIds(ctx.admin, cleanOrderIds(orderIds).filter((id) => !seen.has(id)), { phone, email });
    if (extra.error && !extra.denied) console.error("Pass orders by id error:", extra.error);
    for (const o of extra.orders || []) if (!seen.has(o.id)) { seen.add(o.id); orders.push(o); }
    orders.sort((a, b) => new Date(b.at) - new Date(a.at));
    orders = orders.slice(0, 10);
  }
  await report(shop, { customers: access.customers, orders: access.orders, error: null });
  return { access, customer, addresses, orders };
}

// ------------------------------------------------------------------ edits from the account page
const clean = (v, n) => (typeof v === "string" ? v.replace(/[\u0000-\u001f\u007f]/g, " ").trim().slice(0, n) : "");
const userError = (out) => (out?.userErrors || []).map((e) => e.message).join(" ") || null;

export function addressInput(a) {
  const input = {
    firstName: clean(a.first_name, 60), lastName: clean(a.last_name, 60), address1: clean(a.address1, 120), address2: clean(a.address2, 120),
    city: clean(a.city, 60), zip: clean(a.zip, 12), phone: clean(a.phone, 20),
  };
  const country = clean(a.country_code, 2).toUpperCase(), province = clean(a.province_code, 6).toUpperCase();
  if (/^[A-Z]{2}$/.test(country)) input.countryCode = country;
  if (/^[A-Z0-9]{1,6}$/.test(province)) input.provinceCode = province;
  if (!input.phone) delete input.phone;
  const missing = [["address1", "the address"], ["city", "the city"], ["zip", "the PIN / ZIP code"], ["countryCode", "the country"]].filter(([k]) => !input[k]).map(([, label]) => label);
  if (!input.firstName && !input.lastName) missing.unshift("the name");
  return { input, missing };
}

export async function saveAddress(shop, customerId, { id, address, makeDefault }) {
  const ctx = await adminOf(shop);
  if (!ctx || !ctx.customers) return { ok: false, denied: true, error: DENIED_MESSAGE };
  const { input, missing } = addressInput(address || {});
  if (missing.length) return { ok: false, error: `Please enter ${missing.join(", ")}.` };
  if (id && !ADDRESS_ID.test(id)) return { ok: false, error: "This address could not be found." };
  const r = id
    ? await run(ctx.admin, `#graphql
        mutation RetnerPassAddressUpdate($customerId: ID!, $addressId: ID!, $address: MailingAddressInput!, $def: Boolean) {
          customerAddressUpdate(customerId: $customerId, addressId: $addressId, address: $address, setAsDefault: $def) { address { id } userErrors { field message } } }`,
        { customerId: customerGid(customerId), addressId: id, address: input, def: makeDefault ? true : null })
    : await run(ctx.admin, `#graphql
        mutation RetnerPassAddressCreate($customerId: ID!, $address: MailingAddressInput!, $def: Boolean) {
          customerAddressCreate(customerId: $customerId, address: $address, setAsDefault: $def) { address { id } userErrors { field message } } }`,
        { customerId: customerGid(customerId), address: input, def: makeDefault ? true : null });
  if (r.error) return { ok: false, denied: r.denied, error: r.denied ? DENIED_MESSAGE : "We could not save the address. Please try again." };
  const out = r.data.customerAddressUpdate || r.data.customerAddressCreate;
  const err = userError(out);
  return err ? { ok: false, error: err } : { ok: true };
}

export async function deleteAddress(shop, customerId, id) {
  const ctx = await adminOf(shop);
  if (!ctx || !ctx.customers) return { ok: false, denied: true, error: DENIED_MESSAGE };
  if (!ADDRESS_ID.test(String(id || ""))) return { ok: false, error: "This address could not be found." };
  const r = await run(ctx.admin, `#graphql
    mutation RetnerPassAddressDelete($customerId: ID!, $addressId: ID!) { customerAddressDelete(customerId: $customerId, addressId: $addressId) { deletedAddressId userErrors { field message } } }`,
    { customerId: customerGid(customerId), addressId: id });
  if (r.error) return { ok: false, denied: r.denied, error: r.denied ? DENIED_MESSAGE : "We could not remove the address. Please try again." };
  const err = userError(r.data.customerAddressDelete);
  return err ? { ok: false, error: err } : { ok: true };
}

export async function setDefaultAddress(shop, customerId, id) {
  const ctx = await adminOf(shop);
  if (!ctx || !ctx.customers) return { ok: false, denied: true, error: DENIED_MESSAGE };
  if (!ADDRESS_ID.test(String(id || ""))) return { ok: false, error: "This address could not be found." };
  const r = await run(ctx.admin, `#graphql
    mutation RetnerPassAddressDefault($customerId: ID!, $addressId: ID!) { customerUpdateDefaultAddress(customerId: $customerId, addressId: $addressId) { customer { id } userErrors { field message } } }`,
    { customerId: customerGid(customerId), addressId: id });
  if (r.error) return { ok: false, denied: r.denied, error: r.denied ? DENIED_MESSAGE : "We could not update the address. Please try again." };
  const err = userError(r.data.customerUpdateDefaultAddress);
  return err ? { ok: false, error: err } : { ok: true };
}

// Name and (proven) email back to the Shopify customer. Returns { ok, taken? }.
export async function updateCustomer(shop, customerId, { firstName, lastName, email }) {
  const ctx = await adminOf(shop);
  if (!ctx || !ctx.customers || !customerId) return { ok: false, denied: true };
  const input = { id: customerGid(customerId) };
  if (firstName !== undefined) input.firstName = clean(firstName, 80);
  if (lastName !== undefined) input.lastName = clean(lastName, 80);
  if (email) input.email = clean(email, 200);
  const r = await run(ctx.admin, `#graphql
    mutation RetnerPassCustomerUpdate($input: CustomerInput!) { customerUpdate(input: $input) { customer { id } userErrors { field message } } }`, { input });
  if (r.error) return { ok: false, denied: r.denied, error: r.error };
  const err = userError(r.data.customerUpdate);
  if (err) return { ok: false, error: err, taken: /taken|already/i.test(err) };
  return { ok: true };
}

// The shopper ticked the offers box: Shopify's own SMS marketing consent follows.
export async function markSmsConsent(shop, customerId) {
  const ctx = await adminOf(shop);
  if (!ctx || !ctx.customers || !customerId) return { ok: false };
  const r = await run(ctx.admin, `#graphql
    mutation RetnerPassSmsConsent($input: CustomerSmsMarketingConsentUpdateInput!) { customerSmsMarketingConsentUpdate(input: $input) { userErrors { field message } } }`,
    { input: { customerId: customerGid(customerId), smsMarketingConsent: { marketingState: "SUBSCRIBED", marketingOptInLevel: "SINGLE_OPT_IN", consentUpdatedAt: new Date().toISOString() } } });
  return { ok: !r.error && !userError(r.data?.customerSmsMarketingConsentUpdate) };
}
