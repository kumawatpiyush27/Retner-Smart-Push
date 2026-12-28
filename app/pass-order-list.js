// Retner Pass: which orders a logged-in shopper sees on the account page, read from Shopify's Admin API.
//
// The whole list is put together first as light { id, date } rows, newest first, from:
//   1. the shopper's own Shopify customer (and the customer holding an email they proved),
//   2. orders that carry the proven phone although they sit on another customer (found with Shopify's search),
//   3. orders the backend tied to the shopper from the store's order webhooks.
// Then only one page is read in full; the page asks for the next ids ("Show more orders").
// How far back the list goes is Shopify's decision: the last 60 days, or everything once the shop has
// allowed read_all_orders. Takes `admin` as an argument (no Shopify imports), so tests use a stand-in.
import { cleanOrderIds, mayShow, newestFirst, ownsOrder, phoneTerms, samePhone } from "./pass-orders";
import { ADDRESS, addressOut, customerGid, numeric, run } from "./pass-graphql";

export const ORDERS_PAGE = 10;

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

const OWNER = `phone email shippingAddress { phone } billingAddress { phone }`;
const refOut = (o) => ({ id: numeric(o.id), at: o.processedAt });

// Every order of one Shopify customer, newest first, as { id, at }. `proven` given: the customer is not the
// shopper's own, so only orders carrying the proven phone or email are kept.
async function refsOfCustomer(admin, customerId, proven) {
  const refs = [];
  let after = null;
  for (let page = 0; page < 5; page++) {
    const r = await run(admin, `#graphql
      query RetnerPassOrderRefs($id: ID!, $after: String) { customer(id: $id) { orders(first: ${proven ? 50 : 100}, after: $after, reverse: true, sortKey: PROCESSED_AT) {
        nodes { id processedAt ${proven ? OWNER : ""} } pageInfo { hasNextPage endCursor } } } }`, { id: customerGid(customerId), after });
    if (r.error) return { refs, error: r.error, denied: r.denied };
    const list = r.data.customer?.orders;
    for (const o of list?.nodes || []) if (!proven || ownsOrder(o, proven)) refs.push(refOut(o));
    if (!list?.pageInfo?.hasNextPage) break;
    after = list.pageInfo.endCursor;
  }
  return { refs };
}

// Shopify customers its plain search finds for the proven number (Shopify has no filter for the phone on an
// address). A customer counts only when one of its addresses really carries the number; those addresses come
// back with it: [{ id, addresses: [...] }]. The shopper's own customer may be among them.
export async function customersByPhone(admin, phone) {
  const q = phoneTerms(phone).join(" OR ");
  if (!q) return { customers: [] };
  const r = await run(admin, `#graphql
    query RetnerPassCustomersByPhone($q: String!) { customers(first: 5, query: $q) { nodes { legacyResourceId addressesV2(first: 10) { nodes { ${ADDRESS} } } } } }`, { q });
  if (r.error) return { customers: [], error: r.error };
  const customers = [];
  for (const c of r.data.customers?.nodes || []) {
    const mine = (c.addressesV2?.nodes || []).filter((a) => samePhone(phone, a.phone));
    // The id of another customer's address is of no use to the shopper (they cannot edit it), so it stays here.
    if (c.legacyResourceId && mine.length) customers.push({ id: String(c.legacyResourceId), addresses: mine.map((a) => ({ ...addressOut(a, null), id: null, found: true })) });
  }
  return { customers };
}

// Orders that carry the proven number although they sit on another Shopify customer (a guest checkout by
// email, the number only on the address). Shopify has no phone filter for orders either, so candidates come
// from its plain search and from the customers found above, and each order is checked here.
async function refsByPhone(admin, phone, skipCustomers, phoneCustomerIds) {
  const q = phoneTerms(phone).join(" OR ");
  if (!q) return { refs: [] };
  const proven = { phone };
  const [o, c] = await Promise.all([
    run(admin, `#graphql
      query RetnerPassOrdersByPhone($q: String!) { orders(first: 50, query: $q, reverse: true, sortKey: PROCESSED_AT) { nodes { id processedAt ${OWNER} } } }`, { q }),
    phoneCustomerIds ? { customers: phoneCustomerIds.map((id) => ({ id: String(id) })) } : customersByPhone(admin, phone),
  ]);
  const refs = (o.data?.orders?.nodes || []).filter((x) => ownsOrder(x, proven)).map(refOut);
  const others = c.customers.map((x) => x.id).filter((id) => id && !skipCustomers.includes(id)).slice(0, 3);
  const lists = await Promise.all(others.map((id) => refsOfCustomer(admin, id, proven)));
  for (const l of lists) refs.push(...l.refs);
  const error = o.error || c.error || lists.map((l) => l.error).find(Boolean) || null;
  return { refs, error };
}

// Orders the backend tied to this shopper from the store's order webhooks: kept when they carry what was proven.
async function refsByIds(admin, ids, proven) {
  if (!ids.length) return { refs: [] };
  const r = await run(admin, `#graphql
    query RetnerPassOrderRefsById($ids: [ID!]!) { nodes(ids: $ids) { ... on Order { id processedAt ${OWNER} } } }`, { ids: ids.map((id) => `gid://shopify/Order/${id}`) });
  if (r.error) return { refs: [], error: r.error };
  return { refs: (r.data.nodes || []).filter((o) => o && o.id && ownsOrder(o, proven)).map(refOut) };
}

// Full order cards for these ids. Every one is checked again: it is listed only when it sits on one of the
// shopper's own Shopify customers or carries the phone or email they proved. An order Shopify no longer gives
// (older than its 60-day window without read_all_orders) simply comes back empty.
async function ordersByIds(admin, ids, owner) {
  if (!ids.length) return { orders: [] };
  const r = await run(admin, `#graphql
    query RetnerPassOrdersById($ids: [ID!]!) { nodes(ids: $ids) { ... on Order { ${ORDER} ${OWNER} customer { legacyResourceId } } } }`,
    { ids: ids.map((id) => `gid://shopify/Order/${id}`) });
  if (r.error) return { error: r.error, denied: r.denied };
  return { orders: (r.data.nodes || []).filter((o) => o && o.id && mayShow(o, owner)).map(orderOut).sort((a, b) => new Date(b.at) - new Date(a.at)) };
}

// Whose orders the shopper may see: their own Shopify customer, the customer that holds an email they proved
// (guest checkouts), and any order carrying the phone or that email.
async function ownerOf(admin, customerId, { verifiedEmail, phone, customerEmail } = {}) {
  const owner = { customerIds: [String(customerId)], phone: phone || null, email: String(verifiedEmail || "").trim().toLowerCase() || null };
  if (owner.email && owner.email !== String(customerEmail || "").toLowerCase()) {
    const other = await run(admin, `#graphql
      query RetnerPassCustomerByEmail($email: String!) { customerByIdentifier(identifier: { emailAddress: $email }) { legacyResourceId } }`, { email: owner.email });
    const otherId = other.data?.customerByIdentifier?.legacyResourceId;
    if (otherId && String(otherId) !== String(customerId)) owner.customerIds.push(String(otherId));
  }
  return owner;
}

// The account page's orders: { orders (first page, full), moreOrderIds (the rest, newest first), denied }.
// mine: { verifiedEmail, phone, orderIds, customerEmail, phoneCustomerIds (customersByPhone already asked) }
export async function shopperOrders(admin, customerId, mine = {}) {
  const owner = await ownerOf(admin, customerId, mine);
  const proven = { phone: owner.phone, email: owner.email };
  const [own, byPhone, fromBackend] = await Promise.all([
    Promise.all(owner.customerIds.map((id) => refsOfCustomer(admin, id))),
    owner.phone ? refsByPhone(admin, owner.phone, owner.customerIds, mine.phoneCustomerIds) : { refs: [] },
    refsByIds(admin, cleanOrderIds(mine.orderIds), proven),
  ]);
  if (own[0].error && own[0].denied) return { orders: [], moreOrderIds: [], denied: true };
  for (const [what, error] of [["own", own.map((l) => l.error).find(Boolean)], ["by phone", byPhone.error], ["by id", fromBackend.error]]) {
    if (error) console.error(`Pass orders (${what}) error:`, error);
  }
  const ids = newestFirst([...own.map((l) => l.refs), byPhone.refs, fromBackend.refs]);
  const first = await ordersByIds(admin, ids.slice(0, ORDERS_PAGE), owner);
  if (first.error) console.error("Pass order cards error:", first.error);
  return { orders: first.orders || [], moreOrderIds: first.error ? [] : ids.slice(ORDERS_PAGE) };
}

// The next orders of that list. The ids come from the shopper's browser, so nothing is taken on trust:
// each order is checked against the session's customer, phone and proven email again.
export async function shopperOrdersByIds(admin, customerId, mine = {}, ids) {
  const wanted = cleanOrderIds(ids, ORDERS_PAGE);
  if (!wanted.length) return { ok: true, orders: [] };
  const me = await run(admin, `#graphql
    query RetnerPassCustomerEmail($id: ID!) { customer(id: $id) { defaultEmailAddress { emailAddress } } }`, { id: customerGid(customerId) });
  const owner = await ownerOf(admin, customerId, { ...mine, customerEmail: me.data?.customer?.defaultEmailAddress?.emailAddress || "" });
  const r = await ordersByIds(admin, wanted, owner);
  if (r.error) { console.error("Pass more orders error:", r.error); return { ok: false, orders: [] }; }
  return { ok: true, orders: r.orders };
}
