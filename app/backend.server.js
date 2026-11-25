// Calls from the Shopify app to the Retner backend (app.retner.ai), which
// owns all push data. Requests are authenticated with short-lived JWTs signed
// with this app's client secret; the backend knows it as PUSH_APP_SECRET.
import jwt from "jsonwebtoken";

export const BACKEND_URL = (process.env.RETNER_BACKEND_URL || "https://app.retner.ai").replace(/\/$/, "");
const APP_API = `${BACKEND_URL}/api/push/app`;

function secret() {
  const s = process.env.SHOPIFY_API_SECRET;
  if (!s) throw new Error("SHOPIFY_API_SECRET is not configured");
  return s;
}

export function appToken(shop, expiresIn = "2m") {
  return jwt.sign({ shop, role: "app" }, secret(), { algorithm: "HS256", expiresIn });
}

// Merchant-facing Retner dashboard pages of the push channel. The merchant
// logs in with their Retner account (no SSO from Shopify).
const VIEWS = {
  home: "/push",
  campaigns: "/push/campaigns",
  creator: "/push/campaigns/new",
  automations: "/push/automations",
  segments: "/push/segments",
  subscribers: "/push/subscribers",
  analytics: "/push/analytics",
  settings: "/push/settings",
};
export function dashboardUrl(shop, view, extra) {
  const params = new URLSearchParams();
  for (const [k, v] of Object.entries(extra || {})) if (v !== undefined && v !== null && v !== "") params.set(k, String(v));
  const qs = params.toString();
  return `${BACKEND_URL}${VIEWS[view] || VIEWS.home}${qs ? `?${qs}` : ""}`;
}

async function parse(res) {
  let data = {};
  try {
    data = await res.json();
  } catch {
    data = {};
  }
  return { ok: res.ok, status: res.status, data };
}

// GET/POST JSON to /api/push/app/<path> as the given shop.
export async function backendFetch(shop, path, { method = "GET", body } = {}) {
  const res = await fetch(`${APP_API}${path}`, {
    method,
    headers: { Authorization: `Bearer ${appToken(shop)}`, ...(body ? { "Content-Type": "application/json" } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  return parse(res);
}

// Uploads image bytes; returns { ok, status, data: { success, url } }.
export async function backendUpload(shop, bytes, contentType, purpose) {
  const res = await fetch(`${APP_API}/media?purpose=${encodeURIComponent(purpose || "")}`, {
    method: "POST",
    headers: { Authorization: `Bearer ${appToken(shop)}`, "Content-Type": contentType },
    body: bytes,
  });
  return parse(res);
}

// Forwards a raw storefront body (already verified by the app proxy) to the backend.
export async function backendRelay(shop, path, text) {
  const res = await fetch(`${APP_API}${path}`, {
    method: "POST",
    headers: { Authorization: `Bearer ${appToken(shop)}`, "Content-Type": "application/json" },
    body: text,
  });
  return parse(res);
}
