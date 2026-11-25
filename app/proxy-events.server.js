// Shared handler for storefront requests that reach us through the Shopify
// app proxy (https://<shop>/apps/push/*). Shopify's signature proves the
// shop; the body is relayed as-is to the Retner backend, which owns the data.
import { json } from "@remix-run/node";
import { verifyAppProxy } from "./app-proxy.server";
import { backendRelay } from "./backend.server";

const MAX_BODY = 20000;

export async function relayProxyPost(request, backendPath, transform = null) {
  if (request.method !== "POST") return json({ ok: false }, { status: 405 });
  const proxy = verifyAppProxy(request);
  if (!proxy) return json({ ok: false }, { status: 401 });

  let text = await request.text();
  if (text.length > MAX_BODY) return json({ ok: false }, { status: 413 });
  if (transform) {
    let body;
    try {
      body = JSON.parse(text);
    } catch {
      return json({ ok: false }, { status: 400 });
    }
    text = JSON.stringify(transform(body));
  }
  try {
    const r = await backendRelay(proxy.shop, backendPath, text);
    return json(r.data && Object.keys(r.data).length ? r.data : { ok: r.ok }, { status: r.status });
  } catch (e) {
    console.error("Proxy relay error:", e.message);
    return json({ ok: false }, { status: 502 });
  }
}
