// Unique coupon codes (lead popup v3). The backend hands out a single-use code
// the moment a shopper submits the popup and marks it `shopify_pending`; only
// this app holds the Admin API token, so it creates the matching discount in
// Shopify and reports back. Needs the optional `write_discounts` scope.
import { unauthenticated } from "./shopify.server";
import { backendFetch } from "./backend.server";

export const DISCOUNT_SCOPES = ["write_discounts"];

const BASIC = `#graphql
  mutation RetnerRewardBasic($d: DiscountCodeBasicInput!) {
    discountCodeBasicCreate(basicCodeDiscount: $d) { codeDiscountNode { id } userErrors { field message code } }
  }`;
const FREE_SHIPPING = `#graphql
  mutation RetnerRewardShipping($d: DiscountCodeFreeShippingInput!) {
    discountCodeFreeShippingCreate(freeShippingCodeDiscount: $d) { codeDiscountNode { id } userErrors { field message code } }
  }`;

function common(r) {
  const d = {
    title: `Retner reward ${r.code}`, code: r.code, startsAt: new Date().toISOString(),
    usageLimit: 1, appliesOncePerCustomer: true, customerSelection: { all: true },
    combinesWith: { orderDiscounts: false, productDiscounts: false, shippingDiscounts: r.type !== "free_shipping" },
  };
  if (r.expires_at) d.endsAt = new Date(r.expires_at).toISOString();
  if (Number(r.min_order) > 0) d.minimumRequirement = { subtotal: { greaterThanOrEqualToSubtotal: String(Number(r.min_order)) } };
  return d;
}

// Creates one reward in Shopify. Returns { ok, error }.
async function createDiscount(admin, r) {
  let mutation, variables;
  if (r.type === "percent") {
    mutation = BASIC;
    variables = { d: { ...common(r), customerGets: { items: { all: true }, value: { percentage: Math.min(1, Math.max(0.01, Number(r.value) / 100)) } } } };
  } else if (r.type === "fixed") {
    mutation = BASIC;
    variables = { d: { ...common(r), customerGets: { items: { all: true }, value: { discountAmount: { amount: String(Number(r.value)), appliesOnEachItem: false } } } } };
  } else if (r.type === "free_shipping") {
    mutation = FREE_SHIPPING;
    variables = { d: { ...common(r), destination: { all: true } } };
  } else {
    return { ok: false, error: `${r.type || "unknown"} rewards are not created in Shopify (add the gift by hand)` };
  }
  const res = await admin.graphql(mutation, { variables });
  const j = await res.json();
  if (j.errors && j.errors.length) {
    const msg = j.errors.map((e) => e.message).join("; ");
    return { ok: false, error: msg, needsScope: /write_discounts|Access denied/i.test(msg) };
  }
  const out = j.data?.discountCodeBasicCreate || j.data?.discountCodeFreeShippingCreate || {};
  const errs = out.userErrors || [];
  // Already created on an earlier run that failed to report back: good enough.
  if (errs.some((e) => /unique|already|taken/i.test(e.message))) return { ok: true };
  if (errs.length) return { ok: false, error: errs.map((e) => `${e.code || ""} ${e.message}`.trim()).join("; ") };
  return { ok: !!out.codeDiscountNode?.id, error: out.codeDiscountNode?.id ? null : "Shopify returned no discount id" };
}

// Pulls the store's pending codes, creates them, reports the result.
// Returns { pending, synced, failed, needsScope, errors[] }.
export async function syncPendingRewards(shop, { limit = 50, admin: given } = {}) {
  const summary = { pending: 0, synced: 0, failed: 0, needsScope: false, errors: [] };
  const p = await backendFetch(shop, `/my-store/rewards/pending?limit=${limit}`);
  const pending = p.ok && p.data.success ? p.data.rewards || [] : [];
  summary.pending = pending.length;
  if (!pending.length) return summary;
  let admin = given;
  if (!admin) {
    try { ({ admin } = await unauthenticated.admin(shop)); }
    catch (e) { summary.errors.push(`No offline session for ${shop}: ${e.message}`); return summary; }
  }
  const results = [];
  for (const r of pending) {
    let out;
    try { out = await createDiscount(admin, r); }
    catch (e) { out = { ok: false, error: e.message }; }
    if (out.needsScope) summary.needsScope = true;
    if (out.ok) summary.synced += 1; else { summary.failed += 1; summary.errors.push(`${r.code}: ${out.error}`); }
    results.push({ id: r.id, ok: !!out.ok, error: out.ok ? undefined : String(out.error || "").slice(0, 300) });
    if (out.needsScope) break; // every other code would fail the same way
  }
  if (results.length) await backendFetch(shop, "/my-store/rewards/synced", { method: "POST", body: { results } });
  return summary;
}
