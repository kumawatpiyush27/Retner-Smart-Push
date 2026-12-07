// Settings → Hydrogen / headless: storefront keys for stores that do not use an
// Online Store theme (Hydrogen, Next.js, any custom site). The key lets the
// store's own website load the Retner popup from our domain; see
// app/headless.server.js and public/retner-embed.js.
import { useEffect, useState } from "react";
import { json } from "@remix-run/node";
import { useActionData, useLoaderData, useNavigation, useSubmit } from "@remix-run/react";
import {
  Page, Layout, Card, Text, BlockStack, InlineStack, Box, Badge, Button, Banner, TextField, Divider, List, Link,
} from "@shopify/polaris";
import { authenticate } from "../shopify.server";
import { listKeys, createKey, updateOrigins, revokeKey, parseOrigins } from "../headless.server";

function appUrl(request) {
  const env = (process.env.SHOPIFY_APP_URL || "").replace(/\/$/, "");
  return /^https:\/\//.test(env) ? env : new URL(request.url).origin;
}

export const loader = async ({ request }) => {
  const { session } = await authenticate.admin(request);
  const storeId = session.shop.split(".")[0];
  let keys = [];
  let error = null;
  try {
    keys = await listKeys(storeId);
  } catch (e) {
    console.error("Headless keys error:", e.message);
    error = "Could not load your storefront keys. Please refresh the page.";
  }
  return json({ keys, storeId, shop: session.shop, base: appUrl(request), error });
};

export const action = async ({ request }) => {
  const { session } = await authenticate.admin(request);
  const storeId = session.shop.split(".")[0];
  const form = await request.formData();
  const intent = String(form.get("intent") || "");
  try {
    if (intent === "create") {
      const origins = parseOrigins(form.get("origins"));
      if (!origins.length) return json({ ok: false, message: "Enter your website address, for example https://www.yourbrand.com" });
      const key = await createKey(session.shop, { origins, label: String(form.get("label") || "") });
      return json({ ok: true, message: "Key created. Copy it into the snippet below.", created: key });
    }
    if (intent === "update") {
      const origins = parseOrigins(form.get("origins"));
      if (!origins.length) return json({ ok: false, message: "A key needs at least one website address." });
      await updateOrigins(storeId, String(form.get("key") || ""), origins);
      return json({ ok: true, message: "Allowed websites updated." });
    }
    if (intent === "revoke") {
      await revokeKey(storeId, String(form.get("key") || ""));
      return json({ ok: true, message: "Key revoked. The popup stops on that website within a minute." });
    }
  } catch (e) {
    console.error("Headless action error:", e.message);
    return json({ ok: false, message: "Something went wrong. Please try again." });
  }
  return json({ ok: false, message: "Unknown action." });
};

function Code({ children }) {
  return (
    <Box background="bg-surface-secondary" padding="300" borderRadius="200" overflowX="scroll">
      <pre style={{ margin: 0, fontSize: 12, lineHeight: 1.5, whiteSpace: "pre", fontFamily: "ui-monospace, SFMono-Regular, Menlo, monospace" }}>{children}</pre>
    </Box>
  );
}

function KeyRow({ k, onRevoke, onUpdate, busy }) {
  const [origins, setOrigins] = useState(k.origins.join("\n"));
  const [editing, setEditing] = useState(false);
  const copy = () => { try { navigator.clipboard.writeText(k.key); } catch { /* ignore */ } };
  return (
    <Box paddingBlock="300">
      <BlockStack gap="200">
        <InlineStack align="space-between" blockAlign="center" wrap={false}>
          <InlineStack gap="200" blockAlign="center">
            <Text fontWeight="semibold">{k.label || "Storefront key"}</Text>
            {k.revokedAt ? <Badge tone="critical">Revoked</Badge> : k.lastUsedAt ? <Badge tone="success">Live</Badge> : <Badge>Not used yet</Badge>}
          </InlineStack>
          {!k.revokedAt && (
            <InlineStack gap="200">
              <Button size="slim" onClick={() => setEditing((v) => !v)}>{editing ? "Cancel" : "Edit websites"}</Button>
              <Button size="slim" tone="critical" onClick={() => { if (window.confirm("Revoke this key? The popup stops working on its websites.")) onRevoke(k.key); }} loading={busy}>Revoke</Button>
            </InlineStack>
          )}
        </InlineStack>
        <InlineStack gap="200" blockAlign="center">
          <code style={{ fontSize: 12, background: "#f1f1f1", padding: "2px 6px", borderRadius: 4 }}>{k.key}</code>
          {!k.revokedAt && <Button size="micro" onClick={copy}>Copy</Button>}
        </InlineStack>
        <Text tone="subdued" variant="bodySm">
          Websites: {k.origins.join(", ") || "none"} · created {k.createdAt ? new Date(k.createdAt).toLocaleDateString() : ""}
          {k.lastUsedAt ? ` · last used ${new Date(k.lastUsedAt).toLocaleString()}` : ""}
        </Text>
        {editing && (
          <BlockStack gap="200">
            <TextField label="Allowed websites (one per line)" value={origins} onChange={setOrigins} multiline={3} autoComplete="off"
              helpText="Full address with https://. Add http://localhost:3000 while the developer tests locally." />
            <InlineStack><Button variant="primary" size="slim" loading={busy} onClick={() => { onUpdate(k.key, origins); setEditing(false); }}>Save websites</Button></InlineStack>
          </BlockStack>
        )}
      </BlockStack>
    </Box>
  );
}

export default function HeadlessPage() {
  const { keys, storeId, base, error } = useLoaderData();
  const result = useActionData();
  const submit = useSubmit();
  const navigation = useNavigation();
  const busy = navigation.state === "submitting";
  const [label, setLabel] = useState("");
  const [origins, setOrigins] = useState("");
  useEffect(() => { if (result?.created) { setLabel(""); setOrigins(""); } }, [result]);

  const active = keys.filter((k) => !k.revokedAt);
  const sampleKey = result?.created || (active[0] && active[0].key) || "rsk_YOUR_KEY_HERE";
  const guideUrl = `${base}/docs/retner-hydrogen-guide.pdf`;
  const filesUrl = `${base}/docs/hydrogen/`;

  const snippet = `<script src="${base}/retner-embed.js" data-key="${sampleKey}" defer></script>`;
  const hydrogenRoot = `// app/root.jsx  (Hydrogen)
import {RetnerSmartPush} from '~/components/RetnerSmartPush';
// inside the <body> of your Layout / App component:
<RetnerSmartPush storeKey="${sampleKey}" cart={cart} customer={customer} product={product} />`;

  return (
    <Page title="Hydrogen / headless storefront" backAction={{ content: "Settings", url: "/app/settings" }}
      subtitle="For stores built with Hydrogen or another custom (headless) front end. Online Store themes do not need this.">
      <Layout>
        <Layout.Section>
          <BlockStack gap="300">
            {error && <Banner tone="critical">{error}</Banner>}
            {result?.message && <Banner tone={result.ok ? "success" : "warning"}>{result.message}</Banner>}
            <Banner title="How it works">
              <p>
                On an Online Store theme Shopify loads the Retner popup for you. A headless site has no theme, so your developer adds one small
                snippet once. Everything else (popup design, lead form, campaigns, automations, coupons, billing) keeps working from this app exactly
                as before, and design changes go live without another deploy.
              </p>
            </Banner>
          </BlockStack>
        </Layout.Section>

        <Layout.Section>
          <Card>
            <BlockStack gap="400">
              <Text variant="headingMd" as="h2">1. Create a storefront key</Text>
              <Text tone="subdued">One key per website. The key is public (it ships in your site's JavaScript); only the websites you list here can use it.</Text>
              <TextField label="Label (optional)" value={label} onChange={setLabel} autoComplete="off" placeholder="Production site" maxLength={80} />
              <TextField label="Website address(es), one per line" value={origins} onChange={setOrigins} multiline={2} autoComplete="off"
                placeholder={"https://www.yourbrand.com\nhttps://yourbrand.com"} helpText="Exactly as visitors see it in the address bar, with https://. www and non-www are different." />
              <InlineStack>
                <Button variant="primary" loading={busy && navigation.formData?.get("intent") === "create"}
                  onClick={() => submit({ intent: "create", label, origins }, { method: "POST" })}>Create key</Button>
              </InlineStack>
              {keys.length > 0 && (
                <>
                  <Divider />
                  <Text variant="headingSm" as="h3">Your keys</Text>
                  {keys.map((k) => (
                    <KeyRow key={k.key} k={k} busy={busy}
                      onRevoke={(key) => submit({ intent: "revoke", key }, { method: "POST" })}
                      onUpdate={(key, o) => submit({ intent: "update", key, origins: o }, { method: "POST" })} />
                  ))}
                </>
              )}
            </BlockStack>
          </Card>
        </Layout.Section>

        <Layout.Section>
          <Card>
            <BlockStack gap="400">
              <Text variant="headingMd" as="h2">2. Send this to your developer</Text>
              <Text>
                The step-by-step guide covers Hydrogen in about 30 minutes: <Link url={guideUrl} target="_blank">Download the Hydrogen guide (PDF)</Link>.
                The two ready-made files it refers to are at <Link url={filesUrl} target="_blank">{filesUrl}</Link>.
              </Text>
              <Text variant="headingSm" as="h3">Any website (plain HTML, Next.js, Hydrogen)</Text>
              <Code>{snippet}</Code>
              <Text tone="subdued" variant="bodySm">Plus a service worker file served from your own domain at /retner-sw.js (the guide explains it). That is all a plain site needs.</Text>
              <Text variant="headingSm" as="h3">Hydrogen (recommended)</Text>
              <Code>{hydrogenRoot}</Code>
              <List type="number">
                <List.Item>Copy <code>RetnerSmartPush.jsx</code> into <code>app/components/</code> and add it to <code>app/root.jsx</code> as above.</List.Item>
                <List.Item>Copy <code>retner-sw[.]js.jsx</code> into <code>app/routes/</code> (serves the service worker from your domain).</List.Item>
                <List.Item>Optional: copy <code>apps.push.withdraw.jsx</code> into <code>app/routes/</code> so the "stop messages" link in your privacy text works.</List.Item>
                <List.Item>Deploy to Oxygen. Open the site, wait for the popup, click Allow. The subscriber shows up in Contacts within a minute.</List.Item>
              </List>
            </BlockStack>
          </Card>
        </Layout.Section>

        <Layout.Section>
          <Card>
            <BlockStack gap="300">
              <Text variant="headingMd" as="h2">What keeps working</Text>
              <List>
                <List.Item>Popup design, timing, lead form, games and coupons from Popups. Changes are live within 5 minutes, no redeploy.</List.Item>
                <List.Item>Campaigns, automations (welcome, abandoned cart, browse abandonment, back in stock), segments and contacts.</List.Item>
                <List.Item>Orders and abandoned checkouts: Shopify still runs checkout, so the order webhooks and the checkout pixel work unchanged.</List.Item>
                <List.Item>Billing and plans through Shopify, because the app stays installed on your store.</List.Item>
              </List>
              <Text tone="subdued" variant="bodySm">Store ID: {storeId}. Need help? Reply to any Retner email and we will set it up with your developer.</Text>
            </BlockStack>
          </Card>
        </Layout.Section>
      </Layout>
    </Page>
  );
}
