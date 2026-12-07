// The "stop marketing messages" page.
// - Theme stores: https://<shop>/apps/push/withdraw (app proxy). Shopify signs the
//   request; we verify it and relay to the backend with the app token, which
//   records the withdrawal and emits consent.changed. Rendered inside the theme
//   (application/liquid).
// - Headless stores (Hydrogen etc.): https://retner-smart-push.vercel.app/withdraw?key=rsk_…
//   Same page as a complete HTML document hosted here; the storefront's
//   /apps/push/withdraw route simply redirects to it.
import { verifyStorefront } from "../headless.server";
import { appToken } from "../backend.server";

const BACKEND_URL = (process.env.RETNER_BACKEND_URL || "https://push-retner.vercel.app").replace(/\/$/, "");

function esc(s) {
  return String(s == null ? "" : s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}

function hostedPage(fragment, { key, storeId }) {
  const action = `/withdraw?key=${encodeURIComponent(key)}`;
  const body = fragment.replace(/action="\/apps\/push\/withdraw"/g, `action="${esc(action)}"`);
  return `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex"><title>Stop marketing messages · ${esc(storeId)}</title>
<style>body{margin:0;background:#f6f6f7}</style></head>
<body>${body}</body></html>`;
}

async function relay(ctx, method, body) {
  const res = await fetch(`${BACKEND_URL}/my-store/withdraw`, {
    method,
    headers: { Authorization: `Bearer ${appToken(ctx.shop)}`, ...(body ? { "Content-Type": "application/json" } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const html = await res.text();
  if (ctx.headless) {
    return new Response(hostedPage(html, ctx), { status: res.status, headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" } });
  }
  return new Response(html, { status: res.status, headers: { "Content-Type": "application/liquid", "Cache-Control": "no-store" } });
}

export const loader = async ({ request }) => {
  const ctx = await verifyStorefront(request, { allowSelf: true });
  if (!ctx) return new Response("Unauthorized", { status: 401 });
  return relay(ctx, "GET");
};

export const action = async ({ request }) => {
  if (request.method !== "POST") return new Response("Method not allowed", { status: 405 });
  const ctx = await verifyStorefront(request, { allowSelf: true });
  if (!ctx) return new Response("Unauthorized", { status: 401 });
  let form;
  try { form = await request.formData(); } catch { form = new FormData(); }
  return relay(ctx, "POST", { id: String(form.get("id") || ""), ch: form.getAll("ch").map(String) });
};
