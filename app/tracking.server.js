import { db } from "./db.server";
// Storefront events coming through the app proxy (/apps/push/track):
//   cart          -> push_carts (abandoned cart recovery)
//   product_view  -> push_product_views (browse abandonment)
//   visit         -> subscriptions.last_seen_at (win-back)
//   link          -> legacy cart token link from old storefront scripts
//
// `db` is { query(sql, params) -> rows, run(sql, params) -> count } so the same
// code runs on Prisma (production) and on a plain pg client (tests).
// Nothing here deletes rows.

const PUSH_HOSTS = [
  /(^|\.)fcm\.googleapis\.com$/i,
  /(^|\.)android\.googleapis\.com$/i,
  /(^|\.)push\.services\.mozilla\.com$/i,
  /(^|\.)notify\.windows\.com$/i,
  /(^|\.)push\.apple\.com$/i,
];

export function isValidPushEndpoint(endpoint) {
  if (typeof endpoint !== "string" || endpoint.length > 1000) return false;
  try {
    const u = new URL(endpoint);
    return u.protocol === "https:" && PUSH_HOSTS.some((re) => re.test(u.hostname));
  } catch {
    return false;
  }
}

export function normalizeCartToken(t) {
  if (typeof t !== "string") return null;
  const s = t.split("?")[0].trim();
  return /^[A-Za-z0-9_\-:.]{6,200}$/.test(s) ? s : null;
}

function str(v, max) {
  if (v === undefined || v === null) return "";
  return String(v).replace(/[\u0000-\u001f\u007f]/g, " ").trim().slice(0, max);
}

function int(v, min, max) {
  const n = Number(v);
  return Number.isSafeInteger(n) && n >= min && n <= max ? n : null;
}

function imageUrl(v) {
  if (typeof v !== "string" || !v) return "";
  const url = v.startsWith("//") ? `https:${v}` : v;
  try {
    const u = new URL(url);
    return u.protocol === "https:" && url.length <= 500 ? url : "";
  } catch {
    return "";
  }
}

function path(v) {
  if (typeof v !== "string" || !v.startsWith("/") || v.startsWith("//") || v.length > 300) return "";
  return v.split("#")[0];
}

function hostname(v) {
  return typeof v === "string" && /^(?=.{1,253}$)([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?)(\.[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?)+$/i.test(v)
    ? v.toLowerCase()
    : null;
}

function cleanItem(i) {
  if (!i || typeof i !== "object") return null;
  const variant_id = int(i.variant_id, 1, Number.MAX_SAFE_INTEGER);
  if (!variant_id) return null;
  return {
    variant_id,
    product_id: int(i.product_id, 1, Number.MAX_SAFE_INTEGER),
    quantity: int(i.quantity, 1, 999) || 1,
    title: str(i.title, 150),
    product_title: str(i.product_title || i.title, 150),
    image: imageUrl(i.image),
    url: path(i.url),
    price: int(i.price, 0, 1e12),
  };
}

// Returns a normalized event or null when the payload is not acceptable.
export function validateEvent(body) {
  if (!body || typeof body !== "object") return null;
  const endpoint = body.endpoint;
  if (!isValidPushEndpoint(endpoint)) return null;
  const base = { endpoint, storeDomain: hostname(body.storeDomain) };

  if (body.event === "cart") {
    const c = body.cart || {};
    const token = normalizeCartToken(c.token);
    if (!token) return null;
    const items = (Array.isArray(c.items) ? c.items : []).slice(0, 20).map(cleanItem).filter(Boolean);
    const itemCount = int(c.item_count, 0, 10000) ?? items.reduce((n, i) => n + i.quantity, 0);
    const totalCents = int(c.total_price, 0, 1e12) ?? 0;
    const currency = /^[A-Z]{3}$/.test(c.currency || "") ? c.currency : null;
    return { ...base, event: "cart", cart: { token, itemCount, total: totalCents / 100, currency, items } };
  }

  if (body.event === "product_view") {
    const p = body.product || {};
    const id = int(p.id, 1, Number.MAX_SAFE_INTEGER);
    if (!id) return null;
    return {
      ...base,
      event: "product_view",
      product: {
        id: String(id),
        title: str(p.title, 150),
        url: path(p.url),
        image: imageUrl(p.image),
        price: int(p.price, 0, 1e12),
        variant_id: int(p.variant_id, 1, Number.MAX_SAFE_INTEGER),
      },
    };
  }

  if (body.event === "visit") return { ...base, event: "visit" };

  if (body.event === "purchase") return validatePurchaseEvent(body) ? { ...base, event: "purchase" } : null;

  if (body.event === "link") {
    const token = normalizeCartToken(body.cartToken);
    // The customer id is not read from the body: ingestEvent takes the one Shopify signed (logged_in_customer_id).
    return { ...base, event: "link", cartToken: token, customerId: null };
  }
  return null;
}

// Writes one event. Returns { ok, status }.
// customerId: only the id Shopify signed for this request (null when logged out or headless). A browser could
// otherwise name any customer and have its own device added to that person's profile.
export async function ingestEvent(db, { storeId, body, customerId = null }) {
  const ev = validateEvent(body);
  if (!ev) return { ok: false, status: 400 };
  if (ev.event === "link") ev.customerId = /^\d{1,20}$/.test(String(customerId || "")) ? String(customerId) : null;

  // Only real subscribers of this store can be tracked.
  const subs = await db.query(`SELECT store_id FROM subscriptions WHERE endpoint = $1`, [ev.endpoint]);
  if (!subs.length || subs[0].store_id !== storeId) return { ok: false, status: 404 };

  if (ev.event === "purchase") return ingestPurchase(db, storeId, body);

  if (ev.event === "cart") {
    const { token, itemCount, total, currency, items } = ev.cart;
    if (itemCount === 0 || !items.length) {
      // Cart emptied (or order placed): stop reminders for this subscriber.
      await db.run(`UPDATE push_carts SET status = 'empty', updated_at = NOW() WHERE endpoint = $1 AND status = 'active'`, [ev.endpoint]);
    } else {
      await db.run(
        `INSERT INTO push_carts (store_id, endpoint, cart_token, store_domain, item_count, total_price, currency, items)
         VALUES ($1, $2, $3, $4, $5, $6::numeric, $7, $8::jsonb)
         ON CONFLICT (endpoint, cart_token) DO UPDATE SET
           store_domain = COALESCE(EXCLUDED.store_domain, push_carts.store_domain),
           item_count = EXCLUDED.item_count,
           total_price = EXCLUDED.total_price,
           currency = EXCLUDED.currency,
           items = EXCLUDED.items,
           -- Some checkouts (e.g. GoKwik) leave the cart filled after the order.
           -- A purchased cart stays purchased until its contents change.
           updated_at = CASE WHEN push_carts.status = 'purchased' AND push_carts.items = EXCLUDED.items THEN push_carts.updated_at ELSE NOW() END,
           status = CASE WHEN push_carts.status = 'purchased' AND push_carts.items = EXCLUDED.items THEN 'purchased' ELSE 'active' END`,
        [storeId, ev.endpoint, token, ev.storeDomain, itemCount, total, currency, JSON.stringify(items)]
      );
      // A new cart token means the previous cart was checked out or replaced.
      await db.run(
        `UPDATE push_carts SET status = 'superseded' WHERE endpoint = $1 AND cart_token <> $2 AND status = 'active'`,
        [ev.endpoint, token]
      );
    }
    await db.run(`UPDATE subscriptions SET cart_token = $2, last_seen_at = NOW() WHERE endpoint = $1`, [ev.endpoint, token]);
    return { ok: true, status: 200 };
  }

  if (ev.event === "product_view") {
    const p = ev.product;
    await db.run(
      `INSERT INTO push_product_views (store_id, endpoint, product_id, store_domain, product)
       VALUES ($1, $2, $3, $4, $5::jsonb)
       ON CONFLICT (endpoint, product_id) DO UPDATE SET
         product = EXCLUDED.product,
         store_domain = COALESCE(EXCLUDED.store_domain, push_product_views.store_domain),
         viewed_at = NOW(),
         view_count = push_product_views.view_count + 1,
         notified_at = CASE WHEN push_product_views.notified_at < NOW() - INTERVAL '7 days' THEN NULL ELSE push_product_views.notified_at END`,
      [storeId, ev.endpoint, p.id, ev.storeDomain, JSON.stringify(p)]
    );
    await db.run(`UPDATE subscriptions SET last_seen_at = NOW() WHERE endpoint = $1`, [ev.endpoint]);
    return { ok: true, status: 200 };
  }

  if (ev.event === "link") {
    await db.run(
      `UPDATE subscriptions SET cart_token = COALESCE($2, cart_token), customer_id = COALESCE($3, customer_id), last_seen_at = NOW() WHERE endpoint = $1`,
      [ev.endpoint, ev.cartToken, ev.customerId]
    );
    return { ok: true, status: 200 };
  }

  // visit
  await db.run(`UPDATE subscriptions SET last_seen_at = NOW() WHERE endpoint = $1`, [ev.endpoint]);
  return { ok: true, status: 200 };
}

// ---------------------------------------------------------------- orders
// Orders come from two places:
//  - the Retner web pixel (POST /pixel): Shopify checkout_completed, and
//    GoKwik's "gokwik_purchase_event" when the store uses GoKwik checkout;
//  - the storefront script (POST /apps/push/track, event "purchase"): GoKwik's
//    orderSuccess message, which works even without the pixel.
// GoKwik does not empty the Shopify cart after an order, so detecting the
// purchase is what stops cart reminders for those buyers.

const ATTRIBUTION_DAYS = 7;
const SOURCES = new Set(["shopify_checkout", "gokwik"]);

// "gid://shopify/Product/123" or "123" -> "123"
function numericId(v) {
  const m = String(v ?? "").match(/(\d{1,20})$/);
  return m ? m[1] : null;
}

// Shopify orders use their numeric id; other checkouts get a prefix so ids
// from different systems can never collide.
function orderKey(source, id) {
  if (source === "gokwik") {
    const s = String(id ?? "").trim();
    return /^[A-Za-z0-9_#.-]{1,64}$/.test(s) ? `gk:${s}` : null;
  }
  return numericId(id);
}

function cleanOrderItems(list) {
  return (Array.isArray(list) ? list : []).slice(0, 50).map((i) => ({
    variant_id: numericId(i && (i.variant_id ?? i.variantId)),
    product_id: numericId(i && (i.product_id ?? i.productId)),
    quantity: int(i && i.quantity, 1, 9999) || 1,
    title: str(i && (i.product_title || i.title), 150),
  })).filter((i) => i.product_id || i.variant_id);
}

function money(v) {
  const n = Number(v);
  return Number.isFinite(n) && n >= 0 && n < 1e10 ? Math.round(n * 100) / 100 : 0;
}

export function validateOrderEvent(body) {
  if (!body || typeof body !== "object" || body.event !== "order") return null;
  const shop = typeof body.shop === "string" ? body.shop.toLowerCase() : "";
  if (!/^[a-z0-9][a-z0-9-]*\.myshopify\.com$/.test(shop)) return null;
  const source = SOURCES.has(body.source) ? body.source : "shopify_checkout";
  const orderId = orderKey(source, body.orderId);
  if (!orderId) return null;
  const endpoint = isValidPushEndpoint(body.endpoint) ? body.endpoint : null;
  const cartToken = normalizeCartToken(body.cartToken);
  if (!endpoint && !cartToken) return null;
  return {
    shop,
    storeId: shop.split(".")[0],
    source,
    orderId,
    endpoint,
    cartToken,
    checkoutToken: str(body.checkoutToken, 120) || null,
    total: money(body.total),
    currency: /^[A-Z]{3}$/.test(body.currency || "") ? body.currency : null,
    items: cleanOrderItems(body.items),
  };
}

// Storefront "purchase" event (GoKwik orderSuccess), already proxy-verified.
export function validatePurchaseEvent(body) {
  if (!body || typeof body !== "object" || body.event !== "purchase") return null;
  if (!isValidPushEndpoint(body.endpoint)) return null;
  const source = SOURCES.has(body.provider) ? body.provider : null;
  if (!source) return null;
  const order = body.order || {};
  const orderId = orderKey(source, order.id);
  if (!orderId) return null;
  return {
    endpoint: body.endpoint,
    source,
    orderId,
    cartToken: normalizeCartToken(body.cartToken),
    checkoutToken: null,
    total: money(order.total),
    currency: /^[A-Z]{3}$/.test(order.currency || "") ? order.currency : null,
    items: cleanOrderItems(order.items),
  };
}

// Stores the order for a known subscriber, stops cart reminders, closes
// browse reminders for the bought products and attributes the order to the
// last automated push the subscriber clicked (within 7 days).
async function recordOrder(db, { storeId, endpoint, source, orderId, cartToken, checkoutToken, total, currency, items }) {
  const clicked = await db.query(
    `SELECT id, automation FROM push_automation_log
     WHERE endpoint = $1 AND store_id = $2 AND automation <> 'test' AND clicked_at >= NOW() - ($3 || ' days')::interval
     ORDER BY clicked_at DESC LIMIT 1`,
    [endpoint, storeId, String(ATTRIBUTION_DAYS)]
  );
  const attribution = clicked[0] || null;

  const inserted = await db.query(
    `INSERT INTO push_orders (store_id, order_id, endpoint, checkout_token, cart_token, total_price, currency, items, attributed_automation, attributed_log_id, source)
     VALUES ($1, $2, $3, $4, $5, $6::numeric, $7, $8::jsonb, $9, $10, $11)
     ON CONFLICT (store_id, order_id) DO NOTHING
     RETURNING id`,
    [storeId, orderId, endpoint, checkoutToken, cartToken, total, currency, JSON.stringify(items),
     attribution ? attribution.automation : null, attribution ? attribution.id : null, source]
  );
  if (!inserted.length) return { ok: true, status: 200 }; // already recorded

  await db.run(
    `UPDATE push_carts SET status = 'purchased', purchased_at = NOW()
     WHERE store_id = $1 AND status = 'active' AND (endpoint = $2 OR cart_token = $3)`,
    [storeId, endpoint, cartToken]
  );
  const productIds = items.map((i) => i.product_id).filter(Boolean);
  if (productIds.length) {
    await db.run(
      `UPDATE push_product_views SET notified_at = COALESCE(notified_at, NOW()) WHERE endpoint = $1 AND product_id = ANY($2::text[])`,
      [endpoint, productIds]
    );
  }
  await db.run(`UPDATE subscriptions SET last_seen_at = NOW() WHERE endpoint = $1`, [endpoint]);
  return { ok: true, status: 201 };
}

// From the web pixel (unsigned). Returns { ok, status }.
export async function ingestOrder(db, body) {
  const ev = validateOrderEvent(body);
  if (!ev) return { ok: false, status: 400 };

  const installed = await db.query(`SELECT 1 FROM "Session" WHERE shop = $1 LIMIT 1`, [ev.shop]);
  if (!installed.length) return { ok: false, status: 404 };

  // Which subscriber placed the order: their push endpoint, or their cart.
  let endpoint = null;
  if (ev.endpoint) {
    const r = await db.query(`SELECT endpoint FROM subscriptions WHERE endpoint = $1 AND store_id = $2`, [ev.endpoint, ev.storeId]);
    if (r.length) endpoint = r[0].endpoint;
  }
  if (!endpoint && ev.cartToken) {
    const r = await db.query(
      `SELECT endpoint FROM push_carts WHERE store_id = $1 AND cart_token = $2 ORDER BY updated_at DESC LIMIT 1`,
      [ev.storeId, ev.cartToken]
    );
    if (r.length) endpoint = r[0].endpoint;
  }
  if (!endpoint) return { ok: true, status: 202 }; // not a push subscriber: nothing to store
  // The pixel posts to a public URL, so its body can be forged: it never records
  // an order, revenue or attribution (Shopify's signed orders/create webhook
  // does that). It only stops cart reminders for this subscriber's cart.
  await db.run(
    `UPDATE push_carts SET status = 'purchased', purchased_at = NOW()
     WHERE store_id = $1 AND status = 'active' AND (endpoint = $2 OR cart_token = $3)`,
    [ev.storeId, endpoint, ev.cartToken]
  );
  return { ok: true, status: 202 };
}

// From the storefront script through the app proxy (subscriber already verified).
export async function ingestPurchase(db, storeId, body) {
  const ev = validatePurchaseEvent(body);
  if (!ev) return { ok: false, status: 400 };
  return recordOrder(db, { ...ev, storeId });
}

// ---------------------------------------------------------------- visitor events (pixel)
// Shopify checkout steps from the Retner web pixel, for the visitor id that the
// storefront script (retner-events.js) set. The pixel posts to a public URL, so
// phone, email and names are never relayed: the backend identifies the visitor
// from Shopify's signed checkout webhook (cart attribute _rtnr_vid) instead.
const PIXEL_TYPES = new Set(["checkout_started", "contact_entered", "address_entered", "payment_selected", "order_placed"]);
const PIXEL_PROPS = ["checkout_token", "cart_value", "currency", "item_count", "order_id", "country"];
const VID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function validateVisitorEvents(body) {
  if (!body || body.event !== "visitor") return null;
  const shop = String(body.shop || "").toLowerCase();
  if (!/^[a-z0-9][a-z0-9-]*\.myshopify\.com$/.test(shop)) return null;
  if (!VID_RE.test(String(body.vid || ""))) return null;
  const events = (Array.isArray(body.events) ? body.events : []).slice(0, 10)
    .filter((e) => e && PIXEL_TYPES.has(e.type))
    .map((e) => {
      const props = {};
      for (const k of PIXEL_PROPS) {
        const v = e.props && e.props[k];
        if (typeof v === "number" && Number.isFinite(v)) props[k] = v;
        else if (typeof v === "string" && v) props[k] = v.slice(0, 100);
      }
      return {
        id: /^[A-Za-z0-9_-]{8,64}$/.test(String(e.id || "")) ? e.id : undefined,
        type: e.type,
        ts: typeof e.ts === "string" || typeof e.ts === "number" ? e.ts : undefined,
        url: str(e.url, 500),
        props,
      };
    });
  if (!events.length) return null;
  return { shop, body: { source: "pixel", vid: body.vid, cid: str(body.cid, 100), ua: str(body.ua, 400), events } };
}

// send(shop, body) posts to the backend's /my-store/track with the app token.
export async function relayVisitorEvents(db, body, send) {
  const v = validateVisitorEvents(body);
  if (!v) return { ok: false, status: 400 };
  const installed = await db.query(`SELECT 1 FROM "Session" WHERE shop = $1 LIMIT 1`, [v.shop]);
  if (!installed.length) return { ok: false, status: 404 };
  const r = await send(v.shop, v.body);
  return { ok: !!(r && r.ok), status: r && r.ok ? 200 : 502 };
}

// The production adapter: db.server.js picks Postgres (Prisma raw SQL) or
// MongoDB by DB_BACKEND. The argument is kept for the existing callers.
export function prismaDb() {
  return db;
}
