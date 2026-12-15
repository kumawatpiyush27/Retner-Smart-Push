// Verifies requests that reach us through the Shopify app proxy
// (https://<shop>/apps/push/...). Shopify signs the query string with the app
// secret; we recompute it exactly as documented:
//   sorted("key=value" pairs, multi-values joined by ",") concatenated, HMAC-SHA256 hex.
// https://shopify.dev/docs/apps/build/online-store/display-dynamic-data#calculate-a-digital-signature
import crypto from "node:crypto";

const MAX_AGE_SECONDS = 10 * 60; // same window as the backend's proxy check

export function computeProxySignature(searchParams, secret) {
  const grouped = new Map();
  for (const [key, value] of searchParams) {
    if (key === "signature") continue;
    if (!grouped.has(key)) grouped.set(key, []);
    grouped.get(key).push(value);
  }
  const message = [...grouped.entries()]
    .map(([key, values]) => `${key}=${values.join(",")}`)
    .sort()
    .join("");
  return crypto.createHmac("sha256", secret).update(message).digest("hex");
}

// Returns { shop, storeId, customerId } for a valid proxy request, otherwise null.
// customerId is Shopify's signed `logged_in_customer_id` (null when logged out).
export function verifyAppProxy(request, { secret = process.env.SHOPIFY_API_SECRET, now = Date.now() } = {}) {
  if (!secret) return null;
  const url = new URL(request.url);
  const signature = url.searchParams.get("signature") || "";
  if (!/^[a-f0-9]{64}$/.test(signature)) return null;

  const expected = Buffer.from(computeProxySignature(url.searchParams, secret), "utf8");
  const given = Buffer.from(signature, "utf8");
  if (expected.length !== given.length || !crypto.timingSafeEqual(expected, given)) return null;

  const timestamp = Number(url.searchParams.get("timestamp"));
  if (!Number.isFinite(timestamp) || Math.abs(now / 1000 - timestamp) > MAX_AGE_SECONDS) return null;

  const shop = (url.searchParams.get("shop") || "").toLowerCase();
  if (!/^[a-z0-9][a-z0-9-]*\.myshopify\.com$/.test(shop)) return null;
  const customer = url.searchParams.get("logged_in_customer_id") || "";
  return { shop, storeId: shop.split(".")[0], customerId: /^\d{1,20}$/.test(customer) ? customer : null };
}
