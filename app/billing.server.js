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

// Two ways a shop can be billed:
//  1. Billing API: we create the subscription (names starter / growth_yearly …).
//  2. Shopify App Pricing (managed pricing, set up in the Dev Dashboard): the
//     merchant picks a plan on Shopify's own pricing page and the subscription
//     is named after that plan ("Starter", "Growth yearly" …). Shopify refuses
//     Billing API calls in that mode, so we fall back to sending the merchant
//     to that page.
const APP_HANDLE = process.env.SHOPIFY_APP_HANDLE || "retner-smartpush-live";
export function managedPricingUrl(shop) {
  return `https://admin.shopify.com/store/${shop.split(".")[0]}/charges/${APP_HANDLE}/pricing_plans`;
}
export function isManagedPricingError(e) {
  return /App Pricing/i.test(String(e && e.message || e));
}

// Map any subscription (ours or a managed-pricing plan) to a backend plan key + interval.
export function classify(sub) {
  const known = BILLING_PLANS[sub.name];
  const li = (sub.lineItems || [])[0];
  const pd = li?.plan?.pricingDetails || {};
  const amount = Number(pd.price?.amount || 0);
  const name = String(sub.name || "").toLowerCase();
  const interval = known ? known.interval : (pd.interval === "ANNUAL" || /year|annual/.test(name)) ? "yearly" : "monthly";
  let plan = known ? known.plan_key : null;
  if (!plan) {
    if (/pro|unlimited|scale/.test(name)) plan = "pro";
    else if (/growth/.test(name)) plan = "growth";
    else if (/starter/.test(name)) plan = "starter";
    else if (amount >= (interval === "yearly" ? 790 : 79)) plan = "pro";
    else if (amount >= (interval === "yearly" ? 290 : 29)) plan = "growth";
    else if (amount > 0) plan = "starter";
  }
  return plan ? { plan, interval } : null;
}

const ACTIVE_QUERY = `#graphql
  { currentAppInstallation { activeSubscriptions { id name status test currentPeriodEnd
      lineItems { plan { pricingDetails { ... on AppRecurringPricing { price { amount currencyCode } interval } } } } } } }`;

// The active paid subscription (if any) as the backend wants it. `admin` is the
// Admin GraphQL client; falls back to billing.check when only that is given.
export async function activeSubscription(adminOrBilling) {
  let subs = [];
  if (adminOrBilling && typeof adminOrBilling.graphql === "function") {
    const r = await adminOrBilling.graphql(ACTIVE_QUERY);
    subs = (await r.json())?.data?.currentAppInstallation?.activeSubscriptions || [];
  } else {
    const r = await adminOrBilling.check({ plans: ALL_BILLING_NAMES, isTest: billingIsTest() });
    subs = r.appSubscriptions || [];
  }
  for (const sub of subs) {
    if (String(sub.status || "ACTIVE").toUpperCase() !== "ACTIVE") continue;
    const c = classify(sub);
    if (!c) continue;
    return { subscription_id: sub.id, name: sub.name, plan: c.plan, interval: c.interval, status: "ACTIVE", current_period_end: sub.currentPeriodEnd || null, test: !!sub.test };
  }
  return null;
}

// Tell the backend what Shopify says. `sub` null = no active subscription → Free.
export async function syncBackend(shop, sub, reason) {
  const body = sub
    ? { status: "ACTIVE", plan: sub.plan, interval: sub.interval, subscription_id: sub.subscription_id, current_period_end: sub.current_period_end, test: sub.test, reason }
    : { status: "NONE", reason, force: reason === "picked_free" || reason === "uninstalled" };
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
