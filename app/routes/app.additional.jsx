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
  List,
} from "@shopify/polaris";
import { authenticate } from "../shopify.server";
import { backendFetch, dashboardUrl } from "../backend.server";
import { ALL_SCOPES, disableOrderDetection, markOrderDetectionPending, syncOrderDetection } from "../order-detection.server";
import { storefrontStatus, themeEditorUrl } from "../storefront-status.server";
import { prismaDb } from "../tracking.server";
import prisma from "../db.server";

const AUTOMATIONS = [
  { key: "welcome", name: "Welcome notification", desc: "Thank new subscribers the moment they subscribe." },
  { key: "abandoned_cart", name: "Abandoned cart recovery", desc: "Up to 3 reminders with the product photo and a one-tap link that rebuilds the cart." },
  { key: "browse_abandonment", name: "Browse abandonment", desc: "Remind subscribers about a product they viewed but did not add to the cart." },
  { key: "price_drop", name: "Price drop", desc: "Tell shoppers when a product they viewed gets cheaper." },
  { key: "back_in_stock", name: "Back in stock", desc: "Tell shoppers when a sold-out product they viewed is available again." },
  { key: "order_thank_you", name: "Order thank-you", desc: "Thank buyers after checkout. Needs instant order detection.", needsOrders: true },
  { key: "winback", name: "Win-back", desc: "Bring back subscribers who have not visited for a while." },
];

function money(value, currency) {
  try {
    return new Intl.NumberFormat("en-IN", { style: "currency", currency: currency || "INR", maximumFractionDigits: 0 }).format(Number(value) || 0);
  } catch {
    return String(Math.round(Number(value) || 0));
  }
}

export const loader = async ({ request }) => {
  const { admin, session, scopes } = await authenticate.admin(request);
  const storeId = session.shop.split(".")[0];
  const [res, orderDetection] = await Promise.all([
    backendFetch(session.shop, "/my-store/automations"),
    syncOrderDetection({ admin, scopes, storeId }).catch(() => ({ granted: false, active: false })),
  ]);
  const data = res.ok && res.data.success ? res.data : null;
  return json({
    data,
    error: res.ok ? null : "Could not load automations. Please refresh.",
    editUrl: dashboardUrl(session.shop, "automations"),
    orderDetection,
    storefront: await storefrontStatus(storeId, data?.health, { db: prismaDb(prisma) }),
    themeUrl: themeEditorUrl(session.shop),
  });
};

export const action = async ({ request }) => {
  const { admin, session, scopes } = await authenticate.admin(request);
  const storeId = session.shop.split(".")[0];
  const form = await request.formData();

  if (form.get("intent") === "enable_order_detection") {
    await markOrderDetectionPending(storeId);
    // Sends the merchant to Shopify's permission screen if not granted yet.
    await scopes.request(ALL_SCOPES);
    const status = await syncOrderDetection({ admin, scopes, storeId, enable: true });
    return json(status.active
      ? { ok: true, message: "Instant order detection is on. Cart reminders now stop as soon as someone places an order." }
      : { ok: false, message: `Could not turn on order detection${status.error ? ` (${status.error})` : ""}. Please try again.` });
  }

  if (form.get("intent") === "disable_order_detection") {
    const r = await disableOrderDetection({ admin, storeId });
    return json(r.ok
      ? { ok: true, message: "Instant order detection is off. You can turn it on again any time (no new permission needed)." }
      : { ok: false, message: `Could not turn off order detection (${r.error}). Please try again.` });
  }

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
  const { data, error, editUrl, orderDetection, storefront, themeUrl } = useLoaderData();
  const result = useActionData();
  const submit = useSubmit();
  const navigation = useNavigation();
  const submitting = navigation.state === "submitting" ? navigation.formData : null;
  const busyKey = submitting?.get("key");
  const enablingOrders = submitting?.get("intent") === "enable_order_detection";
  const disablingOrders = submitting?.get("intent") === "disable_order_detection";

  const openDashboard = () => window.open(editUrl, "_blank");
  const health = data?.health || {};
  const currency = data?.currency || "INR";
  const totalRevenue = Object.values(data?.stats || {}).reduce((sum, s) => sum + (Number(s?.revenue) || 0), 0);

  return (
    <Page title="Automations" backAction={{ content: "Dashboard", url: "/app" }}
      primaryAction={{ content: "Edit in dashboard", onAction: openDashboard }}>
      <Layout>
        <Layout.Section>
          <BlockStack gap="300">
            {error && <Banner tone="critical">{error}</Banner>}
            {storefront?.known && !storefront.live && (
              <Banner tone="critical" title="Retner is not running on your store"
                action={{ content: "Turn on in theme editor", onAction: () => window.open(themeUrl, "_blank") }}>
                <p>Automations need Retner on your storefront to see carts and visits. In the theme editor, switch on <b>Push Notification Popup</b> under App embeds, then click Save.</p>
              </Banner>
            )}
            {result?.message && <Banner tone={result.ok ? "success" : "warning"}>{result.message}</Banner>}
            <Banner tone="info">
              <p>Automations run on their own every 5 minutes. Turn them on here; edit the text, timing and discount codes in the dashboard.</p>
            </Banner>
          </BlockStack>
        </Layout.Section>

        <Layout.Section>
          <Card>
            <BlockStack gap="300">
              <InlineStack align="space-between" blockAlign="center" gap="300">
                <BlockStack gap="100">
                  <InlineStack gap="200" blockAlign="center">
                    <Text variant="headingMd" as="h3">Instant order detection</Text>
                    {orderDetection?.active ? <Badge tone="success">On</Badge> : <Badge tone="attention">Off</Badge>}
                  </InlineStack>
                  <Text tone="subdued">
                    Adds Retner's checkout pixel so we know the moment a subscriber places an order.
                  </Text>
                  {orderDetection?.active && !orderDetection?.orders?.active && (
                    <Text tone="critical">
                      {orderDetection?.orders?.needsApproval
                        ? orderDetection.orders.error
                        : orderDetection?.orders?.granted
                        ? `Order updates could not be set up${orderDetection.orders.error ? ` (${orderDetection.orders.error})` : ""}. Reload this page to try again.`
                        : "One more permission is needed: allow order access so buyers stop getting reminders and checkouts link to shoppers."}
                    </Text>
                  )}
                </BlockStack>
                {orderDetection?.active && !orderDetection?.orders?.active ? (
                  <Button variant="primary" loading={enablingOrders}
                    onClick={() => submit({ intent: "enable_order_detection" }, { method: "POST" })}>
                    Allow order access
                  </Button>
                ) : orderDetection?.active ? (
                  <Button tone="critical" loading={disablingOrders}
                    onClick={() => submit({ intent: "disable_order_detection" }, { method: "POST" })}>
                    Turn off
                  </Button>
                ) : (
                  <Button variant="primary" loading={enablingOrders}
                    onClick={() => submit({ intent: "enable_order_detection" }, { method: "POST" })}>
                    Turn on
                  </Button>
                )}
              </InlineStack>
              <List>
                <List.Item>Cart reminders stop immediately after a purchase, so buyers are never reminded about items they already bought.</List.Item>
                <List.Item>Enables the order thank-you notification and shows the revenue your notifications brought back.</List.Item>
                <List.Item>Shopify will ask you to allow "web pixels", "customer events" and "orders". The pixel sends no names, emails or addresses; order access lets Retner see orders and checkouts so it can stop reminders for buyers and link a checkout to the shopper's browsing.</List.Item>
                <List.Item>You can turn it off any time. Orders from GoKwik checkout are still noticed by the storefront script while it is off.</List.Item>
              </List>
            </BlockStack>
          </Card>
        </Layout.Section>

        {data && (
          <Layout.Section>
            <Card>
              <InlineGrid columns={{ xs: 2, md: 4 }} gap="400">
                <BlockStack gap="100"><Text tone="subdued">Subscribers</Text><Text variant="headingLg">{health.subscribers ?? 0}</Text></BlockStack>
                <BlockStack gap="100"><Text tone="subdued">Open carts (7 days)</Text><Text variant="headingLg">{health.open_carts ?? 0}</Text></BlockStack>
                <BlockStack gap="100"><Text tone="subdued">Orders tracked (7 days)</Text><Text variant="headingLg">{health.orders_tracked_7d ?? 0}</Text></BlockStack>
                <BlockStack gap="100"><Text tone="subdued">Revenue recovered (30 days)</Text><Text variant="headingLg">{money(totalRevenue, currency)}</Text></BlockStack>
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
                  {a.needsOrders && on && !orderDetection?.active && (
                    <Banner tone="warning">Turn on instant order detection above, otherwise no thank-you notifications can be sent.</Banner>
                  )}
                  <Box>
                    <Text tone="subdued">
                      Last 30 days: <b>{s.sent}</b> sent · <b>{s.clicks}</b> clicks
                      {s.revenue ? <> · <b>{money(s.revenue, currency)}</b> from {s.orders} order(s)</> : null}
                    </Text>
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
              <InlineStack align="space-between" blockAlign="center">
                <BlockStack gap="050">
                  <Text fontWeight="semibold">Shipping updates</Text>
                  <Text tone="subdued" variant="bodySm">Shipped, out for delivery and delivered notifications.</Text>
                </BlockStack>
                <Badge tone="info">Needs Shopify approval</Badge>
              </InlineStack>
            </BlockStack>
          </Card>
        </Layout.Section>
      </Layout>
    </Page>
  );
}
