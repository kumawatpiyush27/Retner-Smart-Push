// Visitor identity and events from the storefront (retner-events.js, retner-push.js).
import { json } from "@remix-run/node";
import { verifyStorefront, cors, preflight } from "./headless.server";
import { backendFetch, backendUrl } from "./backend.server";

const MAX_BODY = 64000;
export const VID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// POST /apps/push/e: passed through unchanged, with Shopify's signed query
// string, to the backend collector, which checks the signature itself (same app
// secret), rate-limits and stores the events. Answers 204, or the backend's 4xx/429.
export async function relayEvents(request) {
  if (request.method !== "POST") return new Response(null, { status: 405 });
  const url = new URL(request.url);
  if (!url.searchParams.has("signature")) return new Response(null, { status: 401 });
  const text = await request.text();
  if (text.length > MAX_BODY) return new Response(null, { status: 413 });
  // Shopify's proxy may replace the browser's User-Agent; the script sends it in the body.
  let ua = request.headers.get("user-agent") || "";
  try { const b = JSON.parse(text); if (b && typeof b.ua === "string") ua = b.ua.slice(0, 400); } catch { return new Response(null, { status: 400 }); }
  try {
    const r = await fetch(`${backendUrl()}/apps/push/e${url.search}`, {
      method: "POST",
      headers: { "Content-Type": "text/plain", "User-Agent": ua },
      body: text,
    });
    const headers = {};
    const retry = r.headers.get("retry-after");
    if (retry) headers["Retry-After"] = retry;
    return new Response(null, { status: r.ok ? 204 : r.status, headers });
  } catch (e) {
    console.error("Visitor events relay error:", e.message);
    return new Response(null, { status: 502 });
  }
}

// POST /apps/push/identify: a logged-in shopper on a known device, or a push
// subscriber's browser joining its visitor history (endpoint + visitor id).
export async function identify(request) {
  if (request.method === "OPTIONS") return preflight(request);
  if (request.method !== "POST") return json({ error: "Method not allowed" }, { status: 405 });
  const proxy = await verifyStorefront(request);
  if (!proxy) return json({ success: false }, { status: 401 });
  let data = {};
  try { data = await request.json(); } catch { data = {}; }
  const endpoint = typeof data.endpoint === "string" ? data.endpoint.slice(0, 500) : "";
  // Through the app proxy, Shopify signs who is logged in; the body's copy is only
  // used by headless storefronts (their own key, no Shopify signature).
  // Only Shopify's signed logged_in_customer_id. A headless storefront key is
  // public, so a customer id in the body could be anyone's: ignored.
  const customer_id = proxy.headless ? "" : proxy.customerId || "";
  const vid = typeof data.vid === "string" && VID_RE.test(data.vid) ? data.vid : undefined;
  if (!(customer_id && (endpoint || vid)) && !(endpoint && vid)) return cors(proxy, json({ success: false }, { status: 400 }));
  const r = await backendFetch(proxy.shop, "/my-store/identify", { method: "POST", body: { endpoint: endpoint || undefined, customer_id: customer_id || undefined, vid } });
  return cors(proxy, json({ success: !!(r.ok && r.data.success) }));
}
