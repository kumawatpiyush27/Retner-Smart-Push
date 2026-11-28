// APP_SUBSCRIPTIONS_UPDATE: Shopify tells us when a subscription becomes
// active, is cancelled, expires, is declined or frozen. The backend keeps the
// plan in step (an inactive subscription drops the store to Free).
import { authenticate } from "../shopify.server";
import { BILLING_PLANS } from "../shopify.server";
import { backendFetch } from "../backend.server";

export const action = async ({ request }) => {
  const { payload, topic, shop } = await authenticate.webhook(request);
  console.log(`Received ${topic} webhook for ${shop}`);
  const sub = payload?.app_subscription || {};
  const b = BILLING_PLANS[sub.name] || null;
  const status = String(sub.status || "").toUpperCase();
  try {
    await backendFetch(shop, "/my-store/billing-sync", {
      method: "POST",
      body: {
        status: status || "UNKNOWN",
        subscription_id: sub.admin_graphql_api_id || null,
        plan: b ? b.plan_key : null,
        interval: b ? b.interval : null,
        test: !!sub.test,
        reason: "webhook",
      },
    });
  } catch (e) {
    console.error("billing-sync failed:", e.message);
  }
  return new Response();
};
