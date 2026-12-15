// Instant order detection = the Retner web pixel (checkout_completed).
// Needs two optional scopes that the merchant grants with one click, then the
// pixel is created on their shop with webPixelCreate.
//
// The same one click also grants read_orders, so the app can subscribe this
// shop to Shopify's orders/create and checkouts/create|update webhooks, sent
// straight to the Retner backend. Those signed webhooks are what identify a
// visitor at checkout (cart attribute _rtnr_vid), stop recovery messages when
// someone buys, and count recovered revenue. Phone, email and names in them
// need Shopify's Protected Customer Data approval for the app.
import { db } from "./db.server";
import { backendUrl } from "./backend.server";

export const PIXEL_SCOPES = ["write_pixels", "read_customer_events"];
export const ORDER_SCOPES = ["read_orders"];
export const ALL_SCOPES = [...PIXEL_SCOPES, ...ORDER_SCOPES];

// Shopify topic -> backend path.
export const ORDER_WEBHOOKS = {
  ORDERS_CREATE: "/webhooks/shopify/order",
  CHECKOUTS_CREATE: "/webhooks/shopify/checkouts",
  CHECKOUTS_UPDATE: "/webhooks/shopify/checkouts",
};

// Makes sure each topic has a subscription pointing at the backend. Returns
// { ok, created, error }. Safe to run again: existing ones are left alone.
export async function ensureOrderWebhooks(admin, base = backendUrl()) {
  const res = await admin.graphql(`#graphql
    query RetnerWebhooks {
      webhookSubscriptions(first: 50, topics: [ORDERS_CREATE, CHECKOUTS_CREATE, CHECKOUTS_UPDATE]) {
        edges { node { id topic uri } }
      }
    }`);
  const body = await res.json();
  const have = new Set(
    (body?.data?.webhookSubscriptions?.edges || [])
      .map((e) => e.node)
      .filter((n) => n.uri === base + ORDER_WEBHOOKS[n.topic])
      .map((n) => n.topic)
  );
  const errors = [];
  let created = 0;
  for (const [topic, path] of Object.entries(ORDER_WEBHOOKS)) {
    if (have.has(topic)) continue;
    const r = await admin.graphql(
      `#graphql
      mutation RetnerWebhookCreate($topic: WebhookSubscriptionTopic!, $url: String!) {
        webhookSubscriptionCreate(topic: $topic, webhookSubscription: { uri: $url, format: JSON }) {
          userErrors { field message }
          webhookSubscription { id }
        }
      }`,
      { variables: { topic, url: base + path } }
    );
    const b = await r.json();
    const out = b?.data?.webhookSubscriptionCreate;
    if (out?.webhookSubscription?.id) created++;
    else errors.push(`${topic}: ${((out && out.userErrors) || b?.errors || []).map((e) => e.message).join("; ") || "no data"}`);
  }
  // Orders and checkouts webhooks need Shopify's Protected Customer Data approval
  // (Partner Dashboard → API access → Protected customer data).
  const needsApproval = errors.some((e) => PCD_ERROR.test(e));
  return {
    ok: errors.length === 0, created, needsApproval,
    error: needsApproval ? PCD_MESSAGE : errors.join(" | ") || null,
  };
}
const PCD_ERROR = /permission to create webhooks|protected customer data/i;
export const PCD_MESSAGE = "Shopify has not approved customer data access for this app yet, so order and checkout updates cannot be turned on. They start automatically once Shopify approves it.";

async function saveState(storeId, value) {
  await db.run(
    `INSERT INTO push_system_state (key, value, updated_at) VALUES ($1, $2::jsonb, NOW())
     ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = NOW()`,
    [`pixel:${storeId}`, JSON.stringify(value)]
  );
}

export async function readState(storeId) {
  const rows = await db.query(`SELECT value, updated_at FROM push_system_state WHERE key = $1`, [`pixel:${storeId}`]);
  return rows[0] ? { ...(rows[0].value || {}), updated_at: rows[0].updated_at } : null;
}

async function existingPixelId(admin) {
  try {
    const res = await admin.graphql(`#graphql
      query RetnerWebPixel { webPixel { id } }`);
    const body = await res.json();
    return body?.data?.webPixel?.id || null;
  } catch {
    return null; // Shopify answers with an error when the app has no pixel yet.
  }
}

async function createPixel(admin, storeId) {
  const attempt = async (settings) => {
    const res = await admin.graphql(
      `#graphql
      mutation RetnerWebPixelCreate($settings: JSON!) {
        webPixelCreate(webPixel: { settings: $settings }) {
          userErrors { code field message }
          webPixel { id }
        }
      }`,
      { variables: { settings } }
    );
    const body = await res.json();
    return body?.data?.webPixelCreate || { userErrors: [{ code: "UNEXPECTED_ERROR", message: "no data" }] };
  };
  let result = await attempt({ accountID: storeId });
  const codes = (result.userErrors || []).map((e) => e.code);
  if (!result.webPixel && (codes.includes("INVALID_CONFIGURATION_JSON") || codes.includes("INVALID_SETTINGS"))) {
    result = await attempt(JSON.stringify({ accountID: storeId }));
  }
  if (result.webPixel?.id) return { ok: true };
  if ((result.userErrors || []).some((e) => e.code === "TAKEN")) return { ok: true };
  return { ok: false, error: (result.userErrors || []).map((e) => `${e.code}: ${e.message}`).join("; ") };
}

// Checks scopes, makes sure the pixel exists (unless the merchant turned order
// detection off), stores the result for the dashboard.
// `enable: true` = the merchant just asked to turn it on.
export async function syncOrderDetection({ admin, scopes, storeId, enable = false }) {
  const previous = await readState(storeId).catch(() => null);
  const disabled = !enable && !!(previous && previous.disabled);
  let granted = false;
  let ordersGranted = false;
  try {
    const s = await scopes.query();
    granted = PIXEL_SCOPES.every((scope) => s.granted.includes(scope));
    ordersGranted = ORDER_SCOPES.every((scope) => s.granted.includes(scope));
  } catch (e) {
    console.error("Scope query failed:", e.message);
  }
  // Order and checkout webhooks: independent of the pixel being on.
  let orders = { granted: ordersGranted, active: false, error: null };
  if (ordersGranted) {
    try {
      const w = await ensureOrderWebhooks(admin);
      orders = { granted: true, active: w.ok, error: w.error, needsApproval: !!w.needsApproval };
      if (w.error) console.error("Order webhooks:", w.error);
    } catch (e) {
      orders = { granted: true, active: false, error: e.message };
      console.error("Order webhooks failed:", e.message);
    }
  }
  let active = false;
  let error = null;
  if (granted) {
    if (await existingPixelId(admin)) active = true;
    else if (!disabled) {
      const created = await createPixel(admin, storeId);
      active = created.ok;
      error = created.error || null;
      if (error) console.error("webPixelCreate failed:", error);
    }
  }
  await saveState(storeId, { active, granted, error, disabled: disabled && !active, orders });
  return { granted, active, error, disabled: disabled && !active, orders };
}

// Turns order detection off: removes the pixel from the shop. Permissions stay
// granted, so turning it on again needs no new approval.
export async function disableOrderDetection({ admin, storeId }) {
  const id = await existingPixelId(admin);
  if (id) {
    const res = await admin.graphql(
      `#graphql
      mutation RetnerWebPixelDelete($id: ID!) {
        webPixelDelete(id: $id) { deletedWebPixelId userErrors { code field message } }
      }`,
      { variables: { id } }
    );
    const body = await res.json();
    const errors = body?.data?.webPixelDelete?.userErrors || [];
    if (errors.length) {
      const error = errors.map((e) => `${e.code}: ${e.message}`).join("; ");
      console.error("webPixelDelete failed:", error);
      return { ok: false, error };
    }
  }
  const previous = await readState(storeId).catch(() => null);
  await saveState(storeId, { active: false, granted: previous ? !!previous.granted : true, disabled: true, error: null });
  return { ok: true };
}

// Called right before sending the merchant to Shopify's permission screen, so
// the next app load (Shopify returns to the app home) finishes the setup.
export async function markOrderDetectionPending(storeId) {
  await saveState(storeId, { active: false, granted: false, pending: true, disabled: false });
}

// Cheap check for pages that load often: talks to Shopify only when needed.
export async function syncOrderDetectionIfNeeded(ctx) {
  try {
    const state = await readState(ctx.storeId);
    const ageMs = state ? Date.now() - new Date(state.updated_at).getTime() : Infinity;
    if (state && state.disabled) return state;
    if (state && state.active && state.orders && state.orders.active && ageMs < 24 * 3600e3) return state;
    if (state && !state.active && !state.pending && ageMs < 3600e3) return state;
    return await syncOrderDetection({ ...ctx, enable: !!(state && state.pending) });
  } catch (e) {
    console.error("Order detection sync error:", e.message);
    return null;
  }
}
