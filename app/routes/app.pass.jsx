// Shopper login (Retner Pass) inside Shopify admin: status, the on/off switch
// and the one thing only this app can do: ask the merchant for access to
// customers and orders, which the shopper's account page needs. Texts, colours
// and the rest are edited in the dashboard.
import { json } from "@remix-run/node";
import { useActionData, useLoaderData, useNavigation, useSubmit } from "@remix-run/react";
import { Page, Layout, Card, Text, BlockStack, InlineStack, Badge, Button, Banner, List, InlineGrid, Box } from "@shopify/polaris";
import { authenticate } from "../shopify.server";
import { backendFetch, dashboardUrl } from "../backend.server";
import { ALL_ORDERS_SCOPE, ORDER_SCOPES, PASS_SCOPES, checkAccess } from "../pass-shopify.server";
import { themeEditorUrl } from "../storefront-status.server";

async function grantedScopes(scopes) {
  try {
    const s = await scopes.query();
    const has = (x) => s.granted.includes(x) || (x.startsWith("read_") && s.granted.includes("write_" + x.slice(5)));
    // allOrdersOffered: the released app version declares the scope (Shopify has approved it for the app),
    // so the merchant can be asked. Until then there is nothing to ask for.
    const offered = [...(s.optional || []), ...(s.required || [])].includes(ALL_ORDERS_SCOPE);
    return {
      all: PASS_SCOPES.every(has), customers: has("read_customers") && has("write_customers"), orders: has("read_orders"),
      allOrders: s.granted.includes(ALL_ORDERS_SCOPE), allOrdersOffered: offered,
    };
  } catch (e) {
    console.error("Pass scope query failed:", e.message);
    return { all: false, customers: false, orders: false, allOrders: false, allOrdersOffered: false };
  }
}

export const loader = async ({ request }) => {
  const { admin, session, scopes } = await authenticate.admin(request);
  const granted = await grantedScopes(scopes);
  // Ask Shopify for real: a granted scope still fails until Shopify approves customer data for the app.
  const access = granted.customers || granted.orders
    ? await checkAccess(session.shop, admin).catch((e) => ({ customers: false, orders: false, error: e.message }))
    : { customers: false, orders: false, error: null };
  if (!granted.customers && !granted.orders) {
    await backendFetch(session.shop, "/my-store/pass/shopify-state", { method: "POST", body: { customers: false, orders: false, error: null } }).catch(() => null);
  }
  const res = await backendFetch(session.shop, "/my-store/pass/settings");
  return json({
    data: res.ok && res.data.success ? res.data : null,
    granted, access,
    editUrl: dashboardUrl(session.shop, "pass"),
    themeUrl: themeEditorUrl(session.shop),
    accountUrl: `https://${session.shop}/apps/push/account`,
  });
};

export const action = async ({ request }) => {
  const { session, scopes } = await authenticate.admin(request);
  const form = await request.formData();
  const intent = form.get("intent");
  if (intent === "grant") {
    try {
      // Sends the merchant to Shopify's permission screen when something is missing.
      await scopes.request(PASS_SCOPES);
    } catch (e) {
      if (e instanceof Response) throw e;
      console.error("Pass scope request failed:", e.message);
      return json({ ok: false, message: "Shopify could not open the permission screen. Please try again in a minute." });
    }
    return json({ ok: true, message: "Access is already allowed." });
  }
  if (intent === "grant_all_orders") {
    const now = await grantedScopes(scopes);
    if (!now.allOrdersOffered) return json({ ok: false, message: "Shopify has not opened older orders for this app yet." });
    try {
      // read_all_orders only widens read_orders, so both are asked for together.
      await scopes.request([...ORDER_SCOPES, ALL_ORDERS_SCOPE]);
    } catch (e) {
      if (e instanceof Response) throw e;
      console.error("Pass all-orders scope request failed:", e.message);
      return json({ ok: false, message: "Shopify could not open the permission screen. Please try again in a minute." });
    }
    return json({ ok: true, message: "Older orders are already allowed." });
  }
  if (intent === "toggle") {
    const enabled = form.get("enabled") === "true";
    const r = await backendFetch(session.shop, "/my-store/pass/settings", { method: "PUT", body: { enabled } });
    if (!r.ok || !r.data.success) return json({ ok: false, message: r.data.error || "Could not save. Please try again." });
    return json({ ok: true, message: enabled ? "Shopper login is on." : "Shopper login is off." });
  }
  if (intent === "icon") {
    const replace_icon = form.get("on") === "true";
    const r = await backendFetch(session.shop, "/my-store/pass/settings", { method: "PUT", body: { replace_icon } });
    if (!r.ok || !r.data.success) return json({ ok: false, message: r.data.error || "Could not save. Please try again." });
    return json({ ok: true, message: replace_icon ? "The account icon now opens the login popup." : "Your theme's own account icon is back." });
  }
  return json({ ok: false, message: "Unknown action." });
};

export default function PassPage() {
  const { data, granted, access, editUrl, themeUrl, accountUrl } = useLoaderData();
  const result = useActionData();
  const submit = useSubmit();
  const navigation = useNavigation();
  const busy = navigation.state === "submitting" ? navigation.formData?.get("intent") : null;
  const settings = data?.settings || {};
  const live = data?.channels_live || {};
  const stats = data?.stats || {};
  const canSend = !!(live.whatsapp || live.sms);
  const openDashboard = () => window.open(editUrl, "_blank");
  const send = (fields) => submit(fields, { method: "post" });

  const status = !data ? <Badge>Unknown</Badge>
    : !data.unlocked ? <Badge tone="attention">Needs the Growth plan</Badge>
    : !settings.enabled ? <Badge>Off</Badge>
    : data.running ? (data.no_code ? <Badge tone="attention">Live · no code needed</Badge> : data.test_only ? <Badge tone="attention">Live · test number only</Badge> : <Badge tone="success">Live</Badge>) : <Badge tone="attention">On · waiting for a code channel</Badge>;
  const fullAccess = access.customers && access.orders;

  return (
    <Page title="Shopper login" subtitle="Shoppers log in with a one-time code on their phone. No passwords." backAction={{ content: "Dashboard", url: "/app" }}
      primaryAction={{ content: "Edit in dashboard", onAction: openDashboard }}>
      <Layout>
        <Layout.Section>
          <BlockStack gap="300">
            {!data && <Banner tone="critical">Could not load the login settings. Please refresh.</Banner>}
            {result?.message && <Banner tone={result.ok ? "success" : "warning"}>{result.message}</Banner>}
            {data && !data.unlocked && (
              <Banner tone="warning" title="Shopper login is part of the Growth plan" action={{ content: "See plans", url: "/app/plan" }}>
                <p>It collects verified phone numbers, like the lead popup. Your settings are kept and go live when you upgrade.</p>
              </Banner>
            )}
            {data && data.no_code && (
              <Banner tone="info" title="Shoppers log in with just their number for now">
                <p>Login codes (OTP) are switched off by the Retner team, so the popup shows no code page and no code is sent. Each number is saved in your contacts, but it is not checked, so the account page shows no orders or addresses. Once codes are switched on, the popup asks for the code by itself.</p>
              </Banner>
            )}
            {data && !canSend && !data.test_only && !data.no_code && (
              <Banner tone="info" title="Codes cannot be sent yet">
                <p>The Retner team is still connecting WhatsApp and SMS for login codes. Until then the login stays hidden on your store.</p>
              </Banner>
            )}
            {data && !canSend && data.test_only && !data.no_code && (
              <Banner tone="info" title="Test mode: only the Retner test number can log in">
                <p>WhatsApp and SMS are not connected for login codes yet, so other shoppers see “Login codes cannot be sent right now”. It works for everyone once a code channel is connected.</p>
              </Banner>
            )}
          </BlockStack>
        </Layout.Section>

        <Layout.Section>
          <Card>
            <BlockStack gap="300">
              <InlineStack align="space-between" blockAlign="center" gap="300">
                <BlockStack gap="100">
                  <InlineStack gap="200" blockAlign="center"><Text variant="headingMd" as="h3">Login with a one-time code</Text>{status}</InlineStack>
                  <Text as="p" tone="subdued">A small popup: mobile number, then a 6-digit code on WhatsApp or SMS. After that the shopper sees their account page. Off until you turn it on.</Text>
                </BlockStack>
                {data && data.unlocked && (
                  <Button variant={settings.enabled ? "secondary" : "primary"} loading={busy === "toggle"} onClick={() => send({ intent: "toggle", enabled: String(!settings.enabled) })}>
                    {settings.enabled ? "Turn off" : "Turn on"}
                  </Button>
                )}
              </InlineStack>
              <InlineStack align="space-between" blockAlign="center" gap="300">
                <BlockStack gap="100">
                  <InlineStack gap="200" blockAlign="center">
                    <Text variant="headingSm" as="h4">Replace the account icon</Text>
                    {settings.replace_icon ? <Badge tone="success">On</Badge> : <Badge>Off</Badge>}
                  </InlineStack>
                  <Text as="p" tone="subdued">On: the account icon in your theme header becomes the Retner icon and opens the login popup. If your header has no account icon, it is added next to the cart. Off: your theme's icon and Shopify's own login stay as they are, and the popup opens only from links to #retner-pass.</Text>
                </BlockStack>
                {data && data.unlocked && (
                  <Button loading={busy === "icon"} onClick={() => send({ intent: "icon", on: String(!settings.replace_icon) })}>
                    {settings.replace_icon ? "Turn off" : "Turn on"}
                  </Button>
                )}
              </InlineStack>
              {settings.enabled && !settings.replace_icon && (
                <Banner tone="info"><p>Login is on, but nothing on your store opens it yet. Turn on the account icon here, or link a menu item or button to #retner-pass.</p></Banner>
              )}
              <List>
                <List.Item>The Retner app embed must be on in your theme. <Button variant="plain" onClick={() => window.open(themeUrl, "_blank")}>Open theme editor</Button></List.Item>
                <List.Item>Popup design, colours, texts, your own HTML and the consent box are in the dashboard under <b>Shopper login</b>.</List.Item>
                <List.Item>Account page: <Button variant="plain" onClick={() => window.open(accountUrl, "_blank")}>{accountUrl.replace("https://", "")}</Button></List.Item>
              </List>
            </BlockStack>
          </Card>
        </Layout.Section>

        <Layout.Section>
          <Card>
            <BlockStack gap="300">
              <InlineStack align="space-between" blockAlign="center" gap="300">
                <BlockStack gap="100">
                  <InlineStack gap="200" blockAlign="center">
                    <Text variant="headingMd" as="h3">Addresses and orders on the account page</Text>
                    {fullAccess ? <Badge tone="success">Allowed</Badge> : access.customers ? <Badge tone="attention">Customers only</Badge> : <Badge tone="attention">Not allowed yet</Badge>}
                  </InlineStack>
                  <Text as="p" tone="subdued">To show a shopper their saved addresses and recent orders, and to create new shoppers as customers in your Shopify admin, the app needs to read and write customers and read orders.</Text>
                </BlockStack>
                {!granted.all && <Button variant="primary" loading={busy === "grant"} onClick={() => send({ intent: "grant" })}>Allow access</Button>}
              </InlineStack>
              {granted.all && !fullAccess && (
                <Banner tone="warning" title="Shopify has not opened customer data for this app yet">
                  <p>You allowed access, but Shopify still has to approve the app for customer names, phone numbers and addresses. Login works meanwhile; addresses and orders appear on their own once Shopify approves.{access.error ? ` (Shopify said: ${access.error})` : ""}</p>
                </Banner>
              )}
              <Text as="p" tone="subdued">Login works without this. Shoppers then see their profile only.</Text>
              <InlineStack align="space-between" blockAlign="center" gap="300">
                <BlockStack gap="100">
                  <InlineStack gap="200" blockAlign="center">
                    <Text variant="headingSm" as="h4">Orders older than 60 days</Text>
                    {granted.allOrders ? <Badge tone="success">Allowed</Badge> : <Badge>Last 60 days only</Badge>}
                  </InlineStack>
                  <Text as="p" tone="subdued">
                    Shopify gives an app only the last 60 days of orders. Allow all orders and each shopper sees their full order history on the account page.
                    {!granted.allOrders && !granted.allOrdersOffered ? " This needs one more approval from Shopify for the Retner app; the button appears here once it is there." : ""}
                  </Text>
                </BlockStack>
                {granted.orders && !granted.allOrders && granted.allOrdersOffered && (
                  <Button loading={busy === "grant_all_orders"} onClick={() => send({ intent: "grant_all_orders" })}>Allow all orders</Button>
                )}
              </InlineStack>
            </BlockStack>
          </Card>
        </Layout.Section>

        <Layout.Section>
          <InlineGrid columns={{ xs: 2, md: 4 }} gap="300">
            {[["Logins", stats.logins], ["Shoppers", stats.shoppers], ["Codes sent", stats.codes_sent], ["Emails verified", stats.emails_verified]].map(([label, value]) => (
              <Card key={label}><BlockStack gap="100"><Text as="p" tone="subdued">{label}</Text><Text variant="headingLg" as="p">{Number(value || 0).toLocaleString("en-IN")}</Text></BlockStack></Card>
            ))}
          </InlineGrid>
          <Box paddingBlockStart="200"><Text as="p" tone="subdued">Last {stats.days || 30} days.</Text></Box>
        </Layout.Section>
      </Layout>
    </Page>
  );
}
