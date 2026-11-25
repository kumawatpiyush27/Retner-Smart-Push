// Instant order detection = the Retner web pixel (checkout_completed).
// Needs two optional scopes that the merchant grants with one click, then the
// pixel is created on their shop with webPixelCreate.
import prisma from "./db.server";

export const PIXEL_SCOPES = ["write_pixels", "read_customer_events"];

async function saveState(storeId, value) {
  await prisma.$executeRawUnsafe(
    `INSERT INTO push_system_state (key, value, updated_at) VALUES ($1, $2::jsonb, NOW())
     ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = NOW()`,
    `pixel:${storeId}`,
    JSON.stringify(value)
  );
}

export async function readState(storeId) {
  const rows = await prisma.$queryRawUnsafe(`SELECT value, updated_at FROM push_system_state WHERE key = $1`, `pixel:${storeId}`);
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
  try {
    const s = await scopes.query();
    granted = PIXEL_SCOPES.every((scope) => s.granted.includes(scope));
  } catch (e) {
    console.error("Scope query failed:", e.message);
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
  await saveState(storeId, { active, granted, error, disabled: disabled && !active });
  return { granted, active, error, disabled: disabled && !active };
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
    if (state && state.active && ageMs < 24 * 3600e3) return state;
    if (state && !state.active && !state.pending && ageMs < 3600e3) return state;
    return await syncOrderDetection({ ...ctx, enable: !!(state && state.pending) });
  } catch (e) {
    console.error("Order detection sync error:", e.message);
    return null;
  }
}
