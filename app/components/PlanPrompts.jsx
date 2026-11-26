// Popups driven by /my-store/entitlements (see backend/plans.js):
//  - trial_ended:   "leave a review, get 7 more days" (once per store)
//  - limit_reached: free impressions used up this month → upgrade
// Posts to the current route's action with actionType extend_trial / dismiss_prompt.
import { useEffect, useState } from "react";
import { useFetcher } from "@remix-run/react";
import { Modal, Text, BlockStack, Badge, InlineStack } from "@shopify/polaris";

export const REVIEW_URL_FALLBACK = "https://apps.shopify.com/retner-smartpush-live/reviews";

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

  useEffect(() => {
    if (fetcher.state === "idle" && fetcher.data?.ok && fetcher.data.closes) setOpen(null);
  }, [fetcher.state, fetcher.data]);

  if (!entitlements) return null;
  const busy = fetcher.state !== "idle";
  const dismiss = (key) => {
    setOpen(null);
    fetcher.submit({ actionType: "dismiss_prompt", key }, { method: "POST", action });
  };
  const extend = () => {
    window.open(entitlements.review_url || REVIEW_URL_FALLBACK, "_blank", "noopener");
    fetcher.submit({ actionType: "extend_trial" }, { method: "POST", action });
  };
  const u = entitlements.usage || {};
  const days = entitlements.trial?.extension_days || 7;

  return (
    <>
      <Modal
        open={open === "trial"}
        onClose={() => dismiss("trial_ended")}
        title="Want to extend the trial by 7 more days?"
        primaryAction={{ content: `Leave a review & get ${days} more days`, onAction: extend, loading: busy }}
        secondaryActions={[{ content: "Maybe later", onAction: () => dismiss("trial_ended") }]}
      >
        <Modal.Section>
          <BlockStack gap="300">
            <Text as="p">
              Your 7-day free trial has ended. Leave a review on our app and get <b>{days} more days of free trial</b> (extended version): unlimited impressions and segments, no card needed.
            </Text>
            <InlineStack gap="200"><Badge tone="info">One review = +{days} days</Badge></InlineStack>
            {fetcher.data?.ok === false && <Text tone="critical">{fetcher.data.message}</Text>}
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
              <Badge>Growth · $30 / month</Badge>
              <Badge tone="success">Unlimited · $50 / month</Badge>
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
