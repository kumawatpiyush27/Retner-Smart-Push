// POST https://retner-smart-push.vercel.app/pixel
// Receives checkout_completed events from the Retner web pixel
// (extensions/retner-pixel) and forwards them to the Retner backend. The
// pixel runs in Shopify's sandbox and sends a plain-text JSON body.
import { json } from "@remix-run/node";
import { BACKEND_URL } from "../backend.server";

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type",
};
const MAX_BODY = 20000;

export const loader = () => json({ ok: true, method: "POST required" }, { headers: CORS });

export const action = async ({ request }) => {
  if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: CORS });
  if (request.method !== "POST") return json({ ok: false }, { status: 405, headers: CORS });

  const text = await request.text();
  if (text.length > MAX_BODY) return json({ ok: false }, { status: 413, headers: CORS });
  try {
    JSON.parse(text);
  } catch {
    return json({ ok: false }, { status: 400, headers: CORS });
  }
  try {
    const res = await fetch(`${BACKEND_URL}/api/push/pixel`, { method: "POST", headers: { "Content-Type": "text/plain" }, body: text });
    let data = {};
    try { data = await res.json(); } catch { data = { ok: res.ok }; }
    return json(data, { status: res.status, headers: CORS });
  } catch (e) {
    console.error("Pixel relay error:", e.message);
    return json({ ok: false }, { status: 502, headers: CORS });
  }
};
