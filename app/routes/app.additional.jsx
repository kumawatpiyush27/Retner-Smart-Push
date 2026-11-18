import { json } from "@remix-run/node";
import { useActionData, useLoaderData, useNavigation, useSubmit } from "@remix-run/react";
import {
  Page,
  Layout,
  Card,
  Text,
  BlockStack,
  InlineStack,
  Box,
  Badge,
  Button,
  Banner,
  InlineGrid,
} from "@shopify/polaris";
import { authenticate } from "../shopify.server";
import { backendFetch, dashboardUrl } from "../backend.server";

const AUTOMATIONS = [
  { key: "welcome", name: "Welcome notification", desc: "Thank new subscribers the moment they subscribe." },
  { key: "abandoned_cart", name: "Abandoned cart recovery", desc: "Up to 3 reminders with the product photo and a one-tap link that rebuilds the cart." },
  { key: "browse_abandonment", name: "Browse abandonment", desc: "Remind subscribers about a product they viewed but did not add to the cart." },
  { key: "winback", name: "Win-back", desc: "Bring back subscribers who have not visited for a while." },
];

const COMING_NEXT = [
  { name: "Price drop", desc: "Alert shoppers when a product they viewed gets cheaper." },
  { name: "Back in stock", desc: "Notify shoppers when a sold-out product is available again." },
  { name: "Order thank-you", desc: "Thank buyers after checkout and stop cart reminders instantly." },
  { name: "Shipping updates", desc: "Shipped, out for delivery and delivered notifications." },
];

export const loader = async ({ request }) => {
  const { session } = await authenticate.admin(request);
  const res = await backendFetch(session.shop, "/my-store/automations");
  return json({
    data: res.ok && res.data.success ? res.data : null,
    error: res.ok ? null : "Could not load automations. Please refresh.",
    editUrl: dashboardUrl(session.shop, "automations"),
  });
};

export const action = async ({ request }) => {
  const { session } = await authenticate.admin(request);
  const form = await request.formData();
  const key = String(form.get("key") || "");
  const enabled = form.get("enabled") === "true";

  const current = await backendFetch(session.shop, "/my-store/automations");
  const config = current.ok && current.data.automations ? current.data.automations[key] : null;
  if (!config) return json({ ok: false, message: "Could not load the automation. Please try again." });
  if (enabled && config.needs_review) {
    return json({ ok: false, message: "Please review this automation in the dashboard before turning it on." });
  }
  const { needs_review, imported_from_legacy, ...rest } = config;
  const res = await backendFetch(session.shop, "/my-store/automations", {
    method: "POST",
    body: { automation: key, config: { ...rest, enabled } },
  });
  if (!res.ok || !res.data.success) {
    const errors = (res.data && res.data.errors) || [];
    return json({ ok: false, message: errors[0] || "Could not update. Open the dashboard to finish the setup." });
  }
  return json({ ok: true, message: enabled ? "Automation turned on." : "Automation turned off." });
};

function statusBadge(cfg) {
  if (cfg && cfg.needs_review) return <Badge tone="warning">Review needed</Badge>;
  return cfg && cfg.enabled ? <Badge tone="success">On</Badge> : <Badge>Off</Badge>;
}

export default function AutomationsPage() {
  const { data, error, editUrl } = useLoaderData();
  const result = useActionData();
  const submit = useSubmit();
  const navigation = useNavigation();
  const busyKey = navigation.state === "submitting" ? navigation.formData?.get("key") : null;

  const openDashboard = () => window.open(editUrl, "_blank");
  const health = data?.health || {};

  return (
    <Page title="Automations" backAction={{ content: "Dashboard", url: "/app" }}
      primaryAction={{ content: "Edit in dashboard", onAction: openDashboard }}>
      <Layout>
        <Layout.Section>
          <BlockStack gap="300">
            {error && <Banner tone="critical">{error}</Banner>}
            {result?.message && <Banner tone={result.ok ? "success" : "warning"}>{result.message}</Banner>}
            <Banner tone="info">
              <p>Automations run on their own every 5 minutes. Turn them on here; edit the text, timing and discount codes in the dashboard.</p>
            </Banner>
          </BlockStack>
        </Layout.Section>

        {data && (
          <Layout.Section>
            <Card>
              <InlineGrid columns={{ xs: 2, md: 4 }} gap="400">
                <BlockStack gap="100"><Text tone="subdued">Subscribers</Text><Text variant="headingLg">{health.subscribers ?? 0}</Text></BlockStack>
                <BlockStack gap="100"><Text tone="subdued">Open carts (7 days)</Text><Text variant="headingLg">{health.open_carts ?? 0}</Text></BlockStack>
                <BlockStack gap="100"><Text tone="subdued">Product views (7 days)</Text><Text variant="headingLg">{health.product_views_7d ?? 0}</Text></BlockStack>
                <BlockStack gap="100"><Text tone="subdued">Engine</Text><Text variant="headingLg">{health.engine_ok ? "Running" : "Starting"}</Text></BlockStack>
              </InlineGrid>
            </Card>
          </Layout.Section>
        )}

        {data && AUTOMATIONS.map((a) => {
          const cfg = data.automations?.[a.key] || {};
          const s = data.stats?.[a.key] || { sent: 0, clicks: 0 };
          const on = !!cfg.enabled;
          return (
            <Layout.Section key={a.key}>
              <Card>
                <BlockStack gap="300">
                  <InlineStack align="space-between" blockAlign="center" gap="300">
                    <BlockStack gap="100">
                      <InlineStack gap="200" blockAlign="center">
                        <Text variant="headingMd" as="h3">{a.name}</Text>
                        {statusBadge(cfg)}
                      </InlineStack>
                      <Text tone="subdued">{a.desc}</Text>
                    </BlockStack>
                    <InlineStack gap="200">
                      <Button onClick={openDashboard}>Edit</Button>
                      <Button
                        variant={on ? "secondary" : "primary"}
                        loading={busyKey === a.key}
                        onClick={() => (cfg.needs_review ? openDashboard() : submit({ key: a.key, enabled: String(!on) }, { method: "POST" }))}
                      >
                        {cfg.needs_review ? "Review" : on ? "Turn off" : "Turn on"}
                      </Button>
                    </InlineStack>
                  </InlineStack>
                  <Box>
                    <Text tone="subdued">Last 30 days: <b>{s.sent}</b> sent · <b>{s.clicks}</b> clicks</Text>
                  </Box>
                </BlockStack>
              </Card>
            </Layout.Section>
          );
        })}

        <Layout.Section>
          <Card>
            <BlockStack gap="300">
              <Text variant="headingMd" as="h3">Coming next</Text>
              {COMING_NEXT.map((c) => (
                <InlineStack key={c.name} align="space-between" blockAlign="center">
                  <BlockStack gap="050">
                    <Text fontWeight="semibold">{c.name}</Text>
                    <Text tone="subdued" variant="bodySm">{c.desc}</Text>
                  </BlockStack>
                  <Badge tone="info">Next update</Badge>
                </InlineStack>
              ))}
            </BlockStack>
          </Card>
        </Layout.Section>
      </Layout>
    </Page>
  );
}
