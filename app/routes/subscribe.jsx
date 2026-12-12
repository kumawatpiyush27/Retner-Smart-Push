// POST https://<shop>/apps/push/subscribe  (Shopify app proxy -> /subscribe)
// Saves a shopper's push subscription and sends the welcome notification.
import { json } from "@remix-run/node";
import { db } from "../db.server";
import { verifyStorefront, cors, preflight } from "../headless.server";
import { isValidPushEndpoint, normalizeCartToken } from "../tracking.server";
import { appToken, backendUrl } from "../backend.server";

export const loader = async () => {
    return json({ status: "Active", method: "POST required" });
};

function clean(v, max) {
    return typeof v === "string" ? v.replace(/[\u0000-\u001f\u007f]/g, " ").trim().slice(0, max) : null;
}

export const action = async ({ request }) => {
    if (request.method === "OPTIONS") return preflight(request);
    if (request.method !== "POST") {
        return json({ error: "Method not allowed" }, { status: 405 });
    }
    const proxy = await verifyStorefront(request);
    if (!proxy) return json({ error: "Unauthorized" }, { status: 401 });

    try {
        const data = await request.json();
        const keys = data && data.keys;
        if (!isValidPushEndpoint(data && data.endpoint) || !keys || typeof keys.p256dh !== "string" || typeof keys.auth !== "string") {
            return cors(proxy, json({ error: "Missing required fields" }, { status: 400 }));
        }

        const host = clean(data.storeDomain, 253);
        const storeDomain = host && /^[a-z0-9.-]+$/i.test(host) ? host.toLowerCase() : null;
        const rows = await db.query(
            `INSERT INTO subscriptions (endpoint, keys, store_id, store_name, store_domain, cart_token, customer_id, last_seen_at)
             VALUES ($1, $2::jsonb, $3, $4, $5, $6, $7, NOW())
             ON CONFLICT (endpoint) DO UPDATE SET
               keys = EXCLUDED.keys,
               store_id = EXCLUDED.store_id,
               store_name = EXCLUDED.store_name,
               store_domain = EXCLUDED.store_domain,
               cart_token = COALESCE(EXCLUDED.cart_token, subscriptions.cart_token),
               customer_id = COALESCE(EXCLUDED.customer_id, subscriptions.customer_id),
               last_seen_at = NOW(),
               status = NULL,
               expired_at = NULL
             RETURNING (xmax = 0) AS inserted`,
            [
                data.endpoint,
                JSON.stringify({ p256dh: keys.p256dh, auth: keys.auth }),
                proxy.storeId,
                clean(data.storeName, 200),
                storeDomain,
                normalizeCartToken(data.cartToken),
                // Only Shopify's signed logged_in_customer_id; a body value could be anyone's id.
                proxy.headless ? null : proxy.customerId || null,
            ]
        );
        const isNewSubscriber = !!(rows[0] && rows[0].inserted);

        // Welcome notification only for brand-new subscribers.
        if (isNewSubscriber) {
            try {
                await fetch(`${backendUrl()}/api/trigger-welcome`, {
                    method: "POST",
                    headers: { "Content-Type": "application/json", Authorization: `Bearer ${appToken(proxy.shop)}` },
                    body: JSON.stringify({
                        storeId: proxy.storeId,
                        subscription: { endpoint: data.endpoint, keys: { p256dh: keys.p256dh, auth: keys.auth } },
                    }),
                });
            } catch (triggerError) {
                console.error("Welcome trigger error:", triggerError.message);
            }
        }

        return cors(proxy, json({ success: true }));
    } catch (error) {
        console.error("Subscription Error:", error.message);
        return cors(proxy, json({ error: "Server error" }, { status: 500 }));
    }
};
