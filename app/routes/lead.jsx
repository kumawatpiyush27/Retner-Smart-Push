// POST https://<shop>/apps/push/lead  (app proxy) — phone/email typed in the popup.
// Relayed to the backend's contacts with the app token; never trusts the shop from the body.
import { json } from "@remix-run/node";
import { verifyAppProxy } from "../app-proxy.server";
import { backendFetch } from "../backend.server";

export const loader = async () => json({ status: "Active", method: "POST required" });

const clean = (v, n) => (typeof v === "string" ? v.replace(/[\u0000-\u001f\u007f]/g, " ").trim().slice(0, n) : "");

export const action = async ({ request }) => {
  if (request.method !== "POST") return json({ error: "Method not allowed" }, { status: 405 });
  const proxy = verifyAppProxy(request);
  if (!proxy) return json({ success: false, error: "Unauthorized" }, { status: 401 });
  let data = {};
  try { data = await request.json(); } catch { data = {}; }
  const body = {
    phone: clean(data.phone, 30), email: clean(data.email, 200), name: clean(data.name, 80),
    consent: !!data.consent, consent_text: clean(data.consent_text, 200), endpoint: clean(data.endpoint, 500),
    customer_id: clean(data.customer_id, 40), country: clean(data.country, 2), page: clean(data.page, 200),
  };
  if (!body.phone && !body.email) return json({ success: false, error: "Enter a phone number or email." }, { status: 400 });
  const r = await backendFetch(proxy.shop, "/my-store/lead", { method: "POST", body });
  return json(r.ok && r.data.success ? { success: true } : { success: false, error: r.data.error || "Could not save" }, { status: r.ok ? 200 : r.status || 500 });
};
