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
  const raw = h.get("x-shopify-client-ip") || h.get("cf-connecting-ip") || h.get("x-real-ip") || (h.get("x-forwarded-for") || "").split(",")[0];
  return clean(raw, 64);
}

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
    customer_id: clean(data.customer_id, 40), country: clean(data.country, 2), page: clean(data.page, 300),
    client_ip: clientIp(request), user_agent: clean(request.headers.get("user-agent") || "", 300), event_ts: new Date().toISOString(),
  };
  if (!body.phone && !body.email) return cors(proxy, json({ success: false, error: "Enter a phone number or email." }, { status: 400 }));
  const r = await backendFetch(proxy.shop, "/my-store/lead", { method: "POST", body });
  if (!r.ok || !r.data.success) return cors(proxy, json({ success: false, error: r.data.error || "Could not save" }, { status: r.ok ? 200 : r.status || 500 }));
  const reward = r.data.reward || null;
  // A fresh unique code is only usable at checkout once it exists in Shopify: do that
  // now (bounded), the cron catches anything that did not make it.
  if (reward && reward.code && !reward.reused) {
    await Promise.race([
      syncPendingRewards(proxy.shop).catch((e) => console.error("Reward sync after lead failed:", e.message)),
      new Promise((resolve) => setTimeout(resolve, 8000)),
    ]);
  }
  return cors(proxy, json({ success: true, contact_id: r.data.contact_id, consented: r.data.consented || [], reward }, { headers: { "Cache-Control": "no-store" } }));
};
