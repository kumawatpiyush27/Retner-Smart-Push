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
import { ADDRESS, addressOut, customerGid, numeric, run } from "./pass-graphql";
import { ORDERS_PAGE, customersByPhone, shopperOrders, shopperOrdersByIds } from "./pass-order-list";
import { newAddresses } from "./pass-orders";

export const CUSTOMER_SCOPES = ["read_customers", "write_customers"];
export const ORDER_SCOPES = ["read_orders"];
export const PASS_SCOPES = [...CUSTOMER_SCOPES, ...ORDER_SCOPES];
// Shopify gives an app only the last 60 days of orders. This scope (Shopify approves it per app, the merchant
// then allows it) opens every older order to the same queries; nothing else in the code changes with it.
export const ALL_ORDERS_SCOPE = "read_all_orders";
export { ORDERS_PAGE };
export const NEW_CUSTOMER_TAG = "Retner Pass";

export const DENIED_MESSAGE = "Shopify has not given this app access to customers and orders yet.";

const CUSTOMER = `id legacyResourceId firstName lastName numberOfOrders
  defaultEmailAddress { emailAddress }
  defaultPhoneNumber { phoneNumber }`;

async function adminOf(shop) {
  try {
    const { admin, session } = await unauthenticated.admin(shop);
    const scope = String((session && session.scope) || "").split(",").map((s) => s.trim());
    // write_x includes read_x in Shopify's scope list.
    const has = (s) => scope.includes(s) || (s.startsWith("read_") && scope.includes("write_" + s.slice(5)));
    return { admin, customers: CUSTOMER_SCOPES.every(has), orders: ORDER_SCOPES.every(has), allOrders: scope.includes(ALL_ORDERS_SCOPE) };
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
const ADDRESS_ID = /^gid:\/\/shopify\/MailingAddress\/\d+(\?model_name=CustomerAddress)?$/;

function customerOut(c) {
  if (!c) return null;
  return {
    id: String(c.legacyResourceId || numeric(c.id) || ""), first_name: c.firstName || "", last_name: c.lastName || "",
    email: c.defaultEmailAddress?.emailAddress || "", phone: c.defaultPhoneNumber?.phoneNumber || "", orders_count: Number(c.numberOfOrders || 0),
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

// Everything the account page shows from Shopify.
// `verifiedEmail`: an email the shopper proved with a code. `phone`: proven by the login code.
// `orderIds`: orders the backend tied to this shopper from the store's order webhooks.
// Orders: see pass-order-list.js. The first ORDERS_PAGE come in full, the rest as `moreOrderIds` (moreOrders).
// `foundAddresses`: addresses saved with the proven number on other Shopify customers (a guest checkout by
// email). They are shown for the shopper to save as their own; the other customer is never changed.
export async function accountData(shop, customerId, { verifiedEmail, phone, orderIds } = {}) {
  const ctx = await adminOf(shop);
  const access = { customers: !!(ctx && ctx.customers), orders: !!(ctx && ctx.orders), all_orders: !!(ctx && ctx.orders && ctx.allOrders) };
  const none = { access, customer: null, addresses: [], foundAddresses: [], orders: [], moreOrderIds: [] };
  if (!ctx || !customerId || !access.customers) return none;
  const [c, near] = await Promise.all([
    run(ctx.admin, `#graphql
      query RetnerPassAccount($id: ID!) { customer(id: $id) { ${CUSTOMER} defaultAddress { id } addressesV2(first: 20) { nodes { ${ADDRESS} } } } }`, { id: customerGid(customerId) }),
    phone ? customersByPhone(ctx.admin, phone) : { customers: [] },
  ]);
  if (c.error) {
    if (c.denied) { access.customers = false; access.orders = false; access.all_orders = false; await report(shop, { customers: false, orders: false, error: c.error.slice(0, 200) }); }
    else console.error("Pass account error:", c.error);
    return { ...none, error: c.denied ? null : "shopify" };
  }
  const node = c.data.customer;
  if (!node) return { ...none, gone: true };
  const customer = customerOut(node);
  const addresses = (node.addressesV2?.nodes || []).map((a) => addressOut(a, node.defaultAddress?.id)).sort((a, b) => Number(b.is_default) - Number(a.is_default));

  if (near.error) console.error("Pass customers by phone error:", near.error);
  const others = near.customers.filter((x) => x.id !== String(customerId));
  const foundAddresses = newAddresses(others.flatMap((x) => x.addresses), addresses);

  let orders = [], moreOrderIds = [];
  if (access.orders) {
    const list = await shopperOrders(ctx.admin, customerId, { verifiedEmail, phone, orderIds, customerEmail: customer.email, phoneCustomerIds: others.map((x) => x.id) });
    if (list.denied) { access.orders = false; access.all_orders = false; }
    orders = list.orders; moreOrderIds = list.moreOrderIds;
  }
  await report(shop, { customers: access.customers, orders: access.orders, error: null });
  return { access, customer, addresses, foundAddresses, orders, moreOrderIds };
}

// "Show more orders" on the account page: the next ids of the list it already holds.
export async function moreOrders(shop, customerId, mine, ids) {
  const ctx = await adminOf(shop);
  if (!ctx || !customerId || !ctx.customers || !ctx.orders) return { ok: false, orders: [] };
  return shopperOrdersByIds(ctx.admin, customerId, mine, ids);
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
