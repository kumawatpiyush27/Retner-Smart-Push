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

function money(value, currency) {
  try {
    return new Intl.NumberFormat("en-IN", { style: "currency", currency: currency || "INR", maximumFractionDigits: 0 }).format(Number(value) || 0);
  } catch {
    return "₹" + Math.round(Number(value) || 0);
  }
}
function num(n) {
  return Number(n || 0).toLocaleString("en-IN");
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
  const busyPlan = navigation.state === "submitting" ? navigation.formData?.get("plan") : null;

  const usage = data?.usage;
  const plan = data?.plan;
  const plans = data?.plans || [];
  const pending = result?.request || data?.pending_request || null;
  const pct = Math.min(100, Number(usage?.percent) || 0);
  const tone = pct >= 100 ? "critical" : pct >= 80 ? "highlight" : "primary";
  const curIdx = plans.findIndex((p) => p.key === plan?.key);

  const requestPlan = (p) => {
    const ok = window.confirm(`Request the ${p.name} plan (${num(p.limit)} notifications a month${p.price ? `, ${money(p.price)}/month` : ""})? We confirm by email before anything is charged.`);
    if (ok) submit({ plan: p.key }, { method: "POST" });
  };

  return (
    <Page
      title="Plan & usage"
      backAction={{ content: "Dashboard", url: "/app" }}
      secondaryActions={[{ content: "Open in dashboard", onAction: () => window.open(dashboardPlanUrl, "_blank") }]}
    >
      <Layout>
        <Layout.Section>
          <BlockStack gap="300">
            {error && <Banner tone="critical">{error}</Banner>}
            {result?.message && <Banner tone={result.ok ? "success" : "warning"}>{result.message}</Banner>}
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
                      <Text variant="headingLg" as="h2">{plan.name} plan</Text>
                      <Badge tone={plan.custom_limit ? "attention" : "success"}>{plan.custom_limit ? "Custom allowance" : "Current"}</Badge>
                    </InlineStack>
                    <Text tone="subdued">
                      {plan.price === null ? "Custom pricing" : plan.price === 0 ? "Free" : `${money(plan.price)} per month`}
                    </Text>
                  </BlockStack>
                  <Text variant="headingMd" as="p">{num(usage.used)} / {num(usage.limit)}</Text>
                </InlineStack>
                <ProgressBar progress={pct} tone={tone} size="small" />
                <Text tone="subdued" variant="bodySm">
                  {pct}% of this month's notifications used · resets on {dateShort(usage.resets_on)}
                </Text>
                <Divider />
                <InlineGrid columns={{ xs: 2, md: 4 }} gap="400">
                  <BlockStack gap="100"><Text tone="subdued">Campaigns</Text><Text variant="headingLg">{num(usage.campaigns)}</Text></BlockStack>
                  <BlockStack gap="100"><Text tone="subdued">Automations</Text><Text variant="headingLg">{num(usage.automations)}</Text></BlockStack>
                  <BlockStack gap="100"><Text tone="subdued">Total used</Text><Text variant="headingLg">{num(usage.used)}</Text></BlockStack>
                  <BlockStack gap="100"><Text tone="subdued">Remaining</Text><Text variant="headingLg">{num(usage.remaining)}</Text></BlockStack>
                </InlineGrid>
                <Text tone="subdued" variant="bodySm">
                  Every notification delivered to a push service counts, including automations. Test sends are free.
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
                          {isCurrent ? <Badge tone="success">Current</Badge> : p.key === "growth" && curIdx < 1 ? <Badge tone="info">Most popular</Badge> : null}
                        </InlineStack>
                        <Text variant="headingXl" as="p">{p.price ? money(p.price) : "Free"}{p.price ? <Text as="span" tone="subdued" variant="bodySm"> / month</Text> : null}</Text>
                        <Box background="bg-surface-secondary" padding="200" borderRadius="200">
                          <Text fontWeight="semibold">{num(p.limit)} notifications / month</Text>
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
                  <Text variant="headingMd" as="h3">Need more than Pro, or an annual deal?</Text>
                  <Text tone="subdued">Write to us and we will set up a custom allowance for your store.</Text>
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
