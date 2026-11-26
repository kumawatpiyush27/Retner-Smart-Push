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
  const [res, entRes] = await Promise.all([
    backendFetch(session.shop, "/my-store/segments"),
    backendFetch(session.shop, "/my-store/entitlements"),
  ]);
  const segments = res.ok && res.data.success ? res.data.segments : [];
  // Free plan: counts are visible, the segment cards are blurred until an upgrade (or during the trial).
  const entitlements = entRes.ok && entRes.data.success ? entRes.data.entitlements : null;
  const locked = !!entitlements && entitlements.segments_unlocked === false;
  // One dashboard link per segment: opens the campaign creator with that audience preselected.
  const sendUrls = Object.fromEntries(segments.map((s) => [s.key, dashboardUrl(session.shop, "creator", { segment: s.key })]));
  return json({
    segments,
    sendUrls,
    segmentsUrl: dashboardUrl(session.shop, "segments"),
    locked,
    trial: entitlements?.trial || null,
    error: res.ok && res.data.success ? null : "Could not load segments. Please refresh the page.",
    loadedAt: new Date().toISOString(),
  });
};

function SegmentCard({ segment, total, sendUrl, locked }) {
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
        {locked ? (
          <Button url="/app/plan" variant="secondary">Unlock your plan</Button>
        ) : (
          <Button variant={n ? "primary" : "secondary"} disabled={!n} url={n ? sendUrl : undefined} external>
            Send campaign
          </Button>
        )}
      </BlockStack>
    </Card>
  );
}

export default function SegmentsPage() {
  const { segments, sendUrls, segmentsUrl, error, loadedAt, locked, trial } = useLoaderData();
  // Blurred, non-interactive grid behind the unlock banner.
  const lockStyle = locked ? { filter: "blur(5px)", pointerEvents: "none", userSelect: "none" } : undefined;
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
        {locked && (
          <Layout.Section>
            <Banner tone="warning" title="Unlock your plan to use segments" action={{ content: "Unlock your plan", url: "/app/plan" }}>
              <p>
                Segments are included in the <b>Growth</b> ($30/month) and <b>Unlimited</b> ($50/month) plans{trial?.ends_at ? ` and were part of your free trial until ${new Date(trial.ends_at).toLocaleDateString("en-IN", { day: "numeric", month: "short" })}` : ""}. Your counts keep updating meanwhile; upgrade to send campaigns to a segment.
              </p>
            </Banner>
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
              <div style={lockStyle} aria-hidden={locked || undefined}>
                <InlineGrid columns={{ xs: 1, sm: 2, lg: 3 }} gap="400">
                  {behaviour.map((s) => <SegmentCard key={s.key} segment={s} total={total} sendUrl={sendUrls[s.key]} locked={locked} />)}
                </InlineGrid>
              </div>
            </BlockStack>
          </Layout.Section>
        )}

        {browser.length > 0 && (
          <Layout.Section>
            <BlockStack gap="300">
              <Text variant="headingMd" as="h2">Browser &amp; device</Text>
              <div style={lockStyle} aria-hidden={locked || undefined}>
                <InlineGrid columns={{ xs: 1, sm: 2, lg: 4 }} gap="400">
                  {browser.map((s) => <SegmentCard key={s.key} segment={s} total={total} sendUrl={sendUrls[s.key]} locked={locked} />)}
                </InlineGrid>
              </div>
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
                <List.Item>Segments are included in the Growth and Unlimited plans, and in your free trial. On the Free plan you can still see the counts.</List.Item>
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
