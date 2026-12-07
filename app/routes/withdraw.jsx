// https://<shop>/apps/push/withdraw (app proxy): the "stop marketing messages"
// page, rendered inside the theme (application/liquid). Shopify signs the proxy
// request; we verify it and relay to the backend with the app token, which
// records the withdrawal and emits consent.changed.
import { verifyAppProxy } from "../app-proxy.server";
import { appToken } from "../backend.server";

const BACKEND_URL = (process.env.RETNER_BACKEND_URL || "https://push-retner.vercel.app").replace(/\/$/, "");

async function relay(proxy, method, body) {
  const res = await fetch(`${BACKEND_URL}/my-store/withdraw`, {
    method,
    headers: { Authorization: `Bearer ${appToken(proxy.shop)}`, ...(body ? { "Content-Type": "application/json" } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const html = await res.text();
  return new Response(html, { status: res.status, headers: { "Content-Type": "application/liquid", "Cache-Control": "no-store" } });
}

export const loader = async ({ request }) => {
  const proxy = verifyAppProxy(request);
  if (!proxy) return new Response("Unauthorized", { status: 401 });
  return relay(proxy, "GET");
};

export const action = async ({ request }) => {
  if (request.method !== "POST") return new Response("Method not allowed", { status: 405 });
  const proxy = verifyAppProxy(request);
  if (!proxy) return new Response("Unauthorized", { status: 401 });
  let form;
  try { form = await request.formData(); } catch { form = new FormData(); }
  return relay(proxy, "POST", { id: String(form.get("id") || ""), ch: form.getAll("ch").map(String) });
};
