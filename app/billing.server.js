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
