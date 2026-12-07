// Contacts: one row per person (all their devices, phone/email from the popup,
// orders). Read-only view of the backend's push_profiles; export as CSV.
import { useEffect, useState } from "react";
import { json } from "@remix-run/node";
import { useLoaderData, useSearchParams, useFetcher } from "@remix-run/react";
import {
  Page, Layout, Card, Text, BlockStack, InlineStack, InlineGrid, Badge, Button, Banner, TextField, Tabs, IndexTable, Modal, Box, Divider,
} from "@shopify/polaris";
import { authenticate } from "../shopify.server";
import { backendFetch } from "../backend.server";

const FILTERS = [
  { id: "all", content: "All" }, { id: "contact", content: "Phone or email" }, { id: "phone", content: "Phone" },
  { id: "email", content: "Email" }, { id: "whatsapp", content: "WhatsApp opt-in" }, { id: "buyers", content: "Buyers" },
];
const num = (n) => Number(n || 0).toLocaleString("en-IN");
const money = (n, cur) => { try { return new Intl.NumberFormat("en-IN", { style: "currency", currency: cur || "INR", maximumFractionDigits: 0 }).format(Number(n) || 0); } catch { return String(n); } };
const ago = (iso) => { if (!iso) return "—"; const s = Math.round((Date.now() - new Date(iso).getTime()) / 1000); if (s < 60) return "just now"; if (s < 3600) return `${Math.round(s / 60)} min ago`; if (s < 86400) return `${Math.round(s / 3600)} h ago`; if (s < 7 * 86400) return `${Math.round(s / 86400)} d ago`; return new Date(iso).toLocaleDateString("en-IN", { day: "numeric", month: "short" }); };

export const loader = async ({ request }) => {
  const { session } = await authenticate.admin(request);
  const url = new URL(request.url);
  const detail = url.searchParams.get("detail");
  if (detail) {
    const r = await backendFetch(session.shop, `/my-store/contacts/${encodeURIComponent(detail)}`);
    return json({ detail: r.ok && r.data.success ? r.data : null });
  }
  const q = url.searchParams.get("q") || "", filter = url.searchParams.get("filter") || "all", offset = Math.max(0, parseInt(url.searchParams.get("offset") || "0", 10) || 0);
  const r = await backendFetch(session.shop, `/my-store/contacts?limit=50&offset=${offset}&filter=${encodeURIComponent(filter)}${q ? `&q=${encodeURIComponent(q)}` : ""}`);
  return json({
    data: r.ok && r.data.success ? r.data : null,
    error: r.ok && r.data.success ? null : "Could not load contacts. Please refresh.",
    q, filter, offset,
  });
};

function Consent({ c }) {
  const items = [["Push", c.push_consent || c.devices > 0], ["WA", c.whatsapp_consent], ["SMS", c.sms_consent], ["Email", c.email_consent]];
  return <InlineStack gap="100">{items.map(([k, on]) => <Badge key={k} tone={on ? "success" : undefined}>{k}</Badge>)}</InlineStack>;
}

export default function ContactsPage() {
  const { data, error, q, filter, offset } = useLoaderData();
  const [params, setParams] = useSearchParams();
  const [search, setSearch] = useState(q || "");
  const [open, setOpen] = useState(null);
  const detail = useFetcher();

  useEffect(() => {
    const t = setTimeout(() => { if ((search || "") !== (q || "")) { const p = new URLSearchParams(params); if (search) p.set("q", search); else p.delete("q"); p.delete("offset"); setParams(p); } }, 350);
    return () => clearTimeout(t);
  }, [search]); // eslint-disable-line react-hooks/exhaustive-deps

  const setFilter = (i) => { const p = new URLSearchParams(params); p.set("filter", FILTERS[i].id); p.delete("offset"); setParams(p); };
  const page = (dir) => { const p = new URLSearchParams(params); p.set("offset", String(Math.max(0, offset + dir * 50))); setParams(p); };
  const openDetail = (id) => { setOpen(id); detail.load(`/app/contacts?detail=${id}`); };

  const rows = data?.contacts || [];
  const k = data?.counts || {};
  const d = detail.data?.detail;
  const dc = d?.contact;

  return (
    <Page
      title="Contacts"
      subtitle="One row per person: every device they subscribed on, plus the phone, email and orders we learned from the popup and checkouts."
      backAction={{ content: "Dashboard", url: "/app" }}
      primaryAction={{ content: "Collect phone & email", url: "/app/popups" }}
      secondaryActions={[data?.contacts_unlocked === false ? { content: "Export CSV · Growth", url: "/app/plan" } : { content: "Export CSV", url: `/app/contacts-export?filter=${encodeURIComponent(filter)}${q ? `&q=${encodeURIComponent(q)}` : ""}`, external: true }]}
    >
      <Layout>
        {error && <Layout.Section><Banner tone="critical">{error}</Banner></Layout.Section>}
        {data?.contacts_unlocked === false && (
          <Layout.Section>
            <Banner tone="info" title="Phone numbers, emails and export are part of Growth ($29/month)">
              <p>You can see that a contact has a phone or email; the values, CSV export and the WhatsApp filter unlock on Growth and above. Nothing is deleted meanwhile.</p>
              <Box paddingBlockStart="200"><Button url="/app/plan" variant="primary">See plans</Button></Box>
            </Banner>
          </Layout.Section>
        )}
        {data && (
          <Layout.Section>
            <InlineGrid columns={{ xs: 2, md: 4 }} gap="300">
              {[["Contacts", k.total, "people across all devices"], ["With phone", k.with_phone, `${num(k.whatsapp)} with WhatsApp opt-in`], ["With email", k.with_email, ""], ["Buyers", k.buyers, `${num(k.leads_7d)} new leads in 7 days`]].map(([t, v, f]) => (
                <Card key={t}><BlockStack gap="100"><Text tone="subdued" variant="bodySm">{t}</Text><Text variant="headingLg" as="p">{num(v)}</Text>{f ? <Text tone="subdued" variant="bodySm">{f}</Text> : null}</BlockStack></Card>
              ))}
            </InlineGrid>
          </Layout.Section>
        )}
        <Layout.Section>
          <Card padding="0">
            <Box padding="300">
              <InlineStack align="space-between" blockAlign="center" gap="300" wrap>
                <Tabs tabs={FILTERS} selected={Math.max(0, FILTERS.findIndex((f) => f.id === filter))} onSelect={setFilter} />
                <Box minWidth="260px"><TextField label="Search" labelHidden value={search} onChange={setSearch} placeholder="Name, phone, email, customer id" autoComplete="off" clearButton onClearButtonClick={() => setSearch("")} /></Box>
              </InlineStack>
            </Box>
            <IndexTable
              resourceName={{ singular: "contact", plural: "contacts" }}
              itemCount={rows.length}
              selectable={false}
              headings={[{ title: "Contact" }, { title: "Phone" }, { title: "Email" }, { title: "Subscriber ID" }, { title: "Devices" }, { title: "Consent" }, { title: "Orders" }, { title: "Last seen" }]}
              emptyState={<Box padding="600"><Text alignment="center" tone="subdued">No contacts match. Turn on "Collect phone & email" in Popups to start capturing leads.</Text></Box>}
            >
              {rows.map((c, i) => {
                const name = [c.first_name, c.last_name].filter(Boolean).join(" ") || (c.customer_id ? `Customer ${c.customer_id}` : "Anonymous subscriber");
                return (
                  <IndexTable.Row id={String(c.id)} key={c.id} position={i} onClick={() => openDetail(c.id)}>
                    <IndexTable.Cell><Text fontWeight="semibold">{name}</Text><Text tone="subdued" variant="bodySm">#{c.id}{c.source ? ` · ${c.source}` : ""}</Text></IndexTable.Cell>
                    <IndexTable.Cell>{c.phone || <Text tone="subdued">—</Text>}</IndexTable.Cell>
                    <IndexTable.Cell>{c.email || <Text tone="subdued">—</Text>}</IndexTable.Cell>
                    <IndexTable.Cell>{c.subscriber_id ? <Badge>S-{c.subscriber_id}</Badge> : <Text tone="subdued">—</Text>}</IndexTable.Cell>
                    <IndexTable.Cell>{num(c.devices)}</IndexTable.Cell>
                    <IndexTable.Cell><Consent c={c} /></IndexTable.Cell>
                    <IndexTable.Cell>{c.orders_count ? `${num(c.orders_count)} · ${money(c.total_spent, c.currency)}` : <Text tone="subdued">0</Text>}</IndexTable.Cell>
                    <IndexTable.Cell>{ago(c.last_seen_at)}</IndexTable.Cell>
                  </IndexTable.Row>
                );
              })}
            </IndexTable>
            <Box padding="300">
              <InlineStack align="space-between" blockAlign="center">
                <Text tone="subdued" variant="bodySm">Showing {rows.length ? offset + 1 : 0}–{offset + rows.length} of {num(k.total)}{data?.backfill?.remaining ? " · linking older subscribers, refresh for more" : ""}</Text>
                <InlineStack gap="200"><Button disabled={offset === 0} onClick={() => page(-1)}>Previous</Button><Button disabled={rows.length < 50} onClick={() => page(1)}>Next</Button></InlineStack>
              </InlineStack>
            </Box>
          </Card>
        </Layout.Section>
      </Layout>

      <Modal open={!!open} onClose={() => setOpen(null)} title={dc ? ([dc.first_name, dc.last_name].filter(Boolean).join(" ") || `Contact #${dc.id}`) : "Contact"} secondaryActions={[{ content: "Close", onAction: () => setOpen(null) }]}>
        <Modal.Section>
          {!d ? <Text tone="subdued">Loading…</Text> : (
            <BlockStack gap="400">
              <InlineGrid columns={{ xs: 1, sm: 2 }} gap="300">
                <BlockStack gap="100">
                  <Text variant="headingSm" as="h3">Identity</Text>
                  <Text>Phone: {dc.phone || "—"}</Text><Text>Email: {dc.email || "—"}</Text>
                  <Text>Shopify customer: {dc.customer_id || "—"}</Text>
                  <Text>Source: {dc.source || "push"} · since {new Date(dc.first_seen_at).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" })}</Text>
                  <Text>Orders: {num(dc.orders_count)} · {money(dc.total_spent, dc.currency)}</Text>
                  <Consent c={{ ...dc, devices: d.devices.length }} />
                </BlockStack>
                <BlockStack gap="100">
                  <Text variant="headingSm" as="h3">Devices ({d.devices.length})</Text>
                  {d.devices.length ? d.devices.map((x) => <Text key={x.id} variant="bodySm">S-{x.id} · {x.browser} · {x.status} · {ago(x.last_seen_at || x.created_at)}</Text>) : <Text tone="subdued" variant="bodySm">No push devices</Text>}
                </BlockStack>
              </InlineGrid>
              <Divider />
              <BlockStack gap="100">
                <Text variant="headingSm" as="h3">Consent records</Text>
                {(d.consents || []).length ? d.consents.map((c, i) => <Text key={i} variant="bodySm">{c.status === "granted" ? "✓" : "✕"} {c.channel} · {c.status} · {c.source || "popup"}{c.text_shown ? ` · “${c.text_shown}”` : ""} · {ago(c.event_ts || c.received_ts)}</Text>) : <Text tone="subdued" variant="bodySm">No consent records yet</Text>}
              </BlockStack>
              <Divider />
              <BlockStack gap="100">
                <Text variant="headingSm" as="h3">Timeline</Text>
                {d.events.length ? d.events.map((e, i) => <Text key={i} variant="bodySm">{e.kind} · {ago(e.at)}{e.data?.order_id ? ` · order ${e.data.order_id}` : ""}</Text>) : <Text tone="subdued" variant="bodySm">No events yet</Text>}
              </BlockStack>
            </BlockStack>
          )}
        </Modal.Section>
      </Modal>
    </Page>
  );
}
