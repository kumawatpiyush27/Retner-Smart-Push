// POST https://<shop>/apps/push/track  (Shopify app proxy)
// Storefront events used by automations: cart, product_view, visit, purchase.
import { json } from "@remix-run/node";
import { relayProxyPost } from "../proxy-events.server";

export const loader = () => json({ ok: true, method: "POST required" });

export const action = ({ request }) => relayProxyPost(request, "/track");
