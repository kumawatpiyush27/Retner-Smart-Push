// Step-by-step product tour shown on the app home page. Each step links to
// the page it describes (inside the app or in the full dashboard).
import { useState } from "react";
import { Card, BlockStack, InlineStack, Text, Button, Collapsible, Badge, Box, ProgressBar } from "@shopify/polaris";

const STEPS = [
  { title: "Turn Retner on in your theme", body: "Shoppers only see the subscribe prompt once the app embed is on. Open the theme editor, switch on Retner SmartPush under App embeds and save.", link: "theme" },
  { title: "Set your brand", body: "Store name, logo and contact email appear on every notification. Set them once in Settings.", link: "/app/settings" },
  { title: "Send your first campaign", body: "Title, message, link, hero image and up to two buttons. Send a test to your own device first, then send now or schedule.", link: "dashboard:creator" },
  { title: "Switch on automations", body: "Welcome, cart recovery, browse abandonment, win-back, order thank-you, price drop and back in stock send themselves.", link: "/app/additional" },
  { title: "Target with segments", body: "Active this week, added to cart, bought recently, inactive 30+ days, by browser. Included in Growth, Unlimited and your trial.", link: "/app/segments" },
  { title: "Measure results", body: "Delivery, clicks, click rate and attributed revenue per campaign and automation, in the full dashboard's Analytics.", link: "dashboard:analytics" },
  { title: "Know your plan", body: "7-day free trial of Unlimited, then Free (10,000 impressions a month), Growth ($30) or Unlimited ($50). One review extends the trial by 7 days.", link: "/app/plan" },
];

export default function GettingStartedGuide({ themeUrl, dashboardUrls = {} }) {
  const [open, setOpen] = useState(false);
  const [step, setStep] = useState(0);
  const go = (link) => {
    if (link === "theme") return window.open(themeUrl, "_blank");
    if (link.startsWith("dashboard:")) { const u = dashboardUrls[link.split(":")[1]]; if (u) window.open(u, "_blank"); return; }
    window.location.href = link;
  };
  return (
    <Card>
      <BlockStack gap="300">
        <InlineStack align="space-between" blockAlign="center">
          <BlockStack gap="050">
            <Text variant="headingMd" as="h3">Step-by-step guide</Text>
            <Text tone="subdued" variant="bodySm">A quick tour of everything Retner SmartPush does, in the order you use it.</Text>
          </BlockStack>
          <Button onClick={() => setOpen((o) => !o)} disclosure={open ? "up" : "down"}>{open ? "Hide guide" : "Open guide"}</Button>
        </InlineStack>
        <Collapsible open={open} id="guide">
          <BlockStack gap="300">
            <ProgressBar progress={Math.round(((step + 1) / STEPS.length) * 100)} size="small" tone="primary" />
            {STEPS.map((s, i) => (
              <Box key={s.title} background={i === step ? "bg-surface-secondary" : undefined} padding="300" borderRadius="200">
                <BlockStack gap="200">
                  <InlineStack gap="200" blockAlign="center">
                    <Badge tone={i === step ? "info" : i < step ? "success" : undefined}>{`Step ${i + 1}`}</Badge>
                    <Button variant="plain" onClick={() => setStep(i)}><Text fontWeight="semibold" as="span">{s.title}</Text></Button>
                  </InlineStack>
                  {i === step && (
                    <BlockStack gap="200">
                      <Text as="p" tone="subdued">{s.body}</Text>
                      <InlineStack gap="200">
                        <Button size="slim" variant="primary" onClick={() => go(s.link)}>Open this page</Button>
                        {i < STEPS.length - 1 && <Button size="slim" onClick={() => setStep(i + 1)}>Next step</Button>}
                      </InlineStack>
                    </BlockStack>
                  )}
                </BlockStack>
              </Box>
            ))}
          </BlockStack>
        </Collapsible>
      </BlockStack>
    </Card>
  );
}
