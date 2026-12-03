// Popups driven by /my-store/entitlements (see backend/plans.js):
//  - trial_ended:   the 7-day trial is over and no plan was picked yet
//  - limit_reached: free impressions used up this month → upgrade
// Dismissals post to the current route's action (actionType dismiss_prompt).
import { useEffect, useState } from "react";
import { useFetcher } from "@remix-run/react";
import { Modal, Text, BlockStack, Badge, InlineStack } from "@shopify/polaris";

export const REVIEW_URL_FALLBACK = "https://apps.shopify.com/retner-smartpush-live/reviews";
export const LOGO_PLACEHOLDER = "https://push-retner.vercel.app/logo.png";

export function num(n) {
  return Number(n || 0).toLocaleString("en-US");
}

export default function PlanPrompts({ entitlements, action = "/app" }) {
  const fetcher = useFetcher();
  const prompts = entitlements?.prompts || {};
  const [open, setOpen] = useState(null); // "trial" | "limit" | null

  useEffect(() => {
    if (prompts.trial_ended) setOpen("trial");
    else if (prompts.limit_reached) setOpen("limit");
    else setOpen(null);
  }, [prompts.trial_ended, prompts.limit_reached]);

  if (!entitlements) return null;
  const dismiss = (key) => {
    setOpen(null);
    fetcher.submit({ actionType: "dismiss_prompt", key }, { method: "POST", action });
  };
  const review = () => window.open(entitlements.review_url || REVIEW_URL_FALLBACK, "_blank", "noopener");
  const u = entitlements.usage || {};

  return (
    <>
      <Modal
        open={open === "trial"}
        onClose={() => dismiss("trial_ended")}
        title="Your 7-day free trial has ended"
        primaryAction={{ content: "Choose a plan", url: "/app/plan", onAction: () => dismiss("trial_ended") }}
        secondaryActions={[
          { content: "Leave a review", onAction: review },
          { content: "Maybe later", onAction: () => dismiss("trial_ended") },
        ]}
      >
        <Modal.Section>
          <BlockStack gap="300">
            <Text as="p">
              Pick the plan you want to continue with: <b>Free</b> (1,000 impressions a month), <b>Starter</b> ($9), <b>Growth</b> ($29) or <b>Pro</b> ($79). Your subscribers, campaigns and automations are all kept.
            </Text>
            <Text as="p" tone="subdued">Enjoying Retner? A review on the App Store helps us a lot.</Text>
          </BlockStack>
        </Modal.Section>
      </Modal>

      <Modal
        open={open === "limit"}
        onClose={() => dismiss("limit_reached")}
        title="Free impressions used up"
        primaryAction={{ content: "Upgrade now", url: "/app/plan", onAction: () => dismiss("limit_reached") }}
        secondaryActions={[{ content: "Not now", onAction: () => dismiss("limit_reached") }]}
      >
        <Modal.Section>
          <BlockStack gap="300">
            <Text as="p">
              You have used all <b>{num(u.limit)} free impressions</b> for this month
              {u.resets_on ? ` (resets ${new Date(u.resets_on).toLocaleDateString("en-IN", { day: "numeric", month: "short" })})` : ""}. Upgrade to keep your campaigns and automations going.
            </Text>
            <InlineStack gap="200">
              <Badge>Starter · $9 / month</Badge>
              <Badge tone="success">Growth · $29 / month</Badge>
              <Badge>Pro · $79 / month</Badge>
            </InlineStack>
          </BlockStack>
        </Modal.Section>
      </Modal>
    </>
  );
}

// Trial status line for cards and banners.
export function trialText(trial) {
  if (!trial || !trial.ends_at) return null;
  const ends = new Date(trial.ends_at).toLocaleDateString("en-IN", { day: "numeric", month: "short" });
  if (trial.active) return `Free trial: ${trial.days_left} day${trial.days_left === 1 ? "" : "s"} left (ends ${ends}). Unlimited impressions and segments until then.`;
  return `Your free trial ended on ${ends}.`;
}
