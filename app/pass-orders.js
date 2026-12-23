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

export const cleanOrderIds = (list, max = 20) => [...new Set((Array.isArray(list) ? list : []).map((x) => String(x)).filter((x) => /^\d{1,20}$/.test(x)))].slice(0, max);
