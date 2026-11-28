// APP_SUBSCRIPTIONS_UPDATE: Shopify tells us when a subscription becomes
// active, is cancelled, expires, is declined or frozen (Billing API and
// Shopify App Pricing alike). The backend keeps the plan in step.
import { authenticate } from "../shopify.server";
import { backendFetch } from "../backend.server";
import { activeSubscription, classify, syncBackend } from "../billing.server";

export const action = async ({ request }) => {
  const { payload, topic, shop, admin } = await authenticate.webhook(request);
  console.log(`Received ${topic} webhook for ${shop}`);
  const sub = payload?.app_subscription || {};
  const status = String(sub.status || "").toUpperCase();
  try {
    // Best source: what Shopify says is active right now (handles plan switches cleanly).
    if (admin) {
      const live = await activeSubscription(admin).catch(() => undefined);
      if (live !== undefined) { await syncBackend(shop, live, "webhook"); return new Response(); }
    }
    const c = classify(sub);
    await backendFetch(shop, "/my-store/billing-sync", {
      method: "POST",
      body: { status: status || "UNKNOWN", subscription_id: sub.admin_graphql_api_id || null, plan: c ? c.plan : null, interval: c ? c.interval : null, reason: "webhook" },
    });
  } catch (e) {
    console.error("billing-sync failed:", e.message);
  }
  return new Response();
};
