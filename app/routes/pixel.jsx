// POST https://retner-smart-push.vercel.app/pixel
// Receives checkout_completed events (orders) and checkout steps (event "visitor")
// from the Retner web pixel
// (extensions/retner-pixel). The pixel runs in Shopify's sandbox and sends a
// plain-text JSON body (no CORS preflight).
import { json } from "@remix-run/node";
import prisma from "../db.server";
import { ingestOrder, relayVisitorEvents, prismaDb } from "../tracking.server";
import { backendFetch } from "../backend.server";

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
  let body;
  try { body = JSON.parse(text); } catch { return json({ ok: false }, { status: 400, headers: CORS }); }

  try {
    // Checkout steps for the visitor timeline go to the backend; orders stay here.
    const result = body && body.event === "visitor"
      ? await relayVisitorEvents(prismaDb(prisma), body, (shop, b) => backendFetch(shop, "/my-store/track", { method: "POST", body: b }))
      : await ingestOrder(prismaDb(prisma), body);
    return json({ ok: result.ok }, { status: result.status, headers: CORS });
  } catch (e) {
    console.error("Pixel order error:", e.message);
    return json({ ok: false }, { status: 500, headers: CORS });
  }
};
