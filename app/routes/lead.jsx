// POST https://<shop>/apps/push/lead  (app proxy) — phone/email typed in the popup.
// Relayed to the backend's contacts with the app token; never trusts the shop from
// the body. The backend decides consent channels and the reward (wheel prize,
// coupon code); unique codes are then created in Shopify right away.
import { json } from "@remix-run/node";
import { verifyStorefront, cors, preflight } from "../headless.server";
import { backendFetch } from "../backend.server";
import { syncPendingRewards } from "../rewards.server";

export const loader = async () => json({ status: "Active", method: "POST required" });

const clean = (v, n) => (typeof v === "string" ? v.replace(/[\u0000-\u001f\u007f]/g, " ").trim().slice(0, n) : "");

function clientIp(request) {
  const h = request.headers;
  // Requests come through Shopify's app proxy and then nginx on AWS. x-real-ip
  // (set by nginx) is Shopify's proxy server, shared by every shopper, so it is
  // never used: a per-IP limit on it would block real leads on a busy store.
  // The shopper's address is the first X-Forwarded-For entry. No IP => the
  // backend skips the per-IP limit and keeps the per-phone and per-store ones.
  const raw = h.get("x-shopify-client-ip") || (h.get("x-forwarded-for") || "").split(",")[0];
  return clean(raw, 64);
}

// Visitor id from the storefront script (retner-events.js); links the lead to their browsing.
const VID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const action = async ({ request }) => {
  if (request.method === "OPTIONS") return preflight(request);
  if (request.method !== "POST") return json({ error: "Method not allowed" }, { status: 405 });
  const proxy = await verifyStorefront(request);
  if (!proxy) return json({ success: false, error: "Unauthorized" }, { status: 401 });
  let data = {};
  try { data = await request.json(); } catch { data = {}; }
  const body = {
    phone: clean(data.phone, 30), email: clean(data.email, 200), name: clean(data.name, 80),
    consent: data.consent === true || data.consent === "true", endpoint: clean(data.endpoint, 500),
    // Only Shopify's signed logged_in_customer_id (headless storefronts cannot prove who is logged in).
    customer_id: proxy.headless ? undefined : proxy.customerId || undefined, country: clean(data.country, 2), page: clean(data.page, 300),
    vid: VID_RE.test(data.vid || "") ? data.vid : undefined,
    // A smart popup names the concern it answered (the backend checks it against the store's own rules).
    smart: /^[a-z_]{3,20}$/.test(data.smart || "") ? data.smart : undefined, variant: data.variant === "b" ? "b" : undefined,
    client_ip: clientIp(request), user_agent: clean(request.headers.get("user-agent") || "", 300), event_ts: new Date().toISOString(),
  };
  if (!body.phone && !body.email) return cors(proxy, json({ success: false, error: "Enter a phone number or email." }, { status: 400 }));
  const r = await backendFetch(proxy.shop, "/my-store/lead", { method: "POST", body });
  if (!r.ok || !r.data.success) return cors(proxy, json({ success: false, error: r.data.error || "Could not save" }, { status: r.ok ? 200 : r.status || 500 }));
  let reward = r.data.reward || null;
  // A code given earlier is never shown again here: anyone could type that phone
  // number and read the code. The shopper already has it (message / earlier popup).
  if (reward && reward.reused) reward = { reused: true, label: reward.label || null, prize_index: reward.prize_index };
  // A fresh unique code is only usable at checkout once it exists in Shopify: do that
  // now (bounded), the cron catches anything that did not make it.
  if (reward && reward.code) {
    await Promise.race([
      syncPendingRewards(proxy.shop).catch((e) => console.error("Reward sync after lead failed:", e.message)),
      new Promise((resolve) => setTimeout(resolve, 8000)),
    ]);
  }
  return cors(proxy, json({ success: true, consented: r.data.consented || [], reward }, { headers: { "Cache-Control": "no-store" } }));
};
