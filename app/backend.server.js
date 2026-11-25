// Calls from the Shopify app to the Retner SmartPush backend
// (push-retner.vercel.app). Requests are authenticated with short-lived JWTs
// signed with the Shopify app secret, which the backend also knows.
import jwt from "jsonwebtoken";

const BACKEND_URL = (process.env.RETNER_BACKEND_URL || "https://push-retner.vercel.app").replace(/\/$/, "");

function secret() {
  const s = process.env.SHOPIFY_API_SECRET;
  if (!s) throw new Error("SHOPIFY_API_SECRET is not configured");
  return s;
}

export function appToken(shop, expiresIn = "2m") {
  return jwt.sign({ shop, role: "app" }, secret(), { algorithm: "HS256", expiresIn });
}

// Link that logs the merchant into the dashboard (optionally on a given view,
// with extra query params the dashboard understands, e.g. { segment: "cart_30d" }).
export function dashboardUrl(shop, view, extra) {
  const token = jwt.sign({ shop, role: "admin" }, secret(), { algorithm: "HS256", expiresIn: "60m" });
  const params = new URLSearchParams({ sso_token: token });
  if (view) params.set("view", view);
  for (const [k, v] of Object.entries(extra || {})) if (v !== undefined && v !== null && v !== "") params.set(k, String(v));
  return `${BACKEND_URL}/store-admin?${params.toString()}`;
}

// Uploads image bytes to the backend's media store; returns { ok, status, data: { success, url } }.
export async function backendUpload(shop, bytes, contentType, purpose) {
  const res = await fetch(`${BACKEND_URL}/my-store/media?purpose=${encodeURIComponent(purpose || "")}`, {
    method: "POST",
    headers: { Authorization: `Bearer ${appToken(shop)}`, "Content-Type": contentType },
    body: bytes,
  });
  let data = {};
  try { data = await res.json(); } catch { data = {}; }
  return { ok: res.ok, status: res.status, data };
}

export async function backendFetch(shop, path, { method = "GET", body } = {}) {
  const res = await fetch(`${BACKEND_URL}${path}`, {
    method,
    headers: {
      Authorization: `Bearer ${appToken(shop)}`,
      ...(body ? { "Content-Type": "application/json" } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  let data = {};
  try { data = await res.json(); } catch { data = {}; }
  return { ok: res.ok, status: res.status, data };
}
