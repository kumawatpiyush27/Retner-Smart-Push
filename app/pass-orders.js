// Which Shopify orders belong to a logged-in shopper (pure helpers, no Shopify calls).
//
// In many stores the customer record is known by email and the mobile number is only on the order or its
// address, so a login by phone finds a customer without those orders. An order is the shopper's own when it
// carries the phone they proved with a code, or the email they proved with a code.

const digits = (s) => String(s == null ? "" : s).replace(/\D/g, "");

// `proven` is E.164 (+919876543210). `other` is whatever the order holds: "+91 98765 43210", "09876543210", "98765-43210".
export function samePhone(proven, other) {
  const p = digits(proven), o = digits(other).replace(/^0+/, "");
  if (p.length < 8 || o.length < 8) return false;
  if (p === o) return true;
  // A national number (no country code): at least 10 digits, the whole tail of the proven number, only a country code in front.
  return o.length >= 10 && p.endsWith(o) && p.length - o.length <= 3;
}

// order: { phone, email, shippingAddress: { phone }, billingAddress: { phone } }
export function ownsOrder(order, { phone, email } = {}) {
  if (!order) return false;
  if (phone && [order.phone, order.shippingAddress && order.shippingAddress.phone, order.billingAddress && order.billingAddress.phone].some((x) => samePhone(phone, x))) return true;
  const mail = String(email || "").trim().toLowerCase();
  return !!mail && String(order.email || "").trim().toLowerCase() === mail;
}

// An order may be shown when it sits on one of the shopper's own Shopify customers, or carries what they proved.
// owner: { customerIds: ["123"], phone, email }
export function mayShow(order, owner = {}) {
  if (!order) return false;
  const cid = order.customer && order.customer.legacyResourceId ? String(order.customer.legacyResourceId) : "";
  if (cid && (owner.customerIds || []).map(String).includes(cid)) return true;
  return ownsOrder(order, owner);
}

// What to type into Shopify's search for a proven number: the whole number and the number without its country
// code, the two ways stores keep it. Shopify's search only brings candidates; every order is still checked.
export function phoneTerms(proven) {
  const d = digits(proven);
  if (d.length < 8) return [];
  return d.length > 10 ? [d, d.slice(-10)] : [d];
}

// refs: [{ id: "123", at: "2024-12-30T10:00:00Z" }] from several lists. One id once, newest first.
export function newestFirst(lists, max = 500) {
  const at = new Map();
  for (const list of lists) for (const r of list || []) {
    const id = String((r && r.id) || "");
    if (!/^\d{1,20}$/.test(id)) continue;
    const t = Date.parse(r.at) || 0;
    if (!at.has(id) || t > at.get(id)) at.set(id, t);
  }
  return [...at.entries()].sort((a, b) => b[1] - a[1] || (BigInt(b[0]) > BigInt(a[0]) ? 1 : -1)).slice(0, max).map(([id]) => id);
}

// Addresses found on other Shopify customers with the proven number: one street address once, and not one the
// shopper already has. Each is { address1, zip, ... } as the account page gets it.
export function newAddresses(found, own = [], max = 10) {
  const key = (a) => [a && a.address1, a && a.zip].map((x) => String(x || "").toLowerCase().replace(/[^a-z0-9]/g, "")).join("|");
  const seen = new Set((own || []).map(key));
  const out = [];
  for (const a of found || []) {
    const k = key(a);
    if (k === "|" || seen.has(k)) continue;
    seen.add(k); out.push(a);
    if (out.length >= max) break;
  }
  return out;
}

export const cleanOrderIds = (list, max = 20) => [...new Set((Array.isArray(list) ? list : []).map((x) => String(x)).filter((x) => /^\d{1,20}$/.test(x)))].slice(0, max);
