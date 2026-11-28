// Shopify Billing glue: which subscription a shop has, and telling the
// backend (the source of truth for entitlements) about it.
import { BILLING_PLANS, billingIsTest } from "./shopify.server";
import { backendFetch } from "./backend.server";

export const ALL_BILLING_NAMES = Object.keys(BILLING_PLANS);

// Billing plan name for a backend plan key + interval ("growth", "yearly" → "growth_yearly").
export function billingName(planKey, interval) {
  const name = interval === "yearly" ? `${planKey}_yearly` : planKey;
  return BILLING_PLANS[name] ? name : null;
}

// The active subscription (if any) as the backend wants it.
export async function activeSubscription(billing) {
  const r = await billing.check({ plans: ALL_BILLING_NAMES, isTest: billingIsTest() });
  const sub = (r.appSubscriptions || []).find((x) => BILLING_PLANS[x.name]) || null;
  if (!sub) return null;
  const b = BILLING_PLANS[sub.name];
  return { subscription_id: sub.id, name: sub.name, plan: b.plan_key, interval: b.interval, status: "ACTIVE", current_period_end: sub.currentPeriodEnd || null, test: !!sub.test };
}

// Tell the backend what Shopify says. `sub` null = no active subscription → Free.
export async function syncBackend(shop, sub, reason) {
  const body = sub
    ? { status: "ACTIVE", plan: sub.plan, interval: sub.interval, subscription_id: sub.subscription_id, current_period_end: sub.current_period_end, test: sub.test, reason }
    : { status: "NONE", reason };
  return backendFetch(shop, "/my-store/billing-sync", { method: "POST", body });
}

// Creates the subscription ourselves and hands back Shopify's confirmation URL.
// (billing.request() answers fetch submissions with a 401 + App Bridge header
// that Remix treats as an error, so the approval screen never opened.)
const CREATE = `#graphql
  mutation SmartPushSubscribe($name: String!, $returnUrl: URL!, $test: Boolean, $trialDays: Int, $lineItems: [AppSubscriptionLineItemInput!]!) {
    appSubscriptionCreate(name: $name, returnUrl: $returnUrl, test: $test, trialDays: $trialDays, replacementBehavior: APPLY_IMMEDIATELY, lineItems: $lineItems) {
      confirmationUrl
      appSubscription { id }
      userErrors { field message }
    }
  }`;
export async function createSubscription(admin, { planKey, interval, returnUrl, trialDays }) {
  const name = billingName(planKey, interval);
  if (!name) throw new Error("Unknown plan");
  const b = BILLING_PLANS[name];
  const r = await admin.graphql(CREATE, { variables: {
    name, returnUrl, test: billingIsTest(), trialDays: trialDays || 0,
    lineItems: [{ plan: { appRecurringPricingDetails: { price: { amount: b.amount, currencyCode: "USD" }, interval: b.interval === "yearly" ? "ANNUAL" : "EVERY_30_DAYS" } } }],
  } });
  const d = (await r.json())?.data?.appSubscriptionCreate || {};
  if (d.userErrors?.length) throw new Error(d.userErrors.map((e) => e.message).join("; "));
  if (!d.confirmationUrl) throw new Error("Shopify did not return a confirmation URL");
  return d.confirmationUrl;
}

// Cancels every active SmartPush subscription (used when the merchant picks Free).
export async function cancelAll(billing) {
  const r = await billing.check({ plans: ALL_BILLING_NAMES, isTest: billingIsTest() });
  let n = 0;
  for (const sub of r.appSubscriptions || []) {
    if (!BILLING_PLANS[sub.name]) continue;
    await billing.cancel({ subscriptionId: sub.id, isTest: billingIsTest(), prorate: true });
    n += 1;
  }
  return n;
}
