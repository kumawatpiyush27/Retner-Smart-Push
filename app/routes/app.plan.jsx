import { json } from "@remix-run/node";
import { useActionData, useLoaderData, useNavigation, useSubmit, useFetcher } from "@remix-run/react";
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
  const type = String(form.get("actionType") || "request_plan");
  if (type === "extend_trial") {
    const res = await backendFetch(session.shop, "/my-store/trial/extend", { method: "POST", body: {} });
    if (!res.ok || !res.data.success) return json({ ok: false, message: res.data.error || "Could not extend the trial." });
    return json({ ok: true, closes: true, message: `Thank you! Your trial now runs until ${dateShort(res.data.entitlements?.trial?.ends_at)}.`, entitlements: res.data.entitlements });
  }
  if (type === "dismiss_prompt") {
    const res = await backendFetch(session.shop, "/my-store/prompts/dismiss", { method: "POST", body: { key: String(form.get("key") || "") } });
    return json({ ok: !!(res.ok && res.data.success), closes: true });
  }
  const plan = String(form.get("plan") || "");
  const res = await backendFetch(session.shop, "/my-store/upgrade-request", { method: "POST", body: { plan } });
  if (!res.ok || !res.data.success) return json({ ok: false, message: res.data.error || "Could not send your request. Please try again." });
  return json({
    ok: true,
    message: `Request sent. We will email you when the ${res.data.request?.plan_name || "new"} plan is active on your store.`,
    request: res.data.request,
  });
};

export default function PlanPage() {
  const { data, error, dashboardPlanUrl } = useLoaderData();
  const result = useActionData();
  const submit = useSubmit();
  const navigation = useNavigation();
  const extender = useFetcher();
  const busyPlan = navigation.state === "submitting" ? navigation.formData?.get("plan") : null;

  const usage = data?.usage;
  const plan = data?.plan;
  const trial = extender.data?.entitlements?.trial || data?.trial;
  const onTrial = !!trial?.active;
  const plans = data?.plans || [];
  const pending = result?.request || data?.pending_request || null;
  const unlimitedNow = onTrial || usage?.limit === null;
  const pct = unlimitedNow ? 0 : Math.min(100, Number(usage?.percent) || 0);
  const tone = pct >= 100 ? "critical" : pct >= 80 ? "highlight" : "primary";
  const curIdx = plans.findIndex((p) => p.key === plan?.key);

  const requestPlan = (p) => {
    const allowance = p.limit === null ? "unlimited impressions" : `${num(p.limit)} impressions a month`;
    const ok = window.confirm(`Request the ${p.name} plan (${allowance}${p.price ? `, ${usd(p.price)}/month` : ""})? We confirm by email before anything is charged.`);
    if (ok) submit({ plan: p.key }, { method: "POST" });
  };
  const extendTrial = () => {
    window.open(data?.review_url || REVIEW_URL_FALLBACK, "_blank", "noopener");
    extender.submit({ actionType: "extend_trial" }, { method: "POST" });
  };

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
            {extender.data?.message && <Banner tone={extender.data.ok ? "success" : "warning"}>{extender.data.message}</Banner>}
            {trial && (
              <Banner
                tone={onTrial ? "info" : trial.can_extend ? "warning" : "info"}
                title={onTrial ? `Free trial · ${trial.days_left} day${trial.days_left === 1 ? "" : "s"} left` : "Your free trial has ended"}
                action={trial.can_extend ? { content: `Leave a review, get +${trial.extension_days} days`, onAction: extendTrial, loading: extender.state !== "idle" } : undefined}
              >
                <p>
                  {onTrial
                    ? `${trialText(trial)} Then your store moves to the ${plan?.name || "Free"} plan.`
                    : `${trialText(trial)} ${trial.extended ? "It was already extended once; upgrade to keep segments and higher limits." : `Leave a review on our app and get ${trial.extension_days} more days free (extended version).`}`}
                </p>
              </Banner>
            )}
            {pending && (
              <Banner
                tone="info"
                title={`${pending.plan_name} plan requested on ${dateShort(pending.created_at)}`}
                action={pending.mailto ? { content: "Email us", url: pending.mailto, external: true } : undefined}
              >
                <p>We will switch your store over and confirm by email. Nothing is charged until you confirm with us.</p>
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
              <Text tone="subdued">Request a plan and we switch you over, usually the same day. No charge until you confirm with us.</Text>
              <InlineGrid columns={{ xs: 1, md: 3 }} gap="400">
                {plans.map((p, i) => {
                  const isCurrent = p.key === plan?.key && !plan?.custom_limit;
                  const isPending = pending && pending.plan === p.key;
                  const upgrade = i > curIdx;
                  return (
                    <Card key={p.key}>
                      <BlockStack gap="300">
                        <InlineStack align="space-between" blockAlign="center">
                          <Text variant="headingMd" as="h3">{p.name}</Text>
                          {isCurrent ? <Badge tone="success">Current</Badge> : p.key === "growth" && curIdx < 1 ? <Badge tone="info">Most popular</Badge> : p.key === "unlimited" && onTrial ? <Badge tone="attention">Your trial plan</Badge> : null}
                        </InlineStack>
                        <Text variant="headingXl" as="p">{p.price ? usd(p.price) : "Free"}{p.price ? <Text as="span" tone="subdued" variant="bodySm"> / month</Text> : null}</Text>
                        <Box background="bg-surface-secondary" padding="200" borderRadius="200">
                          <Text fontWeight="semibold">{p.limit === null ? "Unlimited impressions" : `${num(p.limit)} impressions / month`}</Text>
                        </Box>
                        <Text tone="subdued">{p.blurb}</Text>
                        <List>
                          {p.features.map((f) => <List.Item key={f}>{f}</List.Item>)}
                        </List>
                        {isCurrent ? (
                          <Button disabled fullWidth>Your current plan</Button>
                        ) : isPending ? (
                          <Button disabled fullWidth>Requested</Button>
                        ) : (
                          <Button variant={upgrade ? "primary" : "secondary"} fullWidth loading={busyPlan === p.key} onClick={() => requestPlan(p)}>
                            {upgrade ? "Request upgrade" : "Switch to this plan"}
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
                  <Text variant="headingMd" as="h3">Need a custom allowance, or an annual deal?</Text>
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
