import { json } from "@remix-run/node";
import { useActionData, useLoaderData, useNavigation, useSubmit } from "@remix-run/react";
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
  Banner,
  ProgressBar,
  List,
  Divider,
} from "@shopify/polaris";
import { authenticate } from "../shopify.server";
import { backendFetch, dashboardUrl } from "../backend.server";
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

export const loader = async ({ request }) => {
  const { session } = await authenticate.admin(request);
  const res = await backendFetch(session.shop, "/my-store/plan");
  return json({
    data: res.ok && res.data.success ? res.data : null,
    error: res.ok && res.data.success ? null : "Could not load your plan. Please refresh the page.",
    dashboardPlanUrl: dashboardUrl(session.shop, "plan"),
  });
};

export const action = async ({ request }) => {
  const { session } = await authenticate.admin(request);
  const form = await request.formData();
  const type = String(form.get("actionType") || "select_plan");
  if (type === "dismiss_prompt") {
    const res = await backendFetch(session.shop, "/my-store/prompts/dismiss", { method: "POST", body: { key: String(form.get("key") || "") } });
    return json({ ok: !!(res.ok && res.data.success), closes: true });
  }
  // The merchant's choice applies right away; paid plans leave a request for billing follow-up.
  const plan = String(form.get("plan") || "");
  const res = await backendFetch(session.shop, "/my-store/select-plan", { method: "POST", body: { plan } });
  if (!res.ok || !res.data.success) return json({ ok: false, message: res.data.error || "Could not change your plan. Please try again." });
  return json({
    ok: true,
    message: `${res.data.plan?.name || "Plan"} plan selected. It is active now${res.data.plan?.price ? "; we will email you about billing, nothing is charged automatically" : ""}.`,
    plan: res.data.plan,
    entitlements: res.data.entitlements,
    request: res.data.pending_request,
  });
};

export default function PlanPage() {
  const { data, error, dashboardPlanUrl } = useLoaderData();
  const result = useActionData();
  const submit = useSubmit();
  const navigation = useNavigation();
  const busyPlan = navigation.state === "submitting" ? navigation.formData?.get("plan") : null;

  const usage = result?.entitlements?.usage || data?.usage;
  const plan = result?.plan || data?.plan;
  const trial = result?.entitlements?.trial || data?.trial;
  const onTrial = !!trial?.active;
  const plans = data?.plans || [];
  const pending = result ? result.request || null : data?.pending_request || null;
  const unlimitedNow = onTrial || usage?.limit === null;
  const pct = unlimitedNow ? 0 : Math.min(100, Number(usage?.percent) || 0);
  const tone = pct >= 100 ? "critical" : pct >= 80 ? "highlight" : "primary";
  const curIdx = plans.findIndex((p) => p.key === plan?.key);

  const selectPlan = (p) => {
    const allowance = p.limit === null ? "unlimited impressions" : `${num(p.limit)} impressions a month`;
    const ok = window.confirm(`Select the ${p.name} plan (${allowance}${p.price ? `, ${usd(p.price)}/month` : ", free"})?${p.price ? " It applies right away; we will email you about billing, nothing is charged automatically." : ""}`);
    if (ok) submit({ actionType: "select_plan", plan: p.key }, { method: "POST" });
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
            {pending && (
              <Banner
                tone="info"
                title={`${pending.plan_name} plan selected on ${dateShort(pending.created_at)}`}
                action={pending.mailto ? { content: "Email us", url: pending.mailto, external: true } : undefined}
              >
                <p>It is active now. We will email you about billing; nothing is charged automatically.</p>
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
              <Text variant="headingMd" as="h2">Choose a plan</Text>
              <Text tone="subdued">Your choice applies right away. Paid plans are billed after we confirm with you by email; nothing is charged automatically.</Text>
              <InlineGrid columns={{ xs: 1, md: 3, lg: 5 }} gap="300">
                {plans.map((p, i) => {
                  const isCurrent = p.key === plan?.key && !plan?.custom_limit;
                  const isSelected = isCurrent && plan?.selected;
                  const upgrade = i > curIdx || !plan?.selected;
                  return (
                    <Card key={p.key}>
                      <BlockStack gap="300">
                        <InlineStack align="space-between" blockAlign="center">
                          <Text variant="headingMd" as="h3">{p.name}</Text>
                          {isSelected ? <Badge tone="success">Your plan</Badge> : isCurrent ? <Badge>{onTrial ? "After the trial" : "Current"}</Badge> : p.key === "growth" && curIdx < 1 ? <Badge tone="info">Most popular</Badge> : null}
                        </InlineStack>
                        <Text variant="headingXl" as="p">{p.price === null ? "Custom" : p.price ? usd(p.price) : "Free"}{p.price ? <Text as="span" tone="subdued" variant="bodySm"> / month</Text> : null}</Text>
                        {p.price ? <Text tone="subdued" variant="bodySm">or {usd(p.price * (data?.annual_months || 10))} / year (2 months free)</Text> : null}
                        <Box background="bg-surface-secondary" padding="200" borderRadius="200">
                          <Text fontWeight="semibold">{p.limit === null ? "Unlimited impressions" : `${num(p.limit)} impressions / month`}</Text>
                        </Box>
                        <Text tone="subdued">{p.blurb}</Text>
                        <List>
                          {p.features.map((f) => <List.Item key={f}>{f}</List.Item>)}
                        </List>
                        {isSelected ? (
                          <Button disabled fullWidth>Selected</Button>
                        ) : p.price === null ? (
                          <Button fullWidth url={`mailto:${data.contact_email}?subject=${encodeURIComponent("SmartPush Scale plan")}`} external>Contact us</Button>
                        ) : (
                          <Button variant={upgrade ? "primary" : "secondary"} fullWidth loading={busyPlan === p.key} onClick={() => selectPlan(p)}>
                            Select {p.name}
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
                  <Text variant="headingMd" as="h3">Need Scale, a custom allowance, or yearly billing?</Text>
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
