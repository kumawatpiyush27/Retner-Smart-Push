import { useEffect, useState } from "react";
import { useLoaderData, useSubmit, useActionData, useNavigation, useRevalidator, useFetcher } from "@remix-run/react";
import { json } from "@remix-run/node";
import { db } from "../db.server";
import { TitleBar } from "@shopify/app-bridge-react";
import { backendFetch, backendUpload, backendUrl, dashboardUrl } from "../backend.server";
import PlanPrompts, { trialText, LOGO_PLACEHOLDER } from "../components/PlanPrompts";
import ImagePicker, { IMAGE_TYPES, MAX_UPLOAD } from "../components/ImagePicker";
import { PhoneNotification, ThemeToggleMock, BrowserFrame, BrowserPromptPreview, ValueProps, SetupTime, DoneArt } from "../components/WizardArt";
import PopupPreview from "../components/PopupPreview";
import { syncOrderDetectionIfNeeded } from "../order-detection.server";
import { storefrontStatus, inspectStorefront, recordStorefrontHeartbeat, themeEditorUrl } from "../storefront-status.server";
import {
  Page,
  Layout,
  Text,
  Card,
  Button,
  BlockStack,
  Box,
  InlineStack,
  Icon,
  ProgressBar,
  TextField,
  Divider,
  Banner,
  InlineGrid,
  Badge,
  Checkbox,
} from "@shopify/polaris";
import {
  StarIcon,
  StoreIcon,
  PaintBrushFlatIcon,
  NotificationIcon,
  CheckIcon,
  ArrowRightIcon,
  ChevronLeftIcon,
  CashRupeeIcon,
  ChartLineIcon,
  ChartHistogramGrowthIcon,
  CartAbandonedIcon,
  MoneyIcon,
} from "@shopify/polaris-icons";
import { authenticate } from "../shopify.server";

export const loader = async ({ request }) => {
  const { admin, session, scopes } = await authenticate.admin(request);
  const shopHandle = session.shop.split('.')[0];
  // Finishes order-detection setup after the merchant granted permissions
  // (Shopify returns them to this page). Cheap when nothing changed.
  await syncOrderDetectionIfNeeded({ admin, scopes, storeId: shopHandle });

  const response = await admin.graphql(`{ shop { name email contactEmail } }`);
  const { data: { shop } } = await response.json();
  let brandLogo = "";
  try {
    const b = await admin.graphql(`{ shop { brand { squareLogo { image { url } } logo { image { url } } } } }`);
    const { data } = await b.json();
    brandLogo = data?.shop?.brand?.squareLogo?.image?.url || data?.shop?.brand?.logo?.image?.url || "";
  } catch (e) { /* brand settings not readable: fall back to the storefront page */ }

  let isOnboarded = false;
  let savedLogo = "";
  let ideas = { items: [], day: null };
  let stats = { subscribers: 0, campaigns: 0, recentCampaigns: [], totalRevenue: 0, totalImpressions: 0, totalClicks: 0 };
  let automationData = null;
  // false = the numbers could not be fetched; the page shows "—" instead of a
  // misleading 0.
  let statsLoaded = false;

  // The storefront check is network-bound; start it now and collect it after the DB and backend work.
  const pagePromise = inspectStorefront(session.shop);
  try {

    // stores.store_name starts as the shop handle ("2xnutrition1"), which then
    // shows up in notifications as {store_name}. Use the real shop name unless
    // the merchant already set their own in the dashboard.
    const shopName = typeof shop?.name === "string" ? shop.name.trim().slice(0, 200) : "";
    const result = await db.query(`SELECT is_onboarded, logo_url, store_name FROM stores WHERE store_id = $1`, [shopHandle]);
    if (result && result.length > 0) {
      isOnboarded = result[0].is_onboarded === true;
      savedLogo = result[0].logo_url || "";
      // No logo saved yet: keep the store's own logo from Shopify (Settings > Brand), so the popups show it by default.
      if (!savedLogo && brandLogo) {
        try { await db.run(`UPDATE stores SET logo_url = $1 WHERE store_id = $2`, [brandLogo, shopHandle]); savedLogo = brandLogo; } catch (e) { /* read from Shopify again next time */ }
      }
      const current = result[0].store_name;
      if (shopName && (!current || current === shopHandle)) {
        await db.run(`UPDATE stores SET store_name = $1 WHERE store_id = $2`, [shopName, shopHandle]);
      }
    }

    if (isOnboarded) {
      try {
        const [statsRes, autoRes, ideasRes] = await Promise.all([
          backendFetch(session.shop, `/my-store/stats`),
          backendFetch(session.shop, `/my-store/automations`),
          backendFetch(session.shop, `/my-store/tips?surface=app&n=3`),
        ]);
        if (ideasRes.ok && ideasRes.data && ideasRes.data.success) {
          ideas = { items: ideasRes.data.items || [], day: ideasRes.data.day };
          if (ideas.items.length) backendFetch(session.shop, "/my-store/tips/shown", { method: "POST", body: { ids: ideas.items.map((t) => t.id), surface: "app" } }).catch(() => {});
        }
        if (statsRes.ok && statsRes.data && statsRes.data.success !== false) {
          stats = statsRes.data;
          statsLoaded = true;
        }
        if (autoRes.ok && autoRes.data && autoRes.data.success) automationData = autoRes.data;
      } catch (err) { console.log("Stats fetch error:", err); }
    }
  } catch (e) { console.log("DB/Stats Error", e); }

  // Setup wizard (not onboarded yet): make sure the store row exists so the
  // branding/opt-in steps can save, then load what is already set.
  let wizard = null;
  if (!isOnboarded) {
    try {
      await db.run(`INSERT INTO stores (store_id, store_name, is_onboarded) VALUES ($1, $2, false) ON CONFLICT (store_id) DO NOTHING`, [shopHandle, shopHandle]);
      const [detailsRes, mediaRes, autoRes, popupRes] = await Promise.all([
        backendFetch(session.shop, "/my-store/details"),
        backendFetch(session.shop, "/my-store/media?limit=60"),
        backendFetch(session.shop, "/my-store/automations"),
        backendFetch(session.shop, "/my-store/popup"),
      ]);
      const d = detailsRes.ok && detailsRes.data.success ? detailsRes.data.store : {};
      if (autoRes.ok && autoRes.data && autoRes.data.success) automationData = autoRes.data;
      wizard = {
        storeName: d.store_name && d.store_name !== shopHandle ? d.store_name : (shop.name || ""),
        logoUrl: d.logo_url || savedLogo || "",
        storeEmail: d.store_email || shop.contactEmail || shop.email || "",
        directPromptEnabled: !!d.direct_prompt_enabled,
        library: mediaRes.ok && mediaRes.data.success ? mediaRes.data.images : [],
        popup: popupRes.ok && popupRes.data.success ? (popupRes.data.push || popupRes.data.settings || null) : null,
        popupSaved: !!(popupRes.ok && popupRes.data.success && popupRes.data.saved),
      };
    } catch (e) { console.log("Wizard load error", e); wizard = { storeName: shop.name || "", logoUrl: savedLogo || "", storeEmail: shop.contactEmail || shop.email || "", directPromptEnabled: false, library: [], popup: null, popupSaved: false }; }
  }
  const ssoUrl = dashboardUrl(session.shop);
  const tourUrl = dashboardUrl(session.shop, "home", { tour: 1 });
  const storefront = await storefrontStatus(shopHandle, automationData?.health, { db: db });
  // Read the storefront page itself: the embed's markup proves it is on, no
  // visitor needed (and it explains a password page). Also prefills the logo.
  const page = await pagePromise;
  storefront.passwordProtected = page.passwordProtected;
  storefront.embedInTheme = page.embed;
  if (page.embed === true) {
    storefront.known = true;
    if (!storefront.live) {
      storefront.live = true;
      try { await recordStorefrontHeartbeat(shopHandle, db); } catch (e) { /* status already decided */ }
    }
  } else if (page.embed === false) {
    storefront.known = true; storefront.live = false;
  }
  if (wizard && !wizard.logoUrl) wizard.logoUrl = brandLogo || page.logo || "";
  const themeUrl = themeEditorUrl(session.shop);

  const entitlements = stats?.entitlements || null;
  // Each idea's button: inside the app where the page exists, otherwise the dashboard page (templates open the creator prefilled).
  const ideaLinks = Object.fromEntries(ideas.items.map((t) => {
    const p = t.cta_params || {};
    const internal = { automations: "/app/additional", settings: "/app/settings", segments: "/app/segments", plan: "/app/plan" };
    let href, external = false;
    if (t.cta_view === "theme") { href = themeUrl; external = true; }
    else if (t.cta_view === "creator") { href = dashboardUrl(session.shop, "creator", p.title || p.msg ? { tip: t.id } : {}); external = true; }
    else if (internal[t.cta_view]) href = internal[t.cta_view];
    else if (t.cta_view) { href = dashboardUrl(session.shop, t.cta_view); external = true; }
    return [t.id, { href, external }];
  }));
  return { shopName: shop.name, shopDomain: session.shop, themeUrl, storefront, isOnboarded, savedLogo, stats, statsLoaded, ssoUrl, adminUrl: `${backendUrl()}/store-admin`, tourUrl, shopHandle, automationData, entitlements, wizard, ideas, ideaLinks };
};

export const action = async ({ request }) => {
  const { session } = await authenticate.admin(request);
  const shopHandle = session.shop.split('.')[0];
  const formData = await request.formData();

  if (formData.get("actionType") === "tip_event") {
    await backendFetch(session.shop, `/my-store/tips/${encodeURIComponent(String(formData.get("tip") || ""))}/event`, { method: "POST", body: { kind: String(formData.get("kind") || "clicked"), surface: "app" } });
    return json({ ok: true });
  }
  if (formData.get("actionType") === "dismiss_prompt") {
    const res = await backendFetch(session.shop, "/my-store/prompts/dismiss", { method: "POST", body: { key: String(formData.get("key") || "") } });
    return json({ ok: !!(res.ok && res.data.success), closes: true });
  }
  if (formData.get("actionType") === "upload_logo") {
    const file = formData.get("file");
    if (!file || typeof file.arrayBuffer !== "function") return json({ ok: false, step: "branding", message: "No image received." });
    if (!IMAGE_TYPES.includes(file.type)) return json({ ok: false, step: "branding", message: "Only JPG, PNG and WebP images are supported." });
    if (file.size > MAX_UPLOAD) return json({ ok: false, step: "branding", message: "Image is too large. The maximum is 2 MB." });
    const res = await backendUpload(session.shop, Buffer.from(await file.arrayBuffer()), file.type, "logo");
    if (!res.ok || !res.data.success) return json({ ok: false, step: "branding", message: res.data.error || "Upload failed. Please try again." });
    return json({ ok: true, step: "branding", uploadedUrl: res.data.url });
  }
  if (formData.get("actionType") === "save_branding" || formData.get("actionType") === "save_optin") {
    const current = await backendFetch(session.shop, "/my-store/details");
    const store = current.ok && current.data.success ? current.data.store : {};
    const body = {
      storeName: String(formData.get("storeName") ?? store.store_name ?? ""),
      logoUrl: String(formData.get("logoUrl") ?? store.logo_url ?? ""),
      storeEmail: String(formData.get("storeEmail") ?? store.store_email ?? ""),
      directPromptEnabled: formData.has("directPromptEnabled") ? formData.get("directPromptEnabled") === "true" : !!store.direct_prompt_enabled,
    };
    const res = await backendFetch(session.shop, "/my-store/update-settings", { method: "POST", body });
    const step = formData.get("actionType") === "save_branding" ? "branding" : "optin";
    if (!res.ok || !res.data.success) return json({ ok: false, step, message: res.data.error || "Could not save. Please try again." });
    if (body.logoUrl) {
      try { await db.run(`UPDATE stores SET logo_url = $1 WHERE store_id = $2`, [body.logoUrl, shopHandle]); } catch (e) { /* backend already saved it */ }
    }
    return json({ ok: true, step, saved: true });
  }
  if (formData.get("actionType") === "complete_setup") {
    const logoUrl = formData.get("logoUrl");
    try {
      await db.run(`INSERT INTO stores (store_id, store_name, is_onboarded, logo_url) VALUES ($1, $2, true, $3) ON CONFLICT (store_id) DO UPDATE SET is_onboarded = true, logo_url = $3`, [shopHandle, shopHandle, logoUrl]);
    } catch (e) {
      console.error("Failed to update onboarding", e);
    }
    return json({ success: true });
  }
  return null;
};

export default function Index() {
  const { shopDomain, themeUrl, storefront, isOnboarded, savedLogo, stats, statsLoaded, ssoUrl, adminUrl, tourUrl, automationData, entitlements, wizard, ideas, ideaLinks } = useLoaderData();
  const result = useActionData();
  const tipFetcher = useFetcher();
  const [wanted, setWanted] = useState({});
  const tipEvent = (id, kind) => tipFetcher.submit({ actionType: "tip_event", tip: String(id), kind }, { method: "POST", action: "/app" });
  const navigation = useNavigation();
  const revalidator = useRevalidator();
  const [currentStep, setCurrentStep] = useState(0);
  const [storeName, setStoreName] = useState(wizard?.storeName || "");
  const [logoUrl, setLogoUrl] = useState(wizard?.logoUrl || savedLogo || "");
  const [storeEmail, setStoreEmail] = useState(wizard?.storeEmail || "");
  const [directPrompt, setDirectPrompt] = useState(!!wizard?.directPromptEnabled);
  const [done, setDone] = useState({}); // steps whose data was saved
  const submit = useSubmit();
  const busyAction = navigation.state !== "idle" ? navigation.formData?.get("actionType") : null;

  // Server results move the wizard forward: a saved step advances, an upload fills the logo.
  useEffect(() => {
    if (!result) return;
    if (result.uploadedUrl) setLogoUrl(result.uploadedUrl);
    if (result.ok && result.saved && result.step === "branding") { setDone((d) => ({ ...d, 2: true })); setCurrentStep(3); }
    if (result.ok && result.saved && result.step === "optin") { setDone((d) => ({ ...d, 3: true })); setCurrentStep(4); }
  }, [result]);

  const handleNext = () => setCurrentStep((prev) => Math.min(prev + 1, 4));
  const handleBack = () => setCurrentStep((prev) => Math.max(prev - 1, 0));
  const saveBranding = () => submit({ actionType: "save_branding", storeName, logoUrl, storeEmail }, { method: "POST" });
  const saveOptin = () => submit({ actionType: "save_optin", directPromptEnabled: String(directPrompt) }, { method: "POST" });
  const uploadLogo = (file) => { const data = new FormData(); data.append("actionType", "upload_logo"); data.append("file", file); submit(data, { method: "POST", encType: "multipart/form-data" }); };
  const completeSetup = () => submit({ actionType: "complete_setup", logoUrl }, { method: "POST" });
  const openThemeEditor = () => window.open(themeUrl, "_blank");

  const openDashboard = () => {
    if (ssoUrl) window.open(ssoUrl, '_blank', 'noopener');
    else window.open(adminUrl, '_blank', 'noopener');
  };

  const openAutomations = () => window.location.href = '/app/additional';
  const openSettings = () => window.location.href = '/app/settings';

  if (isOnboarded) {
    const ctr = stats.totalImpressions > 0
      ? ((stats.totalClicks / stats.totalImpressions) * 100).toFixed(2)
      : '0.00';
    // Shows a number only when it was actually loaded.
    const show = (value) => (statsLoaded ? value : "—");

    const health = automationData?.health || {};
    const autos = automationData?.automations || {};
    const AUTOMATION_LABELS = [
      ["welcome", "Welcome notification"],
      ["abandoned_cart", "Cart recovery"],
      ["browse_abandonment", "Browse abandonment"],
      ["price_drop", "Price drop"],
      ["back_in_stock", "Back in stock"],
      ["order_thank_you", "Order thank-you"],
      ["winback", "Win-back"],
    ];

    return (
      <Page>
        <TitleBar title="Dashboard">
          <button variant="primary" onClick={openDashboard}>Go to Full Dashboard ↗</button>
        </TitleBar>

        <PlanPrompts entitlements={entitlements} action="/app" />
        <BlockStack gap="600">
          {entitlements?.trial?.active && (
            <Banner tone="info" title={`Free trial · ${entitlements.trial.days_left} day${entitlements.trial.days_left === 1 ? "" : "s"} left`} action={{ content: "See plans", url: "/app/plan" }}>
              <p>{trialText(entitlements.trial)}</p>
            </Banner>
          )}
          {storefront?.known && !storefront.live && storefront.passwordProtected && (
            <Banner tone="warning" title="Your online store is password-protected"
              action={{ content: "Open the store", url: `https://${shopDomain}/`, external: true }}
              secondaryAction={{ content: "Turn on in theme editor", onAction: openThemeEditor }}>
              <p>Visitors land on the password page, where the Retner app embed does not run, so we cannot see it yet. Open your store with the password once (or remove the password under Online Store → Preferences) and the status updates within a minute.</p>
            </Banner>
          )}
          {storefront?.known && !storefront.live && !storefront.passwordProtected && (
            <Banner tone="critical" title="Retner is not running on your store"
              action={{ content: "Turn on in theme editor", onAction: openThemeEditor }}>
              <p>We have not seen Retner load on your storefront for a few days, so no new subscribers are being collected and carts are not tracked. In the theme editor, switch on <b>Retner SmartPush</b> under App embeds, click Save, then open your store once.</p>
            </Banner>
          )}
          {!statsLoaded && (
            <Banner tone="warning" title="We couldn't load your latest numbers"
              action={{ content: "Refresh", onAction: () => window.location.reload() }}>
              <p>Your subscribers and results are safe. This is usually a short connection problem, so please refresh in a minute.</p>
            </Banner>
          )}
          {/* ── KPI CARDS ── */}
          <Layout>
            <Layout.Section>
              <Text variant="headingLg">Overview</Text>
              <Box paddingBlockStart="400">
                <InlineGrid columns={{ xs: 1, sm: 2, md: 4 }} gap="400">
                  <Card>
                    <BlockStack gap="200">
                      <InlineStack align="space-between">
                        <Text tone="subdued" variant="bodyMd">Total Subscribers</Text>
                        <Icon source={StoreIcon} tone="base" />
                      </InlineStack>
                      <Text variant="heading2xl">{show(stats.subscribers || 0)}</Text>
                      <Text tone={health.new_subscribers_7d ? "success" : "subdued"} variant="bodySm">{health.new_subscribers_7d ? `+${health.new_subscribers_7d} this week` : "No new subscribers this week"}</Text>
                    </BlockStack>
                  </Card>
                  <Card>
                    <BlockStack gap="200">
                      <InlineStack align="space-between">
                        <Text tone="subdued" variant="bodyMd">Revenue Attributed</Text>
                        <Icon source={CashRupeeIcon} tone="success" />
                      </InlineStack>
                      <Text variant="heading2xl">{show(`₹${parseFloat(stats.totalRevenue || 0).toFixed(0)}`)}</Text>
                      <Text tone="subdued" variant="bodySm">From push campaigns</Text>
                    </BlockStack>
                  </Card>
                  <Card>
                    <BlockStack gap="200">
                      <InlineStack align="space-between">
                        <Text tone="subdued" variant="bodyMd">Total Impressions</Text>
                        <Icon source={ChartHistogramGrowthIcon} tone="base" />
                      </InlineStack>
                      <Text variant="heading2xl">{show(stats.totalImpressions || 0)}</Text>
                      <Text tone="subdued" variant="bodySm">Notifications delivered</Text>
                    </BlockStack>
                  </Card>
                  <Card>
                    <BlockStack gap="200">
                      <InlineStack align="space-between">
                        <Text tone="subdued" variant="bodyMd">Avg. CTR</Text>
                        <Icon source={ChartLineIcon} tone="base" />
                      </InlineStack>
                      <Text variant="heading2xl">{show(`${ctr}%`)}</Text>
                      <Text tone="subdued" variant="bodySm">Click-through rate</Text>
                    </BlockStack>
                  </Card>
                </InlineGrid>
              </Box>
            </Layout.Section>
          </Layout>

          {/* ── MONTHLY LIMIT ── */}
          {stats.usage && (
            <Layout>
              <Layout.Section>
                <Card>
                  <BlockStack gap="300">
                    <InlineStack align="space-between" blockAlign="end">
                      <BlockStack gap="050">
                        <Text variant="headingMd">{stats.usage.trial?.active ? "Impressions this month (free trial)" : "Monthly impressions"}</Text>
                        <Text tone="subdued" variant="bodySm">
                          Resets on {new Date(stats.usage.resets_on).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' })}
                        </Text>
                      </BlockStack>
                      <Text variant="headingLg">
                        {Number(stats.usage.used).toLocaleString('en-IN')} / {stats.usage.limit === null ? "∞" : Number(stats.usage.limit).toLocaleString('en-IN')}
                      </Text>
                    </InlineStack>
                    <ProgressBar progress={Math.min(100, stats.usage.percent)} size="small"
                      tone={stats.usage.percent >= 100 ? "critical" : stats.usage.percent >= 80 ? "highlight" : "primary"} />
                    <Text tone={stats.usage.percent >= 100 ? "critical" : "subdued"} variant="bodySm">
                      {stats.usage.limit === null
                        ? (stats.usage.trial?.active ? `Unlimited until ${new Date(stats.usage.trial.ends_at).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' })}, then the ${stats.usage.plan?.name || "Free"} plan.` : "Unlimited impressions on your plan.")
                        : stats.usage.percent >= 100
                          ? "You have used this month's free impressions. Upgrade to keep sending."
                          : `${Number(stats.usage.remaining).toLocaleString('en-IN')} impressions left this month`}
                    </Text>
                  </BlockStack>
                </Card>
              </Layout.Section>
            </Layout>
          )}

          {/* ── CAMPAIGNS + QUICK ACTIONS ── */}
          <Layout>
            <Layout.Section>
              <Card>
                <BlockStack gap="400">
                  <InlineStack align="space-between">
                    <Text variant="headingMd">Recent Campaigns</Text>
                    <Button variant="plain" onClick={openDashboard}>View All →</Button>
                  </InlineStack>
                  <Divider />
                  {stats.recentCampaigns && stats.recentCampaigns.length > 0 ? (
                    <BlockStack gap="300">
                      {stats.recentCampaigns.map(c => (
                        <div key={c.id}>
                          <InlineStack align="space-between" blockAlign="center">
                            <InlineStack gap="300" blockAlign="center">
                              <div style={{ width: 36, height: 36, background: '#f3f4f6', borderRadius: 8, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                                <Icon source={NotificationIcon} tone="base" />
                              </div>
                              <BlockStack gap="050">
                                <Text fontWeight="bold" variant="bodySm">{c.title}</Text>
                                <Text tone="subdued" variant="bodySm">{new Date(c.created_at).toLocaleDateString('en-IN')} · {c.sent_count || 0} sent</Text>
                              </BlockStack>
                            </InlineStack>
                            <InlineStack gap="200">
                              {c.revenue > 0 && (
                                <Badge tone="success">₹{parseFloat(c.revenue).toFixed(0)}</Badge>
                              )}
                              <div style={{ padding: '4px 10px', background: '#DCFCE7', borderRadius: 6, color: '#166534', fontSize: 12, fontWeight: 'bold' }}>
                                {c.status === 'scheduled' ? '⏳ Scheduled' : '✓ Sent'}
                              </div>
                            </InlineStack>
                          </InlineStack>
                        </div>
                      ))}
                    </BlockStack>
                  ) : (
                    <Box padding="400" background="bg-surface-secondary" borderRadius="200">
                      <BlockStack gap="200">
                        <Text tone="subdued" alignment="center">No campaigns sent yet.</Text>
                        <div style={{ display: 'flex', justifyContent: 'center' }}>
                          <Button onClick={openDashboard}>Create Your First Campaign</Button>
                        </div>
                      </BlockStack>
                    </Box>
                  )}
                </BlockStack>
              </Card>
            </Layout.Section>

            <Layout.Section variant="oneThird">
              <BlockStack gap="400">
                {/* Quick Actions */}
                <Card>
                  <BlockStack gap="300">
                    <Text variant="headingMd">Quick Actions</Text>
                    <Divider />
                    <Button fullWidth onClick={openDashboard} icon={NotificationIcon}>Send Campaign Now</Button>
                    <Button fullWidth onClick={openAutomations} icon={CartAbandonedIcon}>Manage Automations</Button>
                    <Button fullWidth onClick={openThemeEditor} icon={PaintBrushFlatIcon}>Open Theme Editor</Button>
                  </BlockStack>
                </Card>

                {/* Automation Status */}
                <Card>
                  <BlockStack gap="300">
                    <Text variant="headingMd">Automations</Text>
                    <Divider />
                    {automationData ? AUTOMATION_LABELS.map(([key, label]) => {
                      const cfg = autos[key] || {};
                      const state = cfg.needs_review ? "review" : cfg.enabled ? "on" : "off";
                      return (
                        <InlineStack key={key} align="space-between" blockAlign="center">
                          <InlineStack gap="200" blockAlign="center">
                            <div style={{ width: 8, height: 8, borderRadius: '50%', background: state === "on" ? '#22c55e' : state === "review" ? '#f59e0b' : '#d1d5db' }} />
                            <Text variant="bodySm">{label}</Text>
                          </InlineStack>
                          {state === "on" ? <Badge tone="success">On</Badge> : state === "review" ? <Badge tone="warning">Review</Badge> : <Badge>Off</Badge>}
                        </InlineStack>
                      );
                    }) : <Text tone="subdued" variant="bodySm">Could not load automation status.</Text>}
                    {automationData && (
                      <InlineStack align="space-between">
                        <Text variant="bodySm" tone="subdued">Order detection</Text>
                        {health.order_detection ? <Badge tone="success">On</Badge> : <Badge tone="attention">Off</Badge>}
                      </InlineStack>
                    )}
                    <Button variant="plain" onClick={openAutomations}>Manage automations →</Button>
                  </BlockStack>
                </Card>
                {/* Review Collector */}
                <Card background="bg-surface-info-subdued">
                  <BlockStack gap="200">
                    <InlineStack gap="200">
                      <Icon source={StarIcon} tone="warning" />
                      <Text variant="headingSm">Enjoying Retner?</Text>
                    </InlineStack>
                    <Text tone="subdued" variant="bodySm">
                      Your feedback helps us improve! If you like the app, please leave us a 5-star review on the Shopify App Store.
                    </Text>
                    <Button 
                      variant="primary" 
                      fullWidth 
                      onClick={() => window.open('https://apps.shopify.com/retner-smartpush-live/reviews', '_blank')}
                    >
                      Write a Review ⭐
                    </Button>
                  </BlockStack>
                </Card>
              </BlockStack>
            </Layout.Section>
          </Layout>

          {/* ── SUBSCRIBER GROWTH BAR ── */}
          <Layout>
            <Layout.Section>
              <Card>
                <BlockStack gap="400">
                  <InlineStack align="space-between">
                    <Text variant="headingMd">Subscriber Growth</Text>
                    <Badge tone="info">{show(stats.subscribers || 0)} Total</Badge>
                  </InlineStack>
                  <Divider />
                  <BlockStack gap="200">
                    <Text tone="subdued" variant="bodySm">Growth progress toward milestones</Text>
                    <InlineStack align="space-between">
                      <Text variant="bodySm">0</Text>
                      <Text variant="bodySm" fontWeight="bold">{stats.subscribers} subscribers</Text>
                      <Text variant="bodySm">1,000</Text>
                    </InlineStack>
                    <ProgressBar progress={Math.min((stats.subscribers / 1000) * 100, 100)} size="large" tone="primary" />
                    <InlineGrid columns={3} gap="200">
                      <Box padding="200" background="bg-surface-secondary" borderRadius="100">
                        <BlockStack gap="050">
                          <Text variant="bodySm" fontWeight="bold">100</Text>
                          <Text variant="bodySm" tone="subdued">Starter</Text>
                        </BlockStack>
                      </Box>
                      <Box padding="200" background={stats.subscribers >= 500 ? "bg-surface-success" : "bg-surface-secondary"} borderRadius="100">
                        <BlockStack gap="050">
                          <Text variant="bodySm" fontWeight="bold">500</Text>
                          <Text variant="bodySm" tone="subdued">Growth</Text>
                        </BlockStack>
                      </Box>
                      <Box padding="200" background={stats.subscribers >= 1000 ? "bg-surface-success" : "bg-surface-secondary"} borderRadius="100">
                        <BlockStack gap="050">
                          <Text variant="bodySm" fontWeight="bold">1,000</Text>
                          <Text variant="bodySm" tone="subdued">Pro</Text>
                        </BlockStack>
                      </Box>
                    </InlineGrid>
                  </BlockStack>
                </BlockStack>
              </Card>
            </Layout.Section>
          </Layout>

          {/* ── IDEAS FOR YOU ── */}
          {ideas?.items?.length > 0 && (
            <Layout>
              <Layout.Section>
                <Card>
                  <BlockStack gap="300">
                    <BlockStack gap="050">
                      <Text variant="headingMd" as="h3">Ideas for you</Text>
                      <Text tone="subdued" variant="bodySm">{ideas.day !== null && ideas.day <= 3 ? "Your first days: do these in order." : "Fresh every day. Tap one to try it."}</Text>
                    </BlockStack>
                    <InlineGrid columns={{ xs: 1, md: 3 }} gap="400">
                      {ideas.items.map((t) => {
                        const link = ideaLinks[t.id] || {};
                        const label = { onboarding: "Set-up step", template: "Ready template", tip: "Writing tip", feature: "Feature", idea: "Idea", season: "Seasonal", coming_soon: "Coming soon" }[t.kind] || t.kind;
                        return (
                          <Box key={t.id} background={t.kind === "onboarding" ? "bg-surface-info" : "bg-surface-secondary"} padding="300" borderRadius="200">
                            <BlockStack gap="200">
                              <Badge tone={t.kind === "onboarding" ? "info" : t.kind === "template" || t.kind === "season" ? "success" : undefined}>{label}</Badge>
                              <Text fontWeight="semibold">{t.title}</Text>
                              <Text tone="subdued" variant="bodySm">{t.body}</Text>
                              {t.kind === "coming_soon" ? (
                                <Button size="slim" disabled={!!wanted[t.id]} onClick={() => { setWanted((w) => ({ ...w, [t.id]: true })); tipEvent(t.id, "wanted"); }}>{wanted[t.id] ? "Noted, thanks" : t.cta_label || "I want this"}</Button>
                              ) : t.cta_label && link.href ? (
                                <Button size="slim" variant={t.kind === "onboarding" ? "primary" : "secondary"} url={link.href} external={link.external} onClick={() => tipEvent(t.id, "clicked")}>{t.cta_label}</Button>
                              ) : null}
                            </BlockStack>
                          </Box>
                        );
                      })}
                    </InlineGrid>
                  </BlockStack>
                </Card>
              </Layout.Section>
            </Layout>
          )}

          {/* ── GUIDED TOUR ── */}
          <Layout>
            <Layout.Section>
              <Card>
                <InlineStack align="space-between" blockAlign="center" gap="300">
                  <BlockStack gap="100">
                    <Text variant="headingMd" as="h3">Take the guided tour</Text>
                    <Text tone="subdued">A next-by-next walkthrough of every feature inside the full dashboard: campaigns, images, audiences, automations, segments, analytics and plans.</Text>
                  </BlockStack>
                  <Button variant="primary" onClick={() => window.open(tourUrl, "_blank")}>Start the tour ↗</Button>
                </InlineStack>
              </Card>
            </Layout.Section>
          </Layout>

          {/* ── TIP (only when cart recovery is off) ── */}
          {automationData && !autos.abandoned_cart?.enabled && (
            <Banner tone="info">
              <p>
                <b>Tip:</b> Turn on <b>Cart recovery</b> to remind subscribers about items they left in their cart.
                {" "}<Button variant="plain" onClick={openAutomations}>Set it up →</Button>
              </p>
            </Banner>
          )}
        </BlockStack>
      </Page>
    );
  }

  // ── ONBOARDING WIZARD ──
  const steps = [
    { title: "Welcome", icon: StarIcon },
    { title: "Theme embed", icon: StoreIcon },
    { title: "Branding", icon: PaintBrushFlatIcon },
    { title: "Subscribe prompt", icon: NotificationIcon },
    { title: "Done", icon: CheckIcon },
  ];

  const renderStepContent = () => {
    switch (currentStep) {
      case 0:
        return (
          <BlockStack gap="600">
            <InlineGrid columns={{ xs: 1, md: ["twoThirds", "oneThird"] }} gap="600" alignItems="center">
              <BlockStack gap="400">
                <Badge tone="info">Web push for {storeName || "your store"}</Badge>
                <Text as="h1" variant="heading2xl">Reach shoppers on their phone and desktop, without an email or phone number</Text>
                <Text variant="bodyLg" tone="subdued">Visitors subscribe in one tap. You send offers, back-in-stock alerts and cart reminders that pop up on their screen, even when your store is closed in their browser.</Text>
                <SetupTime />
                <InlineStack gap="300">
                  <Button variant="primary" size="large" onClick={handleNext} icon={ArrowRightIcon}>Let's get started</Button>
                </InlineStack>
              </BlockStack>
              <PhoneNotification storeName={storeName || "Your store"} logo={logoUrl} />
            </InlineGrid>
            <ValueProps />
          </BlockStack>
        );
      case 1: {
        const live = storefront?.known && storefront.live;
        const checking = revalidator.state === "loading";
        return (
          <BlockStack gap="600">
            <BlockStack gap="200"><Text as="h2" variant="headingLg">Step 1 · Turn Retner on in your theme</Text><Text as="p" tone="subdued">Shoppers only see the subscribe prompt once the app embed is on. This takes one click in the theme editor.</Text></BlockStack>
            {live ? (
              <Banner tone="success" title="You have added it. Retner is on your storefront.">
                <p>{storefront?.embedInTheme ? "The app embed is switched on in your live theme." : "We have seen the app embed load on your store."} Click Continue.</p>
              </Banner>
            ) : storefront?.passwordProtected ? (
              <Banner tone="warning" title="Your online store is password-protected, so we cannot see the embed yet"
                action={{ content: "Open the store with the password", url: `https://${shopDomain}/`, external: true }}>
                <p>Even with the embed switched on, visitors land on the password page where app embeds do not run. After you switch it on and save, open your store once and enter the storefront password (Online Store → Preferences), then click <b>Check again</b>. Removing the password also works.</p>
              </Banner>
            ) : (
              <Banner tone={storefront?.known ? "warning" : "info"} title={storefront?.known ? "Not added yet" : "Waiting for your storefront"}>
                <p>Open the theme editor, switch on <b>Retner SmartPush</b> under <b>App embeds</b>, click <b>Save</b>, then press <b>Check again</b> here.</p>
              </Banner>
            )}
            <Card>
              <InlineGrid columns={{ xs: 1, md: 2 }} gap="500" alignItems="center">
                <BlockStack gap="400">
                  <InlineStack align="start" gap="400" blockAlign="center">
                    <div style={{ padding: '10px', background: '#eef2ff', borderRadius: '10px', color: '#4f46e5' }}><Icon source={StoreIcon} tone="inherit" /></div>
                    <BlockStack gap="100"><Text variant="headingSm">Theme editor → App embeds → Retner SmartPush → Save</Text><Text variant="bodySm" tone="subdued">The editor opens with the embed already selected. Nothing else changes in your theme.</Text></BlockStack>
                  </InlineStack>
                  <InlineStack gap="200">
                    <Button variant="primary" onClick={openThemeEditor}>Open theme editor ↗</Button>
                    <Button onClick={() => revalidator.revalidate()} loading={checking}>{checking ? "Checking…" : "Check again"}</Button>
                  </InlineStack>
                  <Text tone="subdued" variant="bodySm">After you save, come back and press Check again. We read your storefront and confirm it in a few seconds.</Text>
                </BlockStack>
                <ThemeToggleMock />
              </InlineGrid>
            </Card>
            <InlineStack align="space-between"><Button onClick={handleBack} icon={ChevronLeftIcon}>Back</Button><Button onClick={() => { setDone((d) => ({ ...d, 1: !!live })); handleNext(); }} variant="primary">{live ? "Continue →" : "Continue anyway →"}</Button></InlineStack>
          </BlockStack>
        );
      }
      case 2:
        return (
          <BlockStack gap="600">
            <BlockStack gap="200"><Text as="h2" variant="headingLg">Step 2 · Your branding</Text><Text as="p" tone="subdued">The name and logo appear on every notification; the email is the sender contact for push services. Saved when you continue.</Text></BlockStack>
            {result?.step === "branding" && result.ok === false && <Banner tone="critical">{result.message}</Banner>}
            <InlineGrid columns={{ xs: 1, md: ["twoThirds", "oneThird"] }} gap="500" alignItems="start">
              <Card>
                <BlockStack gap="400">
                  <TextField label="Store name" value={storeName} onChange={setStoreName} autoComplete="off" maxLength={100} placeholder="e.g. 2X Nutrition" helpText="Shown as the notification title's sender." />
                  <ImagePicker label="Store logo (notification icon)" value={logoUrl} onChange={setLogoUrl} library={wizard?.library || []} onUpload={uploadLogo} uploading={busyAction === "upload_logo"} hint="JPG, PNG or WebP · up to 2 MB · square works best" />
                  {logoUrl && wizard?.logoUrl === logoUrl && <Text tone="subdued" variant="bodySm">Logo taken from your store. Replace it above if you want a different one.</Text>}
                  <TextField label="Contact email" type="email" value={storeEmail} onChange={setStoreEmail} autoComplete="email" placeholder="you@yourstore.com" helpText="Taken from your Shopify store; change it if notifications should use another address." />
                </BlockStack>
              </Card>
              <Card>
                <BlockStack gap="300">
                  <Text variant="headingSm" as="h3">Live preview</Text>
                  <PhoneNotification storeName={storeName || "Your store"} logo={logoUrl} />
                  <Text tone="subdued" variant="bodySm" alignment="center">This is how a notification from you looks on a phone.</Text>
                </BlockStack>
              </Card>
            </InlineGrid>
            <InlineStack align="space-between"><Button onClick={handleBack} icon={ChevronLeftIcon}>Back</Button><Button onClick={saveBranding} variant="primary" loading={busyAction === "save_branding"} disabled={!storeName.trim()}>Save &amp; continue →</Button></InlineStack>
          </BlockStack>
        );
      case 3:
        return (
          <BlockStack gap="600">
            <BlockStack gap="200"><Text as="h2" variant="headingLg">Step 3 · The subscribe prompt</Text><Text as="p" tone="subdued">This is what visitors see. Retner's own popup explains the value first; the browser's permission prompt follows when they click Allow.</Text></BlockStack>
            {result?.step === "optin" && result.ok === false && <Banner tone="critical">{result.message}</Banner>}
            <Card>
              <BlockStack gap="400">
                {directPrompt ? (
                  <BrowserFrame url={shopDomain.replace(".myshopify.com", ".com")} height={240}><BrowserPromptPreview domain={shopDomain} /></BrowserFrame>
                ) : wizard?.popup ? (
                  <PopupPreview settings={{ ...wizard.popup, logo_url: wizard.popup.logo_url || logoUrl }} storeName={storeName || "Your store"} storeLogo={logoUrl} url={shopDomain.replace(".myshopify.com", ".com")} height={260} />
                ) : (
                  <BrowserFrame url={shopDomain.replace(".myshopify.com", ".com")} height={240}><BrowserPromptPreview domain={shopDomain} /></BrowserFrame>
                )}
                <InlineStack align="space-between" blockAlign="center" gap="300">
                  <Text tone="subdued" variant="bodySm">{wizard?.popupSaved ? "This is the design you chose in Popups." : "This is the default design. Pick one of 8 ready designs or change colours and text any time."}</Text>
                  <Button url="/app/popups">{wizard?.popupSaved ? "Change design" : "Choose a design"}</Button>
                </InlineStack>
                <InlineGrid columns={{ xs: 1, md: 2 }} gap="300">
                  <Box background={!directPrompt ? "bg-surface-info" : "bg-surface-secondary"} padding="300" borderRadius="300">
                    <BlockStack gap="100"><InlineStack gap="200" blockAlign="center"><Badge tone="success">Recommended</Badge><Text fontWeight="semibold">Retner popup first</Text></InlineStack><Text tone="subdued" variant="bodySm">Explains the value with your name and logo, then the browser asks for permission. Typically 2–3× more subscribers.</Text></BlockStack>
                  </Box>
                  <Box background={directPrompt ? "bg-surface-info" : "bg-surface-secondary"} padding="300" borderRadius="300">
                    <BlockStack gap="100"><Text fontWeight="semibold">Browser prompt only</Text><Text tone="subdued" variant="bodySm">Skips the popup and asks straight away. Faster, but visitors see it with no context.</Text></BlockStack>
                  </Box>
                </InlineGrid>
                <Checkbox label="Skip Retner's popup and show the browser's permission prompt straight away" checked={directPrompt} onChange={setDirectPrompt} />
              </BlockStack>
            </Card>
            <InlineStack align="space-between"><Button onClick={handleBack} icon={ChevronLeftIcon}>Back</Button><Button onClick={saveOptin} variant="primary" loading={busyAction === "save_optin"}>Save &amp; continue →</Button></InlineStack>
          </BlockStack>
        );
      case 4: {
        const live = storefront?.known && storefront.live;
        const rows = [
          ["App embed on your storefront", live, live ? "Live" : storefront?.passwordProtected ? "Not verified · store is password-protected" : "Not seen yet · turn it on in the theme editor"],
          ["Store name", !!storeName.trim(), storeName || "Not set"],
          ["Logo", !!logoUrl, logoUrl ? "Set" : "Default icon will be used"],
          ["Contact email", !!storeEmail, storeEmail || "Optional"],
          ["Subscribe prompt", true, directPrompt ? "Browser prompt only" : "Retner popup, then browser prompt"],
        ];
        return (
          <BlockStack gap="600" align="center">
            <DoneArt />
            <BlockStack gap="200" align="center">
              <Text as="h1" variant="headingXl">Setup complete</Text>
              <Text variant="bodyLg" tone="subdued" alignment="center">Here is what you set up. Anything can be changed later in Settings.</Text>
            </BlockStack>
            <Box width="100%" maxWidth="560px">
              <Card>
                <BlockStack gap="300">
                  {rows.map(([label, ok, value]) => (
                    <InlineStack key={label} align="space-between" blockAlign="center" gap="300">
                      <InlineStack gap="200" blockAlign="center"><Badge tone={ok ? "success" : "attention"}>{ok ? "✓" : "!"}</Badge><Text fontWeight="medium">{label}</Text></InlineStack>
                      <Text tone="subdued" variant="bodySm" truncate>{value}</Text>
                    </InlineStack>
                  ))}
                </BlockStack>
              </Card>
            </Box>
            <InlineStack gap="300">
              <Button onClick={handleBack} icon={ChevronLeftIcon}>Back</Button>
              <Button variant="primary" size="large" loading={busyAction === "complete_setup"} onClick={() => { completeSetup(); }}>Finish &amp; go to dashboard</Button>
            </InlineStack>
            <Text variant="bodySm" tone="subdued">Next: a guided tour walks you through campaigns, automations and segments.</Text>
          </BlockStack>
        );
      }
      default: return null;
    }
  };

  return (
    <Page>
      <BlockStack gap="500">
        <Box paddingBlockEnd="400">
          <BlockStack gap="400">
            <InlineStack align="space-between">
              <Text variant="headingMd">Setup Guide</Text>
              <Text tone="subdued">Step {currentStep + 1} of 5</Text>
            </InlineStack>
            <ProgressBar progress={((currentStep + 1) / 5) * 100} size="small" tone="primary" />
            <div style={{ marginTop: '20px', overflowX: 'auto' }}>
              <InlineStack gap="400" wrap={false} align="center">
                {steps.map((s, index) => {
                  const isActive = index === currentStep;
                  const isCompleted = index < currentStep || !!done[index];
                  return (
                    <div key={index} style={{ display: 'flex', alignItems: 'center', opacity: isActive || isCompleted ? 1 : 0.5 }}>
                      <div style={{
                        width: 30, height: 30, borderRadius: '50%',
                        background: isActive ? 'var(--p-action-primary)' : (isCompleted ? '#DCFCE7' : '#E3E3E3'),
                        color: isActive ? 'white' : (isCompleted ? '#166534' : '#888'),
                        display: 'flex', alignItems: 'center', justifyContent: 'center', marginRight: 8
                      }}>
                        {isCompleted ? <Icon source={CheckIcon} tone="inherit" /> : index + 1}
                      </div>
                      <Text variant="bodySm" fontWeight={isActive ? 'bold' : 'regular'}>{s.title}</Text>
                      {index < steps.length - 1 && <div style={{ width: 40, height: 2, background: '#E3E3E3', margin: '0 10px' }} />}
                    </div>
                  )
                })}
              </InlineStack>
            </div>
          </BlockStack>
        </Box>
        <Divider />
        <Box paddingBlockStart="800">
          <Layout><Layout.Section>{renderStepContent()}</Layout.Section></Layout>
        </Box>
      </BlockStack>
    </Page>
  );
}
