import { json } from "@remix-run/node";
import { useLoaderData, useRevalidator } from "@remix-run/react";
import {
  Page,
  Layout,
  Card,
  Text,
  BlockStack,
  InlineStack,
  InlineGrid,
  Box,
  Button,
  Banner,
  ProgressBar,
  List,
} from "@shopify/polaris";
import { authenticate } from "../shopify.server";
import { backendFetch, dashboardUrl } from "../backend.server";

const BROWSER_SEGMENTS = new Set(["chrome", "safari", "firefox", "edge"]);

function num(n) {
  return Number(n || 0).toLocaleString("en-IN");
}

export const loader = async ({ request }) => {
  const { session } = await authenticate.admin(request);
  const res = await backendFetch(session.shop, "/segments");
  const segments = res.ok && res.data.success ? res.data.segments : [];
  // One dashboard link per segment: opens the campaign creator with that audience preselected.
  const sendUrls = Object.fromEntries(segments.map((s) => [s.key, dashboardUrl(session.shop, "creator", { segment: s.key })]));
  return json({
    segments,
    sendUrls,
    segmentsUrl: dashboardUrl(session.shop, "segments"),
    error: res.ok && res.data.success ? null : res.status === 404 ? "This store is not connected to Retner yet. Connect it in the Retner dashboard first." : "Could not load segments. Please refresh the page.",
    loadedAt: new Date().toISOString(),
  });
};

function SegmentCard({ segment, total, sendUrl }) {
  const n = Number(segment.count) || 0;
  const pct = total ? Math.round((n / total) * 100) : 0;
  return (
    <Card>
      <BlockStack gap="300">
        <BlockStack gap="100">
          <Text variant="headingMd" as="h3">{segment.name}</Text>
          {segment.desc ? <Text tone="subdued" variant="bodySm">{segment.desc}</Text> : null}
        </BlockStack>
        <InlineStack gap="200" blockAlign="baseline">
          <Text variant="headingXl" as="p" tone={n ? undefined : "subdued"}>{num(n)}</Text>
          <Text tone="subdued" variant="bodySm">{segment.key === "all" ? "subscribers" : `${pct}% of all`}</Text>
        </InlineStack>
        <ProgressBar progress={Math.min(100, pct)} size="small" tone="primary" />
        <Button variant={n ? "primary" : "secondary"} disabled={!n} url={n ? sendUrl : undefined} external>
          Send campaign
        </Button>
      </BlockStack>
    </Card>
  );
}

export default function SegmentsPage() {
  const { segments, sendUrls, segmentsUrl, error, loadedAt } = useLoaderData();
  const revalidator = useRevalidator();
  const byKey = Object.fromEntries(segments.map((s) => [s.key, s]));
  const total = Number(byKey.all?.count) || 0;
  const count = (k) => Number(byKey[k]?.count) || 0;
  const behaviour = segments.filter((s) => !BROWSER_SEGMENTS.has(s.key));
  const browser = segments.filter((s) => BROWSER_SEGMENTS.has(s.key));

  return (
    <Page
      title="Segments"
      subtitle="Ready-made audiences, counted live from your subscribers."
      backAction={{ content: "Dashboard", url: "/app" }}
      primaryAction={{ content: "Open in dashboard", onAction: () => window.open(segmentsUrl, "_blank") }}
      secondaryActions={[{ content: "Refresh counts", onAction: () => revalidator.revalidate(), loading: revalidator.state === "loading" }]}
    >
      <Layout>
        {error && (
          <Layout.Section>
            <Banner tone="critical">{error}</Banner>
          </Layout.Section>
        )}

        {segments.length > 0 && (
          <Layout.Section>
            <Card>
              <BlockStack gap="300">
                <InlineGrid columns={{ xs: 2, md: 4 }} gap="400">
                  <BlockStack gap="100"><Text tone="subdued">Reachable subscribers</Text><Text variant="headingLg">{num(total)}</Text></BlockStack>
                  <BlockStack gap="100"><Text tone="subdued">Active this week</Text><Text variant="headingLg">{num(count("active_7d"))}</Text></BlockStack>
                  <BlockStack gap="100"><Text tone="subdued">Added to cart (30 days)</Text><Text variant="headingLg">{num(count("cart_30d"))}</Text></BlockStack>
                  <BlockStack gap="100"><Text tone="subdued">Inactive 30+ days</Text><Text variant="headingLg">{num(count("inactive_30d"))}</Text></BlockStack>
                </InlineGrid>
                <Text tone="subdued" variant="bodySm">
                  Only subscribers whose notifications are still on are counted. Updated {new Date(loadedAt).toLocaleTimeString("en-IN", { hour: "numeric", minute: "2-digit" })}.
                </Text>
              </BlockStack>
            </Card>
          </Layout.Section>
        )}

        {behaviour.length > 0 && (
          <Layout.Section>
            <BlockStack gap="300">
              <Text variant="headingMd" as="h2">Behaviour</Text>
              <InlineGrid columns={{ xs: 1, sm: 2, lg: 3 }} gap="400">
                {behaviour.map((s) => <SegmentCard key={s.key} segment={s} total={total} sendUrl={sendUrls[s.key]} />)}
              </InlineGrid>
            </BlockStack>
          </Layout.Section>
        )}

        {browser.length > 0 && (
          <Layout.Section>
            <BlockStack gap="300">
              <Text variant="headingMd" as="h2">Browser &amp; device</Text>
              <InlineGrid columns={{ xs: 1, sm: 2, lg: 4 }} gap="400">
                {browser.map((s) => <SegmentCard key={s.key} segment={s} total={total} sendUrl={sendUrls[s.key]} />)}
              </InlineGrid>
            </BlockStack>
          </Layout.Section>
        )}

        <Layout.Section>
          <Card>
            <BlockStack gap="300">
              <Text variant="headingMd" as="h3">How segments work</Text>
              <List>
                <List.Item>Nothing to set up: segments are recalculated from live data every time you open this page or the campaign creator.</List.Item>
                <List.Item>A subscriber can be in several segments at once; the same person is never sent one campaign twice.</List.Item>
                <List.Item>"Added to cart" and "Bought recently" need Retner running on your storefront (turned on in the theme editor).</List.Item>
              </List>
              <Box>
                <Button onClick={() => window.open(segmentsUrl, "_blank")}>Open segments in the dashboard</Button>
              </Box>
            </BlockStack>
          </Card>
        </Layout.Section>
      </Layout>
    </Page>
  );
}
