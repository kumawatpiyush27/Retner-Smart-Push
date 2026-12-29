// Integrations: outgoing webhooks (lead.captured, consent.changed, cart.abandoned …)
// to the merchant's WhatsApp / SMS / email platform, and the inbound consent
// endpoint that platform calls back for double opt-in and STOP. Backed by
// /my-store/webhooks on the backend (see backend/webhooks.js).
//
// Retner account: the link is started in Retner (Integrations → Retner Push →
// Connect), which opens this page with ?retner_connect=<token>. The merchant
// clicks Allow here and goes back to Retner; nothing is typed or pasted. Backed by
// /my-store/retner on the backend (see backend/retner-link.js).
import { useEffect, useState } from "react";
import { json } from "@remix-run/node";
import { useActionData, useFetcher, useLoaderData, useNavigate, useNavigation, useSubmit } from "@remix-run/react";
import {
  Page, Layout, Card, Text, BlockStack, InlineStack, InlineGrid, Box, Badge, Button, Banner, TextField, Checkbox, Divider, Modal, IndexTable,
} from "@shopify/polaris";
import { authenticate } from "../shopify.server";
import { backendFetch, backendUrl } from "../backend.server";

const BACKEND_URL = backendUrl();

const EVENT_HELP = {
  "lead.captured": "A shopper submitted the lead popup (phone/email, consent, reward).",
  "reward.claimed": "A coupon code was handed out from the popup.",
  "lead.verified": "Your platform confirmed consent (double opt-in).",
  "consent.changed": "Consent withdrawn (STOP, “Nahi”, the withdraw page).",
  "browse.abandoned": "Products viewed, then 30 minutes quiet.",
  "cart.abandoned": "Cart untouched for 30 minutes.",
  "checkout.abandoned": "Checkout untouched for 30 minutes, no order since.",
  "order.placed": "An order came in (Shopify order webhook).",
  "push.subscribed": "A browser subscribed to push notifications.",
  "persona.detected": "A visit ended and we read what held the shopper back (contacts you can message).",
  "push.clicked": "A contact clicked a push from a campaign, an automation or a journey.",
  "visitor.identified": "A visitor gave a phone or email: the page and product they were on, the pages before it, the cart and what their behaviour says.",
  "visit.ended": "A known contact left the store: where they stopped, the likely reason, the pages, the product they cared about most and which message fits.",
  "page.viewed": "Live: any page of the store was opened.",
  "product.viewed": "Live: a product page was opened (product, price).",
  "collection.viewed": "Live: a collection page was opened.",
  "search.performed": "Live: the shopper searched the store (the words they typed).",
  "cart.item_added": "Live: a product went into the cart (product, quantity, cart value).",
  "cart.item_removed": "Live: a product was taken out of the cart.",
  "cart.viewed": "Live: the cart page was opened.",
  "checkout.started": "Live: the shopper reached checkout.",
  "checkout.contact_entered": "Live: phone or email was filled in at checkout.",
  "checkout.address_entered": "Live: the delivery address was filled in.",
  "checkout.payment_selected": "Live: a payment method was picked.",
  "checkout.closed": "Live: the checkout window was closed without an order.",
  "popup.shown": "Live: one of your popups appeared.",
  "popup.closed": "Live: the shopper closed a popup.",
  "popup.submitted": "Live: the shopper filled in a popup.",
  "push.prompted": "Live: the allow-notifications question was shown.",
  "customer.logged_in": "Live: the shopper signed in to their store account.",
  "page.engaged": "Live: time on a page and how far they scrolled, one per page view.",
  "behaviour.detected": "Live: a single moment such as size chart opened, reviews read, delivery checked or exit intent.",
  "custom.event": "Live: an event your theme sends with RetnerEvents.track().",
};

export const loader = async ({ request }) => {
  const { session } = await authenticate.admin(request);
  const url = new URL(request.url);
  const deliveriesFor = url.searchParams.get("deliveries");
  if (deliveriesFor) {
    const r = await backendFetch(session.shop, `/my-store/webhooks/${encodeURIComponent(deliveriesFor)}/deliveries?limit=50`);
    return json({ deliveries: r.ok && r.data.success ? r.data.deliveries : [] });
  }
  // Opened from Retner with a connect token: ask the backend who is asking.
  const token = url.searchParams.get("retner_connect");
  let connect = null;
  if (token) {
    const p = await backendFetch(session.shop, "/my-store/retner/preview", { method: "POST", body: { token } });
    const ok = p.ok && p.data.success;
    connect = { token, ok, accountLabel: ok ? p.data.account_label : null, connected: ok ? !!p.data.connected : false, error: ok ? null : p.data.error || "This connect link could not be read. Start again from Retner → Integrations." };
  }
  const [r, rt] = await Promise.all([backendFetch(session.shop, "/my-store/webhooks"), backendFetch(session.shop, "/my-store/retner")]);
  return json({
    retner: rt.ok && rt.data.success ? rt.data : null,
    connect,
    destinations: r.ok && r.data.success ? r.data.destinations : [],
    events: r.ok && r.data.success ? r.data.events : Object.keys(EVENT_HELP),
    liveEvents: r.ok && r.data.success && Array.isArray(r.data.live_events) ? r.data.live_events : [],
    storeId: session.shop.split(".")[0],
    inboundUrl: `${BACKEND_URL}/webhooks/inbound/consent`,
    error: r.ok && r.data.success ? null : "Could not load integrations. Please refresh.",
  });
};

export const action = async ({ request }) => {
  const { session } = await authenticate.admin(request);
  const form = await request.formData();
  const intent = String(form.get("intent") || "");
  const id = String(form.get("id") || "");
  let r;
  if (intent === "retner_confirm") {
    r = await backendFetch(session.shop, "/my-store/retner/confirm", { method: "POST", body: { token: String(form.get("token") || "") } });
    if (!r.ok || !r.data.success) return json({ ok: false, message: r.data.error || "Could not connect to Retner. Start again from Retner → Integrations." });
    return json({ ok: true, retnerReturnUrl: r.data.return_url });
  }
  if (intent === "retner_disconnect") {
    r = await backendFetch(session.shop, "/my-store/retner", { method: "DELETE" });
    if (!r.ok || !r.data.success) return json({ ok: false, message: r.data.error || "Could not disconnect Retner." });
    return json({ ok: true, message: "Retner disconnected.", refresh: true });
  }
  if (intent === "create") {
    let events = []; try { events = JSON.parse(String(form.get("events") || "[]")); } catch { events = []; }
    r = await backendFetch(session.shop, "/my-store/webhooks", { method: "POST", body: { name: String(form.get("name") || ""), url: String(form.get("url") || ""), events, send_pii: String(form.get("send_pii")) === "1", preset: String(form.get("preset") || "custom") } });
    if (!r.ok || !r.data.success) return json({ ok: false, message: r.data.error || "Could not add the webhook." });
    return json({ ok: true, message: "Webhook added. Copy the signing secret now: it is shown only once.", secret: r.data.destination?.secret, destination: r.data.destination, refresh: true });
  }
  if (intent === "rotate") {
    r = await backendFetch(session.shop, `/my-store/webhooks/${encodeURIComponent(id)}/rotate`, { method: "POST" });
    if (!r.ok || !r.data.success) return json({ ok: false, message: r.data.error || "Could not rotate the secret." });
    return json({ ok: true, message: "New signing secret. Update your platform now: the old one stopped working.", secret: r.data.destination?.secret, destination: r.data.destination, refresh: true });
  }
  if (intent === "test") {
    r = await backendFetch(session.shop, `/my-store/webhooks/${encodeURIComponent(id)}/test`, { method: "POST" });
    if (!r.ok || !r.data.success) return json({ ok: false, message: r.data.error || "Could not send the test." });
    const d = r.data.delivery || {};
    const okSent = Number(d.sent) > 0 && !Number(d.failed) && !Number(d.dead);
    return json({ ok: okSent, message: okSent ? "Test event delivered (2xx from your endpoint)." : "Test event sent; your endpoint did not answer 2xx. Open Deliveries for the status and error.", refresh: true });
  }
  if (intent === "pause" || intent === "resume") {
    r = await backendFetch(session.shop, `/my-store/webhooks/${encodeURIComponent(id)}`, { method: "PATCH", body: { status: intent === "pause" ? "paused" : "active" } });
    if (!r.ok || !r.data.success) return json({ ok: false, message: r.data.error || "Could not update the webhook." });
    return json({ ok: true, message: intent === "pause" ? "Webhook paused." : "Webhook active again.", refresh: true });
  }
  if (intent === "delete") {
    r = await backendFetch(session.shop, `/my-store/webhooks/${encodeURIComponent(id)}`, { method: "DELETE" });
    if (!r.ok || !r.data.success) return json({ ok: false, message: r.data.error || "Could not delete the webhook." });
    return json({ ok: true, message: "Webhook deleted.", refresh: true });
  }
  if (intent === "replay") {
    r = await backendFetch(session.shop, `/my-store/webhooks/deliveries/${encodeURIComponent(id)}/replay`, { method: "POST" });
    return json({ ok: !!(r.ok && r.data.success), message: r.ok && r.data.success ? "Delivery queued again." : r.data.error || "Could not replay." });
  }
  return json({ ok: false, message: "Unknown action." });
};

// What the merchant sees for the linked Retner account: [label, Polaris tone].
function retnerBadge(rt) {
  if (rt.status === "disabled") return ["Stopped after failures", "critical"];
  if (rt.status === "paused") return ["Paused", undefined];
  if (!rt.last_success_at) return ["Waiting for first event", "attention"];
  const failing = rt.last_failure_at && new Date(rt.last_failure_at).getTime() > new Date(rt.last_success_at).getTime();
  return failing ? ["Needs attention", "warning"] : ["Connected", "success"];
}

const ago = (iso) => { if (!iso) return "—"; const m = Math.round((Date.now() - new Date(iso).getTime()) / 60000); if (m < 1) return "just now"; if (m < 60) return `${m} min ago`; const h = Math.round(m / 60); if (h < 48) return `${h} h ago`; return `${Math.round(h / 24)} d ago`; };

export default function IntegrationsPage() {
  const { destinations, events, liveEvents = [], storeId, inboundUrl, error, retner, connect } = useLoaderData();
  const mainEvents = events.filter((ev) => !liveEvents.includes(ev));
  const shownLive = events.filter((ev) => liveEvents.includes(ev));
  const result = useActionData();
  const submit = useSubmit();
  const navigate = useNavigate();
  const navigation = useNavigation();
  // After Allow: remember where to go back to, and drop the used token from the address.
  const [retnerReturnUrl, setRetnerReturnUrl] = useState(null);
  useEffect(() => {
    if (!result?.retnerReturnUrl) return;
    setRetnerReturnUrl(result.retnerReturnUrl);
    navigate("/app/integrations", { replace: true });
  }, [result, navigate]);
  const allowRetner = () => submit({ intent: "retner_confirm", token: connect.token }, { method: "POST" });
  const cancelRetner = () => navigate("/app/integrations", { replace: true });
  // Retner is another site: leave the Shopify admin iframe (as the plan page does for Shopify's approval screen).
  const backToRetner = () => window.open(retnerReturnUrl, "_top");
  const disconnectRetner = () => { if (window.confirm("Disconnect Retner? Its journeys stop getting events from this store.")) submit({ intent: "retner_disconnect" }, { method: "POST" }); };
  const [retnerLabel, retnerTone] = retner?.connected ? retnerBadge(retner) : ["", undefined];
  const busy = navigation.state !== "idle";
  const busyIntent = busy ? navigation.formData?.get("intent") : null;
  const busyId = busy ? String(navigation.formData?.get("id") || "") : "";
  const [adding, setAdding] = useState(destinations.length === 0);
  const [name, setName] = useState("");
  const [url, setUrl] = useState("");
  const [picked, setPicked] = useState(["lead.captured", "reward.claimed", "consent.changed", "lead.verified"]);
  const [pii, setPii] = useState(true);
  const [secretFor, setSecretFor] = useState(null);
  const [open, setOpen] = useState(null);
  const deliveries = useFetcher();
  useEffect(() => { if (result?.secret) setSecretFor({ secret: result.secret, name: result.destination?.name }); }, [result]);
  useEffect(() => { if (result?.refresh && result.ok && result.destination) { setAdding(false); setName(""); setUrl(""); } }, [result]);
  const toggle = (ev) => setPicked((cur) => (cur.includes(ev) ? cur.filter((x) => x !== ev) : [...cur, ev]));
  const create = () => submit({ intent: "create", name, url, events: JSON.stringify(picked), send_pii: pii ? "1" : "0", preset: /retner/i.test(url) ? "retner" : "custom" }, { method: "POST" });
  const act = (intent, id) => submit({ intent, id: String(id) }, { method: "POST" });
  const showDeliveries = (d) => { setOpen(d); deliveries.load(`/app/integrations?deliveries=${d.id}`); };
  const rows = deliveries.data?.deliveries || [];

  return (
    <Page title="Integrations & webhooks" subtitle="Send new leads, consent changes and shopping intent to your WhatsApp, SMS or email platform the moment they happen." backAction={{ content: "Dashboard", url: "/app" }}
      primaryAction={{ content: "Add webhook", onAction: () => setAdding(true), disabled: adding || destinations.length >= 10 }}>
      <Layout>
        <Layout.Section>
          <BlockStack gap="300">
            {error && <Banner tone="critical">{error}</Banner>}
            {result?.message && <Banner tone={result.ok ? "success" : "warning"}>{result.message}</Banner>}
            {retnerReturnUrl && (
              <Banner tone="success" title="This store is connected to Retner">
                <BlockStack gap="200">
                  <p>Go back to Retner to build journeys from this store&apos;s push events.</p>
                  <InlineStack><Button variant="primary" onClick={backToRetner}>Back to Retner</Button></InlineStack>
                </BlockStack>
              </Banner>
            )}
            {connect && !retnerReturnUrl && !connect.ok && <Banner tone="critical" title="Could not open the Retner connect request">{connect.error}</Banner>}
            {connect && !retnerReturnUrl && connect.ok && (
              <Card>
                <BlockStack gap="300">
                  <Text variant="headingMd" as="h2">Connect this store to Retner account {connect.accountLabel}?</Text>
                  <Text as="p">Retner will get this store&apos;s new leads, shopper personas, abandoned carts, viewed products and push clicks (with the phone number or email only where the shopper agreed), and its journeys can send push notifications to your subscribers.</Text>
                  {connect.connected && <Text as="p" tone="subdued">This store is already connected to this account. Allow connects it again.</Text>}
                  <InlineStack gap="200">
                    <Button variant="primary" onClick={allowRetner} loading={busyIntent === "retner_confirm"}>Allow</Button>
                    <Button onClick={cancelRetner} disabled={busyIntent === "retner_confirm"}>Cancel</Button>
                  </InlineStack>
                </BlockStack>
              </Card>
            )}
            {retner && (
              <Card>
                <BlockStack gap="300">
                  <InlineStack align="space-between" blockAlign="center" wrap>
                    <InlineStack gap="200" blockAlign="center">
                      <Text variant="headingMd" as="h2">Retner</Text>
                      {retner.connected && <Badge tone={retnerTone}>{retnerLabel}</Badge>}
                    </InlineStack>
                    {retner.connected
                      ? <Button tone="critical" onClick={disconnectRetner} loading={busyIntent === "retner_disconnect"}>Disconnect</Button>
                      : retner.get_retner_url && <Button onClick={() => window.open(retner.get_retner_url, "_blank")}>Get Retner</Button>}
                  </InlineStack>
                  {retner.connected ? (
                    <BlockStack gap="100">
                      <Text as="p">Connected to Retner account <b>{retner.account_label}</b>. New leads, shopper personas, abandoned carts, viewed products and push clicks start its journeys.</Text>
                      <Text as="p" tone="subdued" variant="bodySm">{retner.last_success_at ? `Last event delivered ${ago(retner.last_success_at)}.` : "No event delivered yet."}{retner.status === "disabled" ? " Retner stopped answering, so events are on hold. Disconnect, then connect again from Retner." : ""}</Text>
                    </BlockStack>
                  ) : (
                    <Text as="p">Start WhatsApp, SMS and email journeys in Retner from what shoppers do on this store. To connect, open <Button variant="plain" onClick={() => window.open(retner.retner_url || "https://app.retner.ai", "_blank")}>Retner → Integrations</Button> and click Connect on Retner Push. There is nothing to copy or paste.</Text>
                  )}
                </BlockStack>
              </Card>
            )}
            {secretFor && (
              <Banner tone="info" title={`Signing secret for ${secretFor.name || "this webhook"}`} onDismiss={() => setSecretFor(null)}>
                <p>Paste it in your platform. It is shown only now; rotate it later if you lose it.</p>
                <Box paddingBlockStart="200"><code style={{ fontSize: 14, padding: "6px 10px", background: "#f6f6f7", borderRadius: 8 }}>{secretFor.secret}</code></Box>
              </Banner>
            )}
          </BlockStack>
        </Layout.Section>

        {adding && (
          <Layout.Section>
            <Card>
              <BlockStack gap="400">
                <Text variant="headingMd" as="h2">New webhook destination</Text>
                <InlineGrid columns={{ xs: 1, md: 2 }} gap="300">
                  <TextField label="Name" value={name} onChange={setName} maxLength={60} autoComplete="off" placeholder="Retner WhatsApp" />
                  <TextField label="Endpoint URL (https)" value={url} onChange={setUrl} autoComplete="off" placeholder="https://your-platform.com/webhooks/retner" />
                </InlineGrid>
                <Text variant="headingSm" as="h3">Events</Text>
                <InlineGrid columns={{ xs: 1, md: 2 }} gap="200">
                  {mainEvents.map((ev) => <Checkbox key={ev} label={<span><b>{ev}</b><br /><span style={{ color: "#6d7175", fontSize: 12 }}>{EVENT_HELP[ev] || ""}</span></span>} checked={picked.includes(ev)} onChange={() => toggle(ev)} />)}
                </InlineGrid>
                {shownLive.length > 0 && (
                  <BlockStack gap="200">
                    <InlineStack align="space-between" blockAlign="center">
                      <Text variant="headingSm" as="h3">Live events</Text>
                      <Button size="slim" onClick={() => setPicked((p) => (shownLive.every((ev) => p.includes(ev)) ? p.filter((ev) => !shownLive.includes(ev)) : [...new Set([...p, ...shownLive])]))}>
                        {shownLive.every((ev) => picked.includes(ev)) ? "Clear all" : "Tick all"}
                      </Button>
                    </InlineStack>
                    <Text as="p" tone="subdued">One webhook for each thing a known contact does on the store, sent as it happens, so the other platform can start its own journeys. Only for contacts who agreed to be messaged. A visitor who is still anonymous is not sent; when they give their details, visitor.identified carries what they did before.</Text>
                    <InlineGrid columns={{ xs: 1, md: 2 }} gap="200">
                      {shownLive.map((ev) => <Checkbox key={ev} label={<span><b>{ev}</b><br /><span style={{ color: "#6d7175", fontSize: 12 }}>{(EVENT_HELP[ev] || "").replace(/^Live: /, "")}</span></span>} checked={picked.includes(ev)} onChange={() => toggle(ev)} />)}
                    </InlineGrid>
                  </BlockStack>
                )}
                <Checkbox label="Include phone number and email in the payload" checked={pii} onChange={setPii} helpText="Only for channels the shopper agreed to. Turn off if the destination must not receive personal data." />
                <InlineStack gap="200">
                  <Button variant="primary" onClick={create} loading={busyIntent === "create"} disabled={!url || !picked.length}>Add webhook</Button>
                  {destinations.length > 0 && <Button onClick={() => setAdding(false)}>Cancel</Button>}
                </InlineStack>
              </BlockStack>
            </Card>
          </Layout.Section>
        )}

        <Layout.Section>
          <Card padding="0">
            <IndexTable resourceName={{ singular: "webhook", plural: "webhooks" }} itemCount={destinations.length} selectable={false}
              headings={[{ title: "Destination" }, { title: "Events" }, { title: "Status" }, { title: "Last delivery" }, { title: "Actions" }]}
              emptyState={<Box padding="600"><Text alignment="center" tone="subdued">No webhooks yet. Add one to start sending leads to your messaging platform.</Text></Box>}>
              {destinations.map((d, i) => (
                <IndexTable.Row id={String(d.id)} key={d.id} position={i}>
                  <IndexTable.Cell><Text fontWeight="semibold">{d.name}</Text><Text tone="subdued" variant="bodySm" breakWord>{d.url}</Text><Text tone="subdued" variant="bodySm">secret {d.secret}{d.send_pii ? " · sends phone/email" : " · no personal data"}</Text></IndexTable.Cell>
                  <IndexTable.Cell><Text variant="bodySm">{(() => { const all = d.events || []; const live = all.filter((ev) => liveEvents.includes(ev)).length; return all.filter((ev) => !liveEvents.includes(ev)).concat(live ? [`${live} live event${live === 1 ? "" : "s"}`] : []).join(", "); })()}</Text></IndexTable.Cell>
                  <IndexTable.Cell>{d.status === "active" ? <Badge tone="success">Active</Badge> : d.status === "paused" ? <Badge>Paused</Badge> : <Badge tone="critical">{d.status}</Badge>}{d.consecutive_failures ? <Text tone="critical" variant="bodySm">{d.consecutive_failures} failures in a row</Text> : null}</IndexTable.Cell>
                  <IndexTable.Cell><Text variant="bodySm">{d.last_success_at ? `✓ ${ago(d.last_success_at)}` : "—"}{d.last_failure_at ? ` · ✕ ${ago(d.last_failure_at)}` : ""}</Text></IndexTable.Cell>
                  <IndexTable.Cell>
                    <InlineStack gap="100" wrap>
                      <Button size="slim" onClick={() => act("test", d.id)} loading={busyIntent === "test" && busyId === String(d.id)}>Test</Button>
                      <Button size="slim" onClick={() => showDeliveries(d)}>Deliveries</Button>
                      <Button size="slim" onClick={() => act(d.status === "paused" ? "resume" : "pause", d.id)} loading={(busyIntent === "pause" || busyIntent === "resume") && busyId === String(d.id)}>{d.status === "paused" ? "Resume" : "Pause"}</Button>
                      <Button size="slim" onClick={() => { if (window.confirm("Rotate the signing secret? The old one stops working immediately.")) act("rotate", d.id); }} loading={busyIntent === "rotate" && busyId === String(d.id)}>Rotate secret</Button>
                      <Button size="slim" tone="critical" onClick={() => { if (window.confirm(`Delete ${d.name}?`)) act("delete", d.id); }} loading={busyIntent === "delete" && busyId === String(d.id)}>Delete</Button>
                    </InlineStack>
                  </IndexTable.Cell>
                </IndexTable.Row>
              ))}
            </IndexTable>
          </Card>
        </Layout.Section>

        <Layout.Section>
          <InlineGrid columns={{ xs: 1, lg: 2 }} gap="400">
            <Card>
              <BlockStack gap="300">
                <Text variant="headingMd" as="h2">How each request is signed</Text>
                <Text variant="bodySm">Every event is a POST with JSON. Verify the signature with the destination's secret and reject anything older than 5 minutes. Retries carry the same event id.</Text>
                <pre style={{ margin: 0, padding: 12, background: "#f6f6f7", borderRadius: 8, fontSize: 12, lineHeight: 1.6, overflow: "auto" }}>{`Content-Type: application/json
X-Retner-Event: lead.captured
X-Retner-Event-Id: evt_…          (same across retries)
X-Retner-Delivery: 123
X-Retner-Signature: t=<unix>,v1=<hex HMAC-SHA256(secret, t + "." + raw body)>

Retries: 1 min, 5 min, 30 min, 2 h, 6 h, 24 h. 25 failures in a row pause the destination.`}</pre>
              </BlockStack>
            </Card>
            <Card>
              <BlockStack gap="300">
                <Text variant="headingMd" as="h2">Inbound consent (double opt-in and STOP)</Text>
                <Text variant="bodySm">When a shopper answers “Haan, bhejo” or sends STOP, your platform tells Retner. Sign with the same secret and scheme; the destination id is on each webhook above.</Text>
                <pre style={{ margin: 0, padding: 12, background: "#f6f6f7", borderRadius: 8, fontSize: 12, lineHeight: 1.6, overflow: "auto" }}>{`POST ${inboundUrl}
X-Retner-Shop: ${storeId}
X-Retner-Destination: <destination id>
X-Retner-Signature: t=…,v1=…

{ "phone": "+919876543210", "channels": ["whatsapp"],
  "status": "granted" | "withdrawn",
  "source": "whatsapp_double_opt_in", "text": "Haan, bhejo" }`}</pre>
                <Divider />
                <Text variant="bodySm">Shoppers can also stop messages themselves at <b>https://&lt;your store&gt;/apps/push/withdraw</b>, which emits consent.changed.</Text>
              </BlockStack>
            </Card>
          </InlineGrid>
        </Layout.Section>
      </Layout>

      <Modal open={!!open} onClose={() => setOpen(null)} title={open ? `Deliveries · ${open.name}` : "Deliveries"} secondaryActions={[{ content: "Close", onAction: () => setOpen(null) }]} large>
        <Modal.Section>
          {deliveries.state !== "idle" && !rows.length ? <Text tone="subdued">Loading…</Text> : !rows.length ? <Text tone="subdued">No deliveries yet. Send a test from the table.</Text> : (
            <BlockStack gap="200">
              {rows.map((r) => (
                <InlineStack key={r.id} align="space-between" blockAlign="center" wrap>
                  <BlockStack gap="050">
                    <Text variant="bodySm"><b>{r.type}</b> · {r.status}{r.last_http_status ? ` · HTTP ${r.last_http_status}` : ""} · {r.attempts} attempt{r.attempts === 1 ? "" : "s"} · {ago(r.created_at)}</Text>
                    {r.last_error ? <Text tone="critical" variant="bodySm">{r.last_error}</Text> : null}
                  </BlockStack>
                  {r.status !== "delivered" && <Button size="slim" onClick={() => act("replay", r.id)} loading={busyIntent === "replay" && busyId === String(r.id)}>Replay</Button>}
                </InlineStack>
              ))}
            </BlockStack>
          )}
        </Modal.Section>
      </Modal>
    </Page>
  );
}
