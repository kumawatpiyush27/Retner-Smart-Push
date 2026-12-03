import { json, redirect } from "@remix-run/node";
import { useEffect, useState } from "react";
import { useActionData, useLoaderData, useNavigate, useNavigation, useSubmit } from "@remix-run/react";
import {
  Page,
  Layout,
  Card,
  Text,
  BlockStack,
  InlineStack,
  InlineGrid,
  Box,
  Badge,
  Button,
  ButtonGroup,
  Banner,
  ProgressBar,
  List,
  Divider,
} from "@shopify/polaris";
import { authenticate, billingIsTest } from "../shopify.server";
import { backendFetch, dashboardUrl } from "../backend.server";
import { activeSubscription, cancelAll, createSubscription, isManagedPricingError, managedPricingUrl, syncBackend } from "../billing.server";
import PlanPrompts, { REVIEW_URL_FALLBACK, trialText } from "../components/PlanPrompts";

function usd(value) {
  return "$" + Number(value || 0).toLocaleString("en-US", { maximumFractionDigits: 0 });
}
function num(n) {
  return Number(n || 0).toLocaleString("en-US");
}
function dateShort(iso) {
  return iso ? new Date(iso).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" }) : "—";
}

// Shopify's approval screen URL for a plan; the browser opens it top-level and
// Shopify brings the merchant back into the embedded app at ?billing=return.
async function confirmationUrlFor(admin, shop, planKey, interval, trial) {
  // Still on the free trial: the paid plan starts charging when the trial would have ended.
  const trialDays = trial?.active && trial.days_left > 0 ? Math.min(30, Number(trial.days_left)) : 0;
  try {
    return await createSubscription(admin, {
      planKey, interval, trialDays,
      returnUrl: `https://admin.shopify.com/store/${shop.split(".")[0]}/apps/${process.env.SHOPIFY_API_KEY}/app/plan?billing=return&plan=${encodeURIComponent(planKey)}`,
    });
  } catch (e) {
    // App enrolled in Shopify App Pricing: the merchant chooses on Shopify's pricing page instead.
    if (isManagedPricingError(e)) return managedPricingUrl(shop);
    throw e;
  }
}

export const loader = async ({ request }) => {
  const { session, billing, admin } = await authenticate.admin(request);
  const url = new URL(request.url);
  let confirmationUrl = null;
  // Back from Shopify's approval screen: read the subscription and store it on the backend.
  if (url.searchParams.get("billing") === "return") {
    const sub = await activeSubscription(admin).catch((e) => { console.error("activeSubscriptions failed:", e.message); return null; });
    const planKey = url.searchParams.get("plan") || "";
    if (sub) await syncBackend(session.shop, sub, "approved");
    const q = new URLSearchParams({ billed: sub ? sub.plan : "", wanted: planKey });
    if (url.searchParams.get("host")) q.set("host", url.searchParams.get("host"));
    q.set("shop", session.shop);
    return redirect(`/app/plan?${q}`);
  }
  // Opened from the dashboard with a plan preselected: go straight to Shopify.
  const pick = url.searchParams.get("pick");
  if (pick) {
    const res0 = await backendFetch(session.shop, "/my-store/plan");
    const trial = res0.ok ? res0.data.trial : null;
    if (pick === "free") {
      try { await cancelAll(billing); await syncBackend(session.shop, null, "picked_free"); }
      catch (e) { if (isManagedPricingError(e)) confirmationUrl = managedPricingUrl(session.shop); }
    }
    else confirmationUrl = await confirmationUrlFor(admin, session.shop, pick, url.searchParams.get("interval") === "yearly" ? "yearly" : "monthly", trial).catch(() => null);
  }
  // Managed pricing has no return hop we control, so read the subscription on every visit.
  if (!pick) {
    const sub = await activeSubscription(admin).catch(() => undefined);
    if (sub !== undefined) await syncBackend(session.shop, sub, "visit").catch(() => null);
  }
  const res = await backendFetch(session.shop, "/my-store/plan");
  return json({
    data: res.ok && res.data.success ? res.data : null,
    error: res.ok && res.data.success ? null : "Could not load your plan. Please refresh the page.",
    dashboardPlanUrl: dashboardUrl(session.shop, "plan"),
    billed: url.searchParams.get("billed") || null,
    wanted: url.searchParams.get("wanted") || null,
    billingTest: billingIsTest(),
    confirmationUrl,
  });
};

export const action = async ({ request }) => {
  const { session, billing, admin } = await authenticate.admin(request);
  const form = await request.formData();
  const type = String(form.get("actionType") || "select_plan");
  if (type === "dismiss_prompt") {
    const res = await backendFetch(session.shop, "/my-store/prompts/dismiss", { method: "POST", body: { key: String(form.get("key") || "") } });
    return json({ ok: !!(res.ok && res.data.success), closes: true });
  }
  // Paid plans go through Shopify Billing (approval screen, then back here).
  // Free cancels the Shopify subscription and tells the backend.
  const plan = String(form.get("plan") || "");
  const interval = String(form.get("interval") || "monthly") === "yearly" ? "yearly" : "monthly";
  if (plan === "free") {
    try { await cancelAll(billing); }
    catch (e) {
      if (isManagedPricingError(e)) return json({ ok: true, confirmationUrl: managedPricingUrl(session.shop), plan: "free" });
      return json({ ok: false, message: `Could not cancel the subscription on Shopify: ${e.message}` });
    }
    const res = await syncBackend(session.shop, null, "picked_free");
    if (!res.ok || !res.data.success) return json({ ok: false, message: res.data.error || "Could not change your plan. Please try again." });
    return json({ ok: true, message: "You are on the Free plan. Your subscribers, campaigns and automations are all kept.", plan: res.data.plan, entitlements: res.data.entitlements });
  }
  const res0 = await backendFetch(session.shop, "/my-store/plan");
  try {
    const confirmationUrl = await confirmationUrlFor(admin, session.shop, plan, interval, res0.ok ? res0.data.trial : null);
    return json({ ok: true, confirmationUrl, plan });
  } catch (e) {
    return json({ ok: false, message: `Shopify could not start the subscription: ${e.message}` });
  }
};

export default function PlanPage() {
  const { data, error, dashboardPlanUrl, billed, wanted, billingTest, confirmationUrl } = useLoaderData();
  const result = useActionData();
  // Since the subscription is read back on every visit (not only on ?billing=return),
  // a plan picked on Shopify's own pricing page is picked up too.
  // Shopify's approval screen must open at the top level (we are inside the admin iframe).
  const goTo = result?.confirmationUrl || confirmationUrl;
  const submit = useSubmit();
  const navigation = useNavigation();
  const navigate = useNavigate();
  useEffect(() => {
    if (!goTo) return;
    window.open(goTo, "_top");
    // ?pick= came from the dashboard: drop it so a revalidation does not create a second subscription.
    if (confirmationUrl) navigate("/app/plan", { replace: true });
  }, [goTo, confirmationUrl, navigate]);
  const busyPlan = navigation.state !== "idle" ? navigation.formData?.get("plan") : (goTo ? result?.plan || null : null);
  const [yearly, setYearly] = useState(data?.billing?.interval === "yearly");

  const usage = result?.entitlements?.usage || data?.usage;
  const plan = result?.plan || data?.plan;
  const trial = result?.entitlements?.trial || data?.trial;
  const onTrial = !!trial?.active;
  const plans = data?.plans || [];
  const billing = result?.entitlements?.billing || data?.billing || null;
  const unlimitedNow = onTrial || usage?.limit === null;
  const pct = unlimitedNow ? 0 : Math.min(100, Number(usage?.percent) || 0);
  const tone = pct >= 100 ? "critical" : pct >= 80 ? "highlight" : "primary";
  const curIdx = plans.findIndex((p) => p.key === plan?.key);

  const selectPlan = (p) => {
    if (p.price) return submit({ actionType: "select_plan", plan: p.key, interval: yearly ? "yearly" : "monthly" }, { method: "POST" });
    const ok = window.confirm(billing?.subscription_id ? "Move to Free? Your Shopify subscription is cancelled and the unused part is credited. Everything you built is kept." : "Select the Free plan?");
    if (ok) submit({ actionType: "select_plan", plan: "free" }, { method: "POST" });
  };
  const leaveReview = () => window.open(data?.review_url || REVIEW_URL_FALLBACK, "_blank", "noopener");

  const entitlements = data ? { prompts: data.prompts, usage: data.usage, trial, review_url: data.review_url } : null;

  return (
    <Page
      title="Plan & usage"
      backAction={{ content: "Dashboard", url: "/app" }}
      secondaryActions={[{ content: "Open in dashboard", onAction: () => window.open(dashboardPlanUrl, "_blank") }]}
    >
      <PlanPrompts entitlements={entitlements} action="/app/plan" />
      <Layout>
        <Layout.Section>
          <BlockStack gap="300">
            {error && <Banner tone="critical">{error}</Banner>}
            {result?.message && <Banner tone={result.ok ? "success" : "warning"}>{result.message}</Banner>}
            {goTo && <Banner tone="info" title="Opening Shopify's approval screen…"><p>If nothing happens, <a href={goTo} target="_top" rel="noreferrer">open it here</a>.</p></Banner>}
            {billed && <Banner tone="success" title={`${plan?.name || billed} plan is active`}><p>Shopify approved the subscription. It is on your Shopify bill from now; every feature of the plan is live.</p></Banner>}
            {!billed && wanted && <Banner tone="warning" title="The subscription was not approved"><p>Shopify did not confirm the {wanted} plan, so nothing changed. Try again whenever you like.</p></Banner>}
            {billingTest && <Banner tone="info"><p>Billing is in <b>test mode</b>: Shopify shows the approval screen but does not charge. Set SHOPIFY_BILLING_LIVE=1 on the app to charge for real.</p></Banner>}
            {trial && (
              <Banner
                tone={onTrial ? "info" : plan?.selected ? "success" : "warning"}
                title={onTrial ? `Free trial · ${trial.days_left} day${trial.days_left === 1 ? "" : "s"} left` : plan?.selected ? `Your free trial has ended · ${plan.name} plan` : "Your free trial has ended · choose a plan"}
                action={{ content: "Leave a review", onAction: leaveReview }}
              >
                <p>
                  {onTrial
                    ? `${trialText(trial)} Pick the plan you want afterwards below; it applies when the trial ends.`
                    : `${trialText(trial)} ${plan?.selected ? `You are on the ${plan.name} plan.` : "Pick a plan below to keep going; your data is kept either way."}`}
                </p>
              </Banner>
            )}
            {billing?.subscription_id && (
              <Banner tone="success" title={`Billed through Shopify · ${billing.interval === "yearly" ? "yearly" : "monthly"}${billing.test ? " · test" : ""}`}>
                <p>{billing.period_end ? `Next charge on ${dateShort(billing.period_end)}. ` : ""}The charge appears on your Shopify bill. Change or cancel any time on this page.</p>
              </Banner>
            )}
          </BlockStack>
        </Layout.Section>

        {usage && plan && (
          <Layout.Section>
            <Card>
              <BlockStack gap="400">
                <InlineStack align="space-between" blockAlign="center" gap="300">
                  <BlockStack gap="100">
                    <InlineStack gap="200" blockAlign="center">
                      <Text variant="headingLg" as="h2">{onTrial ? "Unlimited (trial)" : `${plan.name} plan`}</Text>
                      <Badge tone={onTrial ? "attention" : plan.custom_limit ? "attention" : "success"}>{onTrial ? "Free trial" : plan.custom_limit ? "Custom allowance" : "Current"}</Badge>
                    </InlineStack>
                    <Text tone="subdued">
                      {onTrial ? "Free during the trial" : plan.price === null ? "Custom pricing" : plan.price === 0 ? "Free" : `${usd(plan.price)} per month`}
                    </Text>
                  </BlockStack>
                  <Text variant="headingMd" as="p">{num(usage.used)} / {unlimitedNow ? "∞" : num(usage.limit)}</Text>
                </InlineStack>
                <ProgressBar progress={pct} tone={tone} size="small" />
                <Text tone="subdued" variant="bodySm">
                  {unlimitedNow ? "Unlimited impressions this month" : `${pct}% of this month's impressions used`} · resets on {dateShort(usage.resets_on)}
                </Text>
                <Divider />
                <InlineGrid columns={{ xs: 2, md: 4 }} gap="400">
                  <BlockStack gap="100"><Text tone="subdued">Campaigns</Text><Text variant="headingLg">{num(usage.campaigns)}</Text></BlockStack>
                  <BlockStack gap="100"><Text tone="subdued">Automations</Text><Text variant="headingLg">{num(usage.automations)}</Text></BlockStack>
                  <BlockStack gap="100"><Text tone="subdued">Total used</Text><Text variant="headingLg">{num(usage.used)}</Text></BlockStack>
                  <BlockStack gap="100"><Text tone="subdued">Remaining</Text><Text variant="headingLg">{unlimitedNow ? "Unlimited" : num(usage.remaining)}</Text></BlockStack>
                </InlineGrid>
                <Text tone="subdued" variant="bodySm">
                  An impression is one notification delivered to a push service, including automations. Test sends are free.
                </Text>
              </BlockStack>
            </Card>
          </Layout.Section>
        )}

        {plans.length > 0 && (
          <Layout.Section>
            <BlockStack gap="300">
              <InlineStack align="space-between" blockAlign="center" gap="300">
                <BlockStack gap="100">
                  <Text variant="headingMd" as="h2">Choose a plan</Text>
                  <Text tone="subdued">Paid plans are approved and billed through Shopify; the plan is live the moment you approve.{onTrial ? " Pick one during the trial and the charge starts only when the trial ends." : ""}</Text>
                </BlockStack>
                <ButtonGroup variant="segmented">
                  <Button pressed={!yearly} onClick={() => setYearly(false)}>Monthly</Button>
                  <Button pressed={yearly} onClick={() => setYearly(true)}>Yearly · 2 months free</Button>
                </ButtonGroup>
              </InlineStack>
              <InlineGrid columns={{ xs: 1, md: 2, lg: 4 }} gap="300">
                {plans.map((p, i) => {
                  const isCurrent = p.key === plan?.key && !plan?.custom_limit;
                  const isSelected = isCurrent && plan?.selected && (!p.price || !billing?.interval || billing.interval === (yearly ? "yearly" : "monthly"));
                  const upgrade = i > curIdx || !plan?.selected;
                  return (
                    <Card key={p.key}>
                      <BlockStack gap="300">
                        <InlineStack align="space-between" blockAlign="center">
                          <Text variant="headingMd" as="h3">{p.name}</Text>
                          {isSelected ? <Badge tone="success">Your plan</Badge> : isCurrent ? <Badge>{onTrial ? "After the trial" : "Current"}</Badge> : p.key === "growth" && curIdx < 1 ? <Badge tone="info">Most popular</Badge> : null}
                        </InlineStack>
                        <Text variant="headingXl" as="p">{p.price === null ? (p.from ? `From ${usd(p.from)}` : "Custom") : p.price ? (yearly ? usd(p.price * (data?.annual_months || 10)) : usd(p.price)) : "Free"}{p.price || p.from ? <Text as="span" tone="subdued" variant="bodySm"> / {yearly && p.price ? "year" : "month"}</Text> : null}</Text>
                        {p.price ? <Text tone="subdued" variant="bodySm">{yearly ? `${usd(p.price)} / month billed yearly · 2 months free` : `or ${usd(p.price * (data?.annual_months || 10))} / year (2 months free)`}</Text> : p.from ? <Text tone="subdued" variant="bodySm">Priced for your volume · invoice billing</Text> : null}
                        <Box background="bg-surface-secondary" padding="200" borderRadius="200">
                          <Text fontWeight="semibold">{p.limit === null ? "Unlimited impressions" : `${num(p.limit)} impressions / month`}</Text>
                        </Box>
                        <Text tone="subdued">{p.blurb}</Text>
                        <List>
                          {p.features.map((f) => <List.Item key={f}>{f}</List.Item>)}
                        </List>
                        {isSelected ? (
                          <Button disabled fullWidth>{p.price ? "Current plan" : "Selected"}</Button>
                        ) : p.price === null ? (
                          <Button fullWidth url={`mailto:${data.contact_email}?subject=${encodeURIComponent("SmartPush custom plan")}`} external>Contact us</Button>
                        ) : (
                          <Button variant={upgrade ? "primary" : "secondary"} fullWidth loading={busyPlan === p.key} onClick={() => selectPlan(p)}>
                            {p.price ? (isCurrent ? `Switch to ${yearly ? "yearly" : "monthly"}` : `Choose ${p.name}`) : "Move to Free"}
                          </Button>
                        )}
                      </BlockStack>
                    </Card>
                  );
                })}
              </InlineGrid>
            </BlockStack>
          </Layout.Section>
        )}

        {data && (
          <Layout.Section>
            <Card>
              <InlineStack align="space-between" blockAlign="center" gap="300">
                <BlockStack gap="100">
                  <Text variant="headingMd" as="h3">Need more than a million impressions a month, or invoice billing?</Text>
                  <Text tone="subdued">Write to us and we will set it up for your store.</Text>
                </BlockStack>
                <Button url={`mailto:${data.contact_email}?subject=${encodeURIComponent("SmartPush custom plan")}`} external>
                  Contact us
                </Button>
              </InlineStack>
            </Card>
          </Layout.Section>
        )}
      </Layout>
    </Page>
  );
}
