// POST https://<shop>/apps/push/track  (Shopify app proxy -> /track)
// Storefront events used by automations: cart, product_view, visit.
import { json } from "@remix-run/node";
import { handleProxyEvent } from "../proxy-events.server";

export const loader = () => json({ ok: true, method: "POST required" });

export const action = ({ request }) => handleProxyEvent(request);
