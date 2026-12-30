// Shared handler for storefront events sent through the Shopify app proxy.
import { json } from "@remix-run/node";
import prisma from "./db.server";
import { verifyStorefront, cors, preflight } from "./headless.server";
import { ingestEvent, prismaDb } from "./tracking.server";

const MAX_BODY = 20000;

export async function handleProxyEvent(request, transform = (b) => b) {
  if (request.method === "OPTIONS") return preflight(request);
  if (request.method !== "POST") return json({ ok: false }, { status: 405 });
  const proxy = await verifyStorefront(request);
  if (!proxy) return json({ ok: false }, { status: 401 });

  const text = await request.text();
  if (text.length > MAX_BODY) return cors(proxy, json({ ok: false }, { status: 413 }));
  let body;
  try { body = JSON.parse(text); } catch { return cors(proxy, json({ ok: false }, { status: 400 })); }

  try {
    const result = await ingestEvent(prismaDb(prisma), { storeId: proxy.storeId, body: transform(body), customerId: proxy.headless ? null : proxy.customerId });
    return cors(proxy, json({ ok: result.ok }, { status: result.status }));
  } catch (e) {
    console.error("Track event error:", e.message);
    return cors(proxy, json({ ok: false }, { status: 500 }));
  }
}
