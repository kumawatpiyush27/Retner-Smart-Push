// Is the Retner app embed live on the merchant's storefront?
// Two signals:
// - a heartbeat written by /apps/push/config, which the embed calls for
//   visitors who have not subscribed yet (push_system_state "storefront:<id>")
// - recent subscriber activity from the backend health numbers
// When the embed is switched off in the theme, both go quiet and nothing is
// collected or tracked, so the app warns the merchant.
// `db` is the adapter from tracking.server.js: prismaDb(prisma) in routes.
import { promises as dns } from "node:dns";
import { isIP } from "node:net";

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

// Looks at the storefront's home page itself: when the Retner app embed is
// switched on, its popup markup is in the HTML. Returns
//   { embed: true|false|null, passwordProtected, logo, title }
// embed null = page could not be read (password page, timeout). `logo` is a
// best guess at the store logo (og:image / apple-touch-icon / header logo)
// used to prefill branding.
const PRIVATE_V4 = /^(0\.|10\.|127\.|169\.254\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.|22[4-9]\.|2[3-5]\d\.)/;
export function privateAddress(ip) {
  const a = String(ip || "").toLowerCase();
  const v4 = a.startsWith("::ffff:") ? a.slice(7) : a;
  if (/^\d+\.\d+\.\d+\.\d+$/.test(v4)) return PRIVATE_V4.test(v4);
  return a === "::" || a === "::1" || /^f[cd]/.test(a) || /^fe[89ab]/.test(a) || a.startsWith("::ffff:");
}
// true only for an https address whose host resolves to public addresses.
export async function publicHttps(url, lookup = (h) => dns.lookup(h, { all: true, verbatim: true })) {
  let u;
  try { u = new URL(url); } catch { return false; }
  if (u.protocol !== "https:") return false;
  const host = u.hostname.replace(/^\[|\]$/g, "");
  if (isIP(host)) return !privateAddress(host);
  try { const list = await lookup(host); return list.length > 0 && list.every((x) => !privateAddress(x.address)); } catch { return false; }
}

export async function inspectStorefront(shop) {
  const out = { embed: null, passwordProtected: false, logo: "", title: "" };
  try {
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), 5000);
    const headers = { "User-Agent": "Mozilla/5.0 (compatible; RetnerSmartPush/1.0; +https://retner.ai)", Accept: "text/html" };
    // Follow the store's own redirects (myshopify.com → primary domain), but
    // stop at the password page: that is the signal we want.
    let url = `https://${shop}/`;
    let res = null;
    for (let hop = 0; hop < 4; hop++) {
      // A store's main domain is the merchant's own DNS: it must not be able to point this server at an inside address.
      if (!(await publicHttps(url))) { clearTimeout(t); return out; }
      res = await fetch(url, { redirect: "manual", signal: ctrl.signal, headers });
      if (res.status < 300 || res.status >= 400) break;
      const loc = res.headers.get("location") || "";
      if (/\/password(\?|$)/.test(loc)) { clearTimeout(t); out.passwordProtected = true; return out; }
      if (!loc) break;
      url = new URL(loc, url).toString();
    }
    clearTimeout(t);
    if (!res || !res.ok) return out;
    const html = (await res.text()).slice(0, 1500000);
    out.embed = /retner-push-popup|retnerPushPopup|retner-bell/i.test(html);
    const pick = (re) => { const m = html.match(re); return m ? m[1].trim().replace(/&amp;/g, "&").replace(/&#39;/g, "'").replace(/&quot;/g, '"') : ""; };
    const abs = (u) => { try { return u ? new URL(u, url).toString() : ""; } catch { return ""; } };
    out.logo = abs(
      pick(/<img[^>]+(?:class|alt|id)="[^"]*logo[^"]*"[^>]+src="([^"]+)"/i) ||
      pick(/<img[^>]+src="([^"]+)"[^>]+(?:class|alt|id)="[^"]*logo[^"]*"/i) ||
      pick(/<link[^>]+rel="apple-touch-icon(?:-precomposed)?"[^>]+href="([^"]+)"/i) ||
      pick(/<meta[^>]+property="og:image"[^>]+content="([^"]+)"/i) ||
      pick(/<link[^>]+rel="(?:shortcut )?icon"[^>]+href="([^"]+)"/i)
    ).replace(/^https?:\/\//, (m) => m).replace(/^\/\//, "https://");
    if (out.logo.startsWith("http://")) out.logo = "https://" + out.logo.slice(7);
    out.title = pick(/<title>([^<]{1,120})<\/title>/i);
  } catch {
    /* unreachable or slow storefront */
  }
  return out;
}

// Opens the theme editor with the Retner app embed (blocks/popup.liquid)
// switched on. Format: activateAppId={client_id}/{block file name}.
export function themeEditorUrl(shop) {
  return `https://${shop}/admin/themes/current/editor?context=apps&activateAppId=${process.env.SHOPIFY_API_KEY}/popup`;
}
