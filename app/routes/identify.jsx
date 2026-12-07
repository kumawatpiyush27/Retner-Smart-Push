// POST https://<shop>/apps/push/identify — a logged-in shopper on a known device.
import { json } from "@remix-run/node";
import { verifyStorefront, cors, preflight } from "../headless.server";
import { backendFetch } from "../backend.server";

export const loader = async () => json({ status: "Active", method: "POST required" });

export const action = async ({ request }) => {
  if (request.method === "OPTIONS") return preflight(request);
  if (request.method !== "POST") return json({ error: "Method not allowed" }, { status: 405 });
  const proxy = await verifyStorefront(request);
  if (!proxy) return json({ success: false }, { status: 401 });
  let data = {};
  try { data = await request.json(); } catch { data = {}; }
  const endpoint = typeof data.endpoint === "string" ? data.endpoint.slice(0, 500) : "";
  const customer_id = typeof data.customerId === "string" ? data.customerId.slice(0, 40) : "";
  if (!endpoint || !customer_id) return cors(proxy, json({ success: false }, { status: 400 }));
  const r = await backendFetch(proxy.shop, "/my-store/identify", { method: "POST", body: { endpoint, customer_id } });
  return cors(proxy, json({ success: !!(r.ok && r.data.success) }));
};
