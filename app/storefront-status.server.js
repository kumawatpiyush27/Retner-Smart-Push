// Is the Retner app embed live on the merchant's storefront?
// Two signals:
// - a heartbeat written by /apps/push/config, which the embed calls for
//   visitors who have not subscribed yet (push_system_state "storefront:<id>")
// - recent subscriber activity from the backend health numbers
// When the embed is switched off in the theme, both go quiet and nothing is
// collected or tracked, so the app warns the merchant.
// `db` is the adapter from tracking.server.js: prismaDb(prisma) in routes.

const FRESH_MS = 3 * 24 * 3600e3;

// At most one write per store every 10 minutes.
export async function recordStorefrontHeartbeat(storeId, db) {
  try {
    await db.run(
      `INSERT INTO push_system_state (key, value, updated_at) VALUES ($1, '{}'::jsonb, NOW())
       ON CONFLICT (key) DO UPDATE SET updated_at = NOW()
       WHERE push_system_state.updated_at < NOW() - INTERVAL '10 minutes'`,
      [`storefront:${storeId}`]
    );
  } catch (e) {
    console.error("Storefront heartbeat error:", e.message);
  }
}

// { known: false } when it cannot be judged (backend numbers missing).
export async function storefrontStatus(storeId, health, { db, now = Date.now() }) {
  if (!health) return { known: false };
  let lastSeen = null;
  try {
    const rows = await db.query(`SELECT updated_at FROM push_system_state WHERE key = $1`, [`storefront:${storeId}`]);
    lastSeen = rows[0] ? new Date(rows[0].updated_at) : null;
  } catch (e) {
    console.error("Storefront status error:", e.message);
    return { known: false };
  }
  const activity = ["new_subscribers_7d", "visitors_seen_24h", "carts_tracked_7d", "product_views_7d"]
    .reduce((sum, k) => sum + (Number(health[k]) || 0), 0);
  const fresh = !!lastSeen && now - lastSeen.getTime() < FRESH_MS;
  return { known: true, live: fresh || activity > 0, lastSeen: lastSeen ? lastSeen.toISOString() : null };
}

// Opens the theme editor with the Retner app embed (blocks/popup.liquid)
// switched on. Format: activateAppId={client_id}/{block file name}.
export function themeEditorUrl(shop) {
  return `https://${shop}/admin/themes/current/editor?context=apps&activateAppId=${process.env.SHOPIFY_API_KEY}/popup`;
}
