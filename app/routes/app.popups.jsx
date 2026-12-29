// Popups tab: the Subscribe popup (notification permission), the Lead popup
// (phone/email, v3: glass designs with a spin wheel or scratch card, consent
// templates, rewards) and the shared Brand kit + offer icon. Saved to the
// backend (stores.popup_settings v3) and served to the storefront.
import { useEffect, useState } from "react";
import { json } from "@remix-run/node";
import { useActionData, useLoaderData, useNavigation, useSubmit } from "@remix-run/react";
import {
  Page, Layout, Card, Text, BlockStack, InlineStack, InlineGrid, Box, Badge, Button, Banner, TextField, Checkbox, RangeSlider, Select, ButtonGroup, Divider, Tabs,
} from "@shopify/polaris";
import { authenticate } from "../shopify.server";
import { backendFetch, backendUpload, dashboardUrl } from "../backend.server";
import PopupPreview, { PopupMarkup, popupCss } from "../components/PopupPreview";
import ImagePicker, { IMAGE_TYPES, MAX_UPLOAD } from "../components/ImagePicker";
import { DISCOUNT_SCOPES, syncPendingRewards } from "../rewards.server";

async function discountsGranted(scopes) {
  try { const s = await scopes.query(); return DISCOUNT_SCOPES.every((x) => s.granted.includes(x)); } catch { return false; }
}

export const loader = async ({ request }) => {
  const { session, admin, scopes } = await authenticate.admin(request);
  const [res, media, shopRes, pending, granted] = await Promise.all([
    backendFetch(session.shop, "/my-store/popup"),
    backendFetch(session.shop, "/my-store/media?limit=60"),
    admin.graphql(`{ shop { name } }`).then((r) => r.json()).catch(() => null),
    backendFetch(session.shop, "/my-store/rewards/pending?limit=200").catch(() => ({ ok: false, data: {} })),
    discountsGranted(scopes),
  ]);
  return json({
    data: res.ok && res.data.success ? res.data : null,
    library: media.ok && media.data.success ? media.data.images : [],
    storeName: shopRes?.data?.shop?.name || session.shop.split(".")[0],
    shopDomain: session.shop,
    pendingRewards: pending.ok && pending.data.success ? (pending.data.rewards || []).length : 0,
    discountsGranted: granted,
    // Smart popups (one popup per hesitation) are set up in the dashboard; here only their state.
    smart: res.ok && res.data.success && res.data.smart
      ? { enabled: !!res.data.smart.enabled, on: Object.values(res.data.smart.rules || {}).filter((r) => r.enabled).length, total: Object.keys(res.data.smart.rules || {}).length }
      : null,
    smartUrl: dashboardUrl(session.shop, "smartpopups"),
    error: res.ok && res.data.success ? null : "Could not load the popup designs. Please refresh.",
  });
};

export const action = async ({ request }) => {
  const { session, admin, scopes } = await authenticate.admin(request);
  const form = await request.formData();
  const type = String(form.get("actionType") || "save");
  if (type === "upload_logo") {
    const file = form.get("file");
    if (!file || typeof file.arrayBuffer !== "function") return json({ ok: false, message: "No image received." });
    if (!IMAGE_TYPES.includes(file.type)) return json({ ok: false, message: "Only JPG, PNG and WebP images are supported." });
    if (file.size > MAX_UPLOAD) return json({ ok: false, message: "Image is too large. The maximum is 2 MB." });
    const r = await backendUpload(session.shop, Buffer.from(await file.arrayBuffer()), file.type, String(form.get("purpose") || "logo"));
    if (!r.ok || !r.data.success) return json({ ok: false, message: r.data.error || "Upload failed." });
    return json({ ok: true, uploadedUrl: r.data.url, kind: String(form.get("kind") || "push"), field: String(form.get("field") || "logo_url") });
  }
  if (type === "grant_discounts") {
    // Sends the merchant to Shopify's permission screen if not granted yet, then creates the waiting codes.
    await scopes.request(DISCOUNT_SCOPES);
    const s = await syncPendingRewards(session.shop, { admin, limit: 200 }).catch((e) => ({ errors: [e.message], needsScope: false, synced: 0, pending: 0 }));
    if (s.needsScope) return json({ ok: false, message: "Shopify did not grant permission to create discount codes yet. Please try again." });
    return json({ ok: true, message: `Discount codes are on.${s.pending ? ` ${s.synced} of ${s.pending} waiting code${s.pending === 1 ? "" : "s"} created in Shopify.` : ""}`, synced: true });
  }
  if (type === "sync_rewards") {
    const s = await syncPendingRewards(session.shop, { admin, limit: 200 }).catch((e) => ({ errors: [e.message], needsScope: false, synced: 0, failed: 1, pending: 0 }));
    if (s.needsScope) return json({ ok: false, message: "Shopify has not allowed this app to create discount codes. Click “Allow discount codes” first." });
    return json({ ok: !s.failed, message: s.pending ? `${s.synced} code${s.synced === 1 ? "" : "s"} created in Shopify${s.failed ? `, ${s.failed} failed: ${s.errors.slice(0, 2).join("; ")}` : ""}.` : "No codes were waiting.", synced: true });
  }
  const kind = ["push", "lead", "brand", "icon"].includes(String(form.get("kind"))) ? String(form.get("kind")) : "push";
  let body;
  if (type === "apply_preset") { body = { apply_preset: { kind, key: String(form.get("preset") || "") } }; if (kind === "lead") body.lead = { enabled: String(form.get("lead_unlocked") || "") !== "0" }; }
  else { let settings = {}; try { settings = JSON.parse(String(form.get("settings") || "{}")); } catch { settings = {}; } body = { [kind]: settings }; }
  const r = await backendFetch(session.shop, "/my-store/popup", { method: "POST", body });
  if (!r.ok || !r.data.success) return json({ ok: false, message: r.data.error || "Could not save." });
  return json({ ok: true, push: r.data.push, lead: r.data.lead, brand: r.data.brand, icon: r.data.icon, kind, message: type === "apply_preset" ? (kind === "lead" && body.lead && !body.lead.enabled ? "Design saved. The lead popup goes live once you are on Growth or above." : `Design applied${kind === "lead" ? " and the lead popup is on" : ""}. Live on your storefront within 5 minutes.`) : "Saved. Shoppers see the change within 5 minutes." });
};

const KINDS = [{ id: "push", content: "Subscribe popup" }, { id: "lead", content: "Lead popup" }, { id: "brand", content: "Brand kit & icon" }];
const REWARD_TYPES = [{ label: "Percentage off", value: "percent" }, { label: "Fixed amount off", value: "fixed" }, { label: "Free shipping", value: "free_shipping" }, { label: "Free gift (you add it by hand)", value: "gift" }, { label: "No reward", value: "none" }];
const PRIZE_TYPES = REWARD_TYPES.filter((t) => t.value !== "none");
const TRIGGER_LABEL = { after_push: "after the subscribe step", timer: "after page load", second_page: "on the 2nd page", exit_intent: "on exit intent", icon_only: "from the offer icon only" };

export default function PopupsPage() {
  const { data, library, storeName, shopDomain, pendingRewards, discountsGranted: grantedAtLoad, smart, smartUrl, error } = useLoaderData();
  const result = useActionData();
  const submit = useSubmit();
  const navigation = useNavigation();
  const busy = navigation.state !== "idle";
  const busyType = busy ? navigation.formData?.get("actionType") : null;

  const [kindIdx, setKindIdx] = useState(0);
  const kind = KINDS[kindIdx].id;
  const [all, setAll] = useState({ push: data?.push || null, lead: data?.lead || null, brand: data?.brand || null, icon: data?.icon || null });
  const s = kind === "brand" ? all.brand : all[kind];
  const [dirty, setDirty] = useState(false);
  const [mobile, setMobile] = useState(false);
  useEffect(() => { if (result?.push) { setAll({ push: result.push, lead: result.lead, brand: result.brand, icon: result.icon }); setDirty(false); } }, [result]);
  useEffect(() => { if (result?.uploadedUrl) { const k = result.kind || "push"; const f = result.field || "logo_url"; setAll((v) => ({ ...v, [k]: { ...v[k], [f]: result.uploadedUrl } })); setDirty(true); } }, [result]);

  const setIn = (k) => (key, v) => { setAll((cur) => ({ ...cur, [k]: { ...cur[k], [key]: v } })); setDirty(true); };
  const set = setIn(kind === "brand" ? "brand" : kind);
  const setIcon = setIn("icon");
  const leadLocked = kind === "lead" && data?.lead_popup_unlocked === false;
  const applyPreset = (key) => submit({ actionType: "apply_preset", kind, preset: key, lead_unlocked: leadLocked ? "0" : "1" }, { method: "POST" });
  const save = () => {
    if (kind === "brand") { submit({ actionType: "save", kind: "brand", settings: JSON.stringify(all.brand) }, { method: "POST" }); return; }
    submit({ actionType: "save", kind, settings: JSON.stringify(s) }, { method: "POST" });
  };
  const saveIcon = () => submit({ actionType: "save", kind: "icon", settings: JSON.stringify(all.icon) }, { method: "POST" });
  const upload = (k, field, purpose) => (file) => { const d = new FormData(); d.append("actionType", "upload_logo"); d.append("kind", k); d.append("field", field); d.append("purpose", purpose); d.append("file", file); submit(d, { method: "POST", encType: "multipart/form-data" }); };
  const presets = data?.presets?.[kind] || [];
  const css = popupCss(".rp-mini");
  const p = all.push, l = all.lead, b = all.brand, ic = all.icon;
  const templates = data?.consent_templates || {};
  const granted = grantedAtLoad || !!result?.synced;
  const colorRow = s && kind !== "brand" ? (
    <InlineGrid columns={3} gap="200">
      {[["Brand colour", "accent"], ["Background", "bg"], ["Text", "text"]].map(([label, key]) => (
        <BlockStack key={key} gap="100">
          <Text variant="bodySm">{label}</Text>
          <InlineStack gap="200" blockAlign="center">
            <input type="color" value={s[key]} onChange={(e) => set(key, e.target.value)} style={{ width: 36, height: 30, border: "1px solid #d1d5db", borderRadius: 6, padding: 0, background: "none" }} aria-label={label} />
            <Text variant="bodySm" tone="subdued">{s[key]}</Text>
          </InlineStack>
        </BlockStack>
      ))}
    </InlineGrid>
  ) : null;
  const colorField = (label, value, onChange) => (
    <BlockStack gap="100">
      <Text variant="bodySm">{label}</Text>
      <InlineStack gap="200" blockAlign="center">
        <input type="color" value={value || "#111111"} onChange={(e) => onChange(e.target.value)} style={{ width: 36, height: 30, border: "1px solid #d1d5db", borderRadius: 6, padding: 0, background: "none" }} aria-label={label} />
        <Text variant="bodySm" tone="subdued">{value}</Text>
      </InlineStack>
    </BlockStack>
  );

  // Wheel prizes: 2–8 slices, odds are relative weights (chosen on the server).
  const prizes = Array.isArray(l?.prizes) ? l.prizes : [];
  const setPrize = (i, key, v) => set("prizes", prizes.map((pr, j) => (j === i ? { ...pr, [key]: v } : pr)));
  const addPrize = () => set("prizes", [...prizes, { label: "5% OFF", type: "percent", value: 5, weight: 10 }]);
  const removePrize = (i) => set("prizes", prizes.filter((_, j) => j !== i));
  const totalWeight = prizes.reduce((a, pr) => a + (Number(pr.weight) || 0), 0) || 1;

  const consentTemplate = l?.consent_template || "custom";
  const pickTemplate = (key) => {
    if (key === "custom") { set("consent_template", "custom"); return; }
    setAll((cur) => ({ ...cur, lead: { ...cur.lead, consent_template: key, consent_text: templates[key]?.text || cur.lead.consent_text } })); setDirty(true);
  };

  const previewHeight = kind === "lead" ? (l?.layout === "glass" ? (l?.game === "spin" ? 560 : 500) : l?.layout === "sheet" ? 440 : 360) : 360;
  const previewSettings = kind === "brand" ? (l?.layout === "glass" ? l : p) : s;
  const previewKind = kind === "brand" ? (l?.layout === "glass" ? "lead" : "push") : kind;

  return (
    <Page
      title="Popups"
      subtitle="Subscribe asks for notification permission; Lead asks for a phone or email, with an optional spin wheel or scratch card. The brand kit styles both."
      backAction={{ content: "Dashboard", url: "/app" }}
      primaryAction={{ content: dirty ? "Save changes" : "Saved", onAction: save, loading: busyType === "save", disabled: !s || !dirty }}
    >
      <Layout>
        <Layout.Section>
          <BlockStack gap="300">
            {error && <Banner tone="critical">{error}</Banner>}
            {result?.message && <Banner tone={result.ok ? "success" : "warning"}>{result.message}</Banner>}
            {l?.consent_needs_review && (
              <Banner tone="warning" title="Check your consent line">
                <p>Pick a wording that names WhatsApp, SMS or email (Lead popup → Consent) so you can message these numbers. Your current custom line is treated as WhatsApp + SMS.</p>
              </Banner>
            )}
            {l?.reward_mode === "unique" && !granted && (
              <Banner tone="warning" title="Unique coupon codes need one permission">
                <p>Each shopper gets a single-use code. The app creates it as a Shopify discount, which needs the “write discounts” permission once.{pendingRewards ? ` ${pendingRewards} code${pendingRewards === 1 ? " is" : "s are"} waiting.` : ""}</p>
                <Box paddingBlockStart="200"><Button variant="primary" loading={busyType === "grant_discounts"} onClick={() => submit({ actionType: "grant_discounts" }, { method: "POST" })}>Allow discount codes</Button></Box>
              </Banner>
            )}
            {l?.reward_mode === "unique" && granted && pendingRewards > 0 && !result?.synced && (
              <Banner tone="info" title={`${pendingRewards} coupon code${pendingRewards === 1 ? "" : "s"} waiting to be created in Shopify`}>
                <p>They are created automatically within minutes; you can also do it now.</p>
                <Box paddingBlockStart="200"><Button loading={busyType === "sync_rewards"} onClick={() => submit({ actionType: "sync_rewards" }, { method: "POST" })}>Create them now</Button></Box>
              </Banner>
            )}
            {p && l && (
              <Card>
                <InlineStack gap="300" blockAlign="center" wrap>
                  <Badge tone={p.enabled ? "info" : undefined}>{`Subscribe popup · ${p.enabled ? `${p.delay}s after page load${p.hide_mobile ? ", desktop only" : ""}` : "off"}`}</Badge>
                  <Text tone="subdued">→</Text>
                  <Badge tone={l.enabled ? "info" : undefined}>{`Lead popup · ${l.enabled ? `${l.layout === "glass" ? { form: "glass", spin: "spin the wheel", scratch: "scratch card" }[l.game] || "glass" : l.layout} · ${TRIGGER_LABEL[l.trigger] || l.trigger}` : "off"}`}</Badge>
                  {ic?.enabled ? <Badge>Offer icon on</Badge> : null}
                  <Text tone="subdued" variant="bodySm">{!p.enabled && !l.enabled ? "Both are off: shoppers see nothing." : "Never both at once. Each remembers its own answer."}</Text>
                </InlineStack>
              </Card>
            )}
            {smart && (
              <Card>
                <InlineStack gap="300" blockAlign="center" align="space-between" wrap>
                  <BlockStack gap="100">
                    <InlineStack gap="200" blockAlign="center">
                      <Text as="h2" variant="headingSm">Smart popups</Text>
                      <Badge tone={smart.enabled && smart.on ? "success" : undefined}>{smart.enabled && smart.on ? `${smart.on} of ${smart.total} on` : "Off"}</Badge>
                    </InlineStack>
                    <Text tone="subdued" variant="bodySm">One small popup for what holds a shopper back (delivery, trust, discount, sold out, leaving with a cart), shown the moment it is noticed.</Text>
                  </BlockStack>
                  <Button onClick={() => window.open(smartUrl, "_blank")}>Set up in dashboard</Button>
                </InlineStack>
              </Card>
            )}
            {data && !data.saved && !result?.push && (
              <Banner tone="info" title="You have not chosen a design yet">
                <p>Your storefront shows the default corner card from the theme editor. Pick any design below; it replaces the theme-editor settings and you can change everything here from now on.</p>
              </Banner>
            )}
            <Tabs tabs={KINDS} selected={kindIdx} onSelect={(i) => { if (dirty && !window.confirm("Unsaved changes on this tab. Switch anyway?")) return; setKindIdx(i); setDirty(false); }} />
          </BlockStack>
        </Layout.Section>

        {kind !== "brand" && (
          <Layout.Section>
            <BlockStack gap="300">
              <Text variant="headingMd" as="h2">{kind === "lead" ? "Lead popup designs" : "Subscribe popup designs"}</Text>
              <style>{css}</style>
              <InlineGrid columns={{ xs: 1, sm: 2, lg: 4 }} gap="400">
                {presets.map((pr) => {
                  const current = s?.preset === pr.key;
                  const glass = kind === "lead" && pr.settings.layout === "glass";
                  return (
                    <Card key={pr.key} padding="300">
                      <BlockStack gap="200">
                        <div className="rp-mini" style={{ position: "relative", height: glass ? 190 : 150, borderRadius: 10, overflow: "hidden", background: "linear-gradient(180deg,#fafafa,#eceff3)" }}>
                          <div style={{ position: "absolute", inset: 0, transform: glass ? "scale(.5)" : "scale(.62)", transformOrigin: "top left", width: glass ? "200%" : "161%", height: glass ? "200%" : "161%" }}>
                            <PopupMarkup s={pr.settings} kind={kind} storeName={storeName} storeLogo={data?.store_logo} brand={b} />
                          </div>
                        </div>
                        <InlineStack align="space-between" blockAlign="center"><Text fontWeight="semibold">{pr.name}</Text>{current ? <Badge tone="success">In use</Badge> : <Badge tone={glass ? "attention" : undefined}>{glass ? "new" : pr.settings.layout}</Badge>}</InlineStack>
                        <Text tone="subdued" variant="bodySm">{pr.blurb}</Text>
                        <Button fullWidth variant={current ? "secondary" : "primary"} disabled={current} loading={busyType === "apply_preset" && navigation.formData?.get("preset") === pr.key} onClick={() => applyPreset(pr.key)}>{current ? "Current design" : "Use this design"}</Button>
                      </BlockStack>
                    </Card>
                  );
                })}
              </InlineGrid>
            </BlockStack>
          </Layout.Section>
        )}

        {s && (
          <Layout.Section>
            <InlineGrid columns={{ xs: 1, lg: ["oneHalf", "oneHalf"] }} gap="400" alignItems="start">
              {kind === "brand" ? (
                <BlockStack gap="400">
                  <Card>
                    <BlockStack gap="400">
                      <Text variant="headingMd" as="h2">Brand kit</Text>
                      <Text tone="subdued">Used by the glass lead designs and as the fallback logo for every popup.</Text>
                      <ImagePicker label="Brand logo" value={b.logo_url} onChange={(v) => set("logo_url", v)} library={library} onUpload={upload("brand", "logo_url", "logo")} uploading={busyType === "upload_logo" && navigation.formData?.get("field") === "logo_url"} hint="Empty = your store logo from Settings" />
                      {colorField("Brand colour", b.accent, (v) => set("accent", v))}
                      <Select label="Font" options={[{ label: "Inter (clean, modern)", value: "inter" }, { label: "My store's font", value: "store" }]} value={b.font || "inter"} onChange={(v) => set("font", v)} />
                      <Select label="Background behind glass designs" options={[{ label: "Blur my store page", value: "glass" }, { label: "Solid brand colour", value: "solid" }, { label: "An image", value: "image" }]} value={b.bg_style || "glass"} onChange={(v) => set("bg_style", v)} />
                      {b.bg_style === "image" && <ImagePicker label="Background image" value={b.bg_image_url} onChange={(v) => set("bg_image_url", v)} library={library} onUpload={upload("brand", "bg_image_url", "popup")} uploading={busyType === "upload_logo" && navigation.formData?.get("field") === "bg_image_url"} hint="A wide photo works best (1600 × 900 or larger)" />}
                      <Button variant="primary" onClick={save} loading={busyType === "save" && navigation.formData?.get("kind") === "brand"} disabled={!dirty} fullWidth>Save brand kit</Button>
                    </BlockStack>
                  </Card>
                  {ic && (
                    <Card>
                      <BlockStack gap="400">
                        <Text variant="headingMd" as="h2">Offer icon</Text>
                        <Text tone="subdued">A small round button on the storefront that reopens the lead popup after it was closed, or is the only way in when the trigger is “from the offer icon only”.</Text>
                        <Checkbox label="Show the offer icon" checked={!!ic.enabled} onChange={(v) => setIcon("enabled", v)} />
                        <Select label="Placement" options={[{ label: "Bottom right, where the popup was", value: "replace" }, { label: "Bottom right, beside the subscribe popup", value: "beside" }, { label: "Floating bottom left", value: "floating" }]} value={ic.placement || "replace"} onChange={(v) => setIcon("placement", v)} />
                        {colorField("Icon colour", ic.color, (v) => setIcon("color", v))}
                        <TextField label="Tooltip" value={ic.tooltip || ""} onChange={(v) => setIcon("tooltip", v)} maxLength={40} autoComplete="off" helpText="Shown once next to the icon, then again after the days below." />
                        <RangeSlider label={`Show the tooltip again after · ${ic.tooltip_days} day${ic.tooltip_days === 1 ? "" : "s"}`} min={1} max={60} value={ic.tooltip_days || 7} onChange={(v) => setIcon("tooltip_days", v)} />
                        <Button onClick={saveIcon} loading={busyType === "save" && navigation.formData?.get("kind") === "icon"} disabled={!dirty} fullWidth>Save icon</Button>
                      </BlockStack>
                    </Card>
                  )}
                </BlockStack>
              ) : (
              <Card>
                <BlockStack gap="400">
                  <Text variant="headingMd" as="h2">{kind === "lead" ? "Lead popup" : "Subscribe popup"}</Text>
                  {kind === "lead" && data?.lead_popup_unlocked === false ? (
                    <Banner tone="info" title="The lead popup is part of Growth ($29/month)">
                      <p>Design it here and preview every layout. It goes live on your storefront, and the phone numbers and emails it collects land in Contacts, once you are on Growth or above.</p>
                      <Box paddingBlockStart="200"><Button url="/app/plan" variant="primary">See plans</Button></Box>
                    </Banner>
                  ) : (
                    <Checkbox label={kind === "lead" ? "Show the lead popup" : "Show the subscribe popup"} checked={!!s.enabled} onChange={(v) => set("enabled", v)} />
                  )}
                  {kind === "lead" && (
                    <>
                      <Divider /><Text variant="headingSm" as="h3">When</Text>
                      <Select label="Trigger" options={[{ label: "After the subscribe step", value: "after_push" }, { label: "On its own timer (after page load)", value: "timer" }, { label: "On the 2nd page of the visit", value: "second_page" }, { label: "Exit intent (pointer leaves the page)", value: "exit_intent" }, { label: "Only when the offer icon is clicked", value: "icon_only" }]} value={s.trigger} onChange={(v) => set("trigger", v)} helpText={s.trigger === "exit_intent" ? "On phones there is no pointer: the popup comes after the delay instead (at least 15 s)." : s.trigger === "icon_only" ? "Turn the offer icon on under Brand kit & icon, or nobody can open it." : "After the subscribe step = when the visitor answered, closed or skipped the subscribe popup (also with the browser prompt)."} />
                      <RangeSlider label={`Delay · ${s.delay}s`} min={0} max={120} value={s.delay} onChange={(v) => set("delay", v)} />
                      <Select label="Pages" options={[{ label: "All pages", value: "all" }, { label: "Product pages", value: "product" }, { label: "Cart page", value: "cart" }, { label: "Product + cart pages", value: "product_cart" }]} value={s.pages} onChange={(v) => set("pages", v)} />
                      <RangeSlider label={`"No thanks" hides it for · ${s.later_days} day${s.later_days === 1 ? "" : "s"}`} min={0} max={30} value={s.later_days} onChange={(v) => set("later_days", v)} />
                      <RangeSlider label={`Maximum times per visitor · ${s.max_shows}`} min={1} max={20} value={s.max_shows} onChange={(v) => set("max_shows", v)} />

                      <Divider /><Text variant="headingSm" as="h3">Game</Text>
                      <Select label="Game" options={[{ label: "Sign-up form (no game)", value: "form" }, { label: "Spin the wheel", value: "spin" }, { label: "Scratch card", value: "scratch" }]} value={s.game || "form"} onChange={(v) => { set("game", v); if (v !== "form" && s.layout !== "glass") set("layout", "glass"); }} helpText={s.game !== "form" && s.layout !== "glass" ? "Games use the glass layout." : undefined} />
                      {s.game === "spin" && (
                        <BlockStack gap="200">
                          <Text variant="bodySm" tone="subdued">2 to 8 slices. The winning slice is always picked on our server from these odds, so nobody can change it from the browser. One spin per number while the prize is valid.</Text>
                          {prizes.map((pr, i) => (
                            <InlineGrid key={i} columns={["twoThirds", "oneThird"]} gap="200" alignItems="end">
                              <InlineGrid columns={2} gap="200">
                                <TextField label={i === 0 ? "Slice" : undefined} labelHidden={i !== 0} value={pr.label || ""} onChange={(v) => setPrize(i, "label", v)} maxLength={18} autoComplete="off" />
                                <Select label={i === 0 ? "Gives" : undefined} labelHidden={i !== 0} options={PRIZE_TYPES} value={pr.type || "percent"} onChange={(v) => setPrize(i, "type", v)} />
                              </InlineGrid>
                              <InlineGrid columns={pr.type === "percent" || pr.type === "fixed" ? ["oneHalf", "oneHalf"] : 1} gap="200" alignItems="end">
                                {(pr.type === "percent" || pr.type === "fixed") && <TextField label={i === 0 ? "Value" : undefined} labelHidden={i !== 0} type="number" value={String(pr.value ?? "")} onChange={(v) => setPrize(i, "value", Number(v))} autoComplete="off" suffix={pr.type === "percent" ? "%" : undefined} />}
                                <InlineStack gap="100" blockAlign="end" wrap={false}>
                                  <TextField label={i === 0 ? "Odds" : undefined} labelHidden={i !== 0} type="number" value={String(pr.weight ?? "")} onChange={(v) => setPrize(i, "weight", Number(v))} autoComplete="off" suffix={`${Math.round(((Number(pr.weight) || 0) / totalWeight) * 100)}%`} />
                                  <Button variant="plain" tone="critical" disabled={prizes.length <= 2} onClick={() => removePrize(i)} accessibilityLabel="Remove slice">✕</Button>
                                </InlineStack>
                              </InlineGrid>
                            </InlineGrid>
                          ))}
                          <InlineStack><Button disabled={prizes.length >= 8} onClick={addPrize}>Add a slice</Button></InlineStack>
                        </BlockStack>
                      )}

                      <Divider /><Text variant="headingSm" as="h3">Reward</Text>
                      {s.game !== "spin" && (
                        <InlineGrid columns={s.reward_type === "percent" || s.reward_type === "fixed" ? 2 : 1} gap="200">
                          <Select label="What they get" options={REWARD_TYPES} value={s.reward_type || "none"} onChange={(v) => set("reward_type", v)} />
                          {(s.reward_type === "percent" || s.reward_type === "fixed") && <TextField label={s.reward_type === "percent" ? "Percent off" : "Amount off"} type="number" value={String(s.reward_value ?? "")} onChange={(v) => set("reward_value", Number(v))} autoComplete="off" suffix={s.reward_type === "percent" ? "%" : undefined} />}
                        </InlineGrid>
                      )}
                      <Select label="Coupon code" options={[{ label: "One shared code for everyone", value: "static" }, { label: "A unique single-use code per shopper (created in Shopify)", value: "unique" }]} value={s.reward_mode || "static"} onChange={(v) => set("reward_mode", v)} />
                      {s.reward_mode === "unique" ? (
                        <>
                          <InlineGrid columns={2} gap="200">
                            <TextField label="Code prefix" value={s.reward_prefix || ""} onChange={(v) => set("reward_prefix", v.toUpperCase())} maxLength={10} autoComplete="off" placeholder="GB" helpText="Codes look like GB-K7M2Q9XA" />
                            <TextField label="Valid for (days)" type="number" value={String(s.reward_expiry_days ?? 7)} onChange={(v) => set("reward_expiry_days", Number(v))} autoComplete="off" />
                          </InlineGrid>
                          <InlineGrid columns={2} gap="200">
                            <TextField label="Minimum order (0 = none)" type="number" value={String(s.reward_min_order ?? 0)} onChange={(v) => set("reward_min_order", Number(v))} autoComplete="off" />
                            <TextField label="Monthly budget (codes)" type="number" value={String(s.reward_monthly_budget ?? 1000)} onChange={(v) => set("reward_monthly_budget", Number(v))} autoComplete="off" helpText="Past the budget shoppers get the shared code below." />
                          </InlineGrid>
                          <TextField label="Shared fallback code" value={s.reward_code || ""} onChange={(v) => set("reward_code", v.toUpperCase())} maxLength={40} autoComplete="off" placeholder="WELCOME5" />
                          {granted ? <Text tone="subdued" variant="bodySm">✓ Shopify lets this app create discount codes.</Text> : <Text tone="critical" variant="bodySm">Needs the “write discounts” permission: see the banner at the top after saving.</Text>}
                        </>
                      ) : (
                        <TextField label="Code shown after they submit" value={s.reward_code || ""} onChange={(v) => set("reward_code", v.toUpperCase())} maxLength={40} autoComplete="off" placeholder="WELCOME5" helpText="Create this code in Shopify → Discounts so it works at checkout." />
                      )}

                      <Divider /><Text variant="headingSm" as="h3">What to collect</Text>
                      <Select label="Ask for" options={[{ label: "Phone number", value: "phone" }, { label: "Email", value: "email" }, { label: "Phone or email", value: "either" }]} value={s.collect} onChange={(v) => set("collect", v)} />
                      <Checkbox label="Required before continuing" checked={!!s.required} onChange={(v) => set("required", v)} />
                      <Select label="Default country" options={[{ label: "India (+91)", value: "IN" }, { label: "United States (+1)", value: "US" }, { label: "United Kingdom (+44)", value: "GB" }, { label: "UAE (+971)", value: "AE" }, { label: "Singapore (+65)", value: "SG" }, { label: "Australia (+61)", value: "AU" }]} value={s.country || "IN"} onChange={(v) => set("country", v)} />

                      <Divider /><Text variant="headingSm" as="h3">Consent</Text>
                      <Select label="Consent line" options={[...Object.entries(templates).map(([k, t]) => ({ label: t.text, value: k })), { label: "My own wording", value: "custom" }]} value={templates[consentTemplate] ? consentTemplate : "custom"} onChange={pickTemplate} helpText="The box is never pre-ticked. A shopper agrees only to the channels the line names; the server decides from the saved wording, not from the browser." />
                      {!templates[consentTemplate] && <TextField label="Consent text" value={s.consent_text || ""} onChange={(v) => set("consent_text", v)} maxLength={200} autoComplete="off" helpText="Name the channels (WhatsApp, SMS, email) you will use." />}
                    </>
                  )}
                  <Divider /><Text variant="headingSm" as="h3">Look</Text>
                  <Select label="Layout" options={kind === "lead" ? [{ label: "Glass (blurred page, logo, card) · new", value: "glass" }, { label: "Offer sheet (full-screen on phones)", value: "sheet" }, { label: "Centered", value: "center" }, { label: "Corner card", value: "corner" }, { label: "Top bar", value: "topbar" }] : [{ label: "Corner card", value: "corner" }, { label: "Centered", value: "center" }, { label: "Top bar", value: "topbar" }]} value={s.layout} onChange={(v) => set("layout", v)} />
                  {s.layout === "corner" && <Select label="Corner" options={[{ label: "Bottom right", value: "right" }, { label: "Bottom left", value: "left" }]} value={s.position} onChange={(v) => set("position", v)} />}
                  {kind === "lead" && s.layout === "glass" ? <Text tone="subdued" variant="bodySm">Colours, logo, font and background for glass designs come from the Brand kit tab.</Text> : colorRow}
                  {kind === "push" && s.layout !== "topbar" && <Select label="Header" options={[{ label: "Brand colour band", value: "band" }, { label: "Gradient band", value: "gradient" }, { label: "No band", value: "none" }]} value={s.header} onChange={(v) => set("header", v)} />}
                  {!(kind === "lead" && s.layout === "glass") && <RangeSlider label={`Corner roundness · ${s.radius}px`} min={0} max={32} value={s.radius} onChange={(v) => set("radius", v)} />}
                  {kind === "lead" && s.layout === "sheet" && <TextField label="Top ribbon (optional)" value={s.ribbon_text || ""} onChange={(v) => set("ribbon_text", v)} maxLength={40} autoComplete="off" placeholder="Get up to 60% off" />}
                  {!(kind === "lead" && s.layout === "glass") && <ImagePicker label="Logo in the popup" value={s.logo_url} onChange={(v) => set("logo_url", v)} library={library} onUpload={upload(kind, "logo_url", "logo")} uploading={busyType === "upload_logo"} hint="Empty = brand kit logo, then your store logo from Settings" />}
                  <Divider /><Text variant="headingSm" as="h3">Text</Text>
                  <TextField label="Title" value={s.title} onChange={(v) => set("title", v)} maxLength={60} showCharacterCount autoComplete="off" />
                  <TextField label={kind === "lead" ? "Message (optional)" : "Message"} value={s.message} onChange={(v) => set("message", v)} maxLength={160} showCharacterCount multiline={2} autoComplete="off" />
                  {kind === "lead" && s.layout === "glass" && (
                    <InlineGrid columns={2} gap="200">
                      <TextField label="Card title (optional)" value={s.card_title || ""} onChange={(v) => set("card_title", v)} maxLength={50} autoComplete="off" placeholder="Sign Up / Login" />
                      <TextField label="Card line (optional)" value={s.card_message || ""} onChange={(v) => set("card_message", v)} maxLength={100} autoComplete="off" />
                    </InlineGrid>
                  )}
                  {kind === "lead" ? (
                    <InlineGrid columns={2} gap="200">
                      <TextField label="Button" value={s.button_text} onChange={(v) => set("button_text", v)} maxLength={30} autoComplete="off" />
                      <TextField label="Skip link" value={s.skip_text} onChange={(v) => set("skip_text", v)} maxLength={20} autoComplete="off" />
                    </InlineGrid>
                  ) : (
                    <>
                      <InlineGrid columns={2} gap="200">
                        <TextField label="Allow button" value={s.allow_text} onChange={(v) => set("allow_text", v)} maxLength={30} autoComplete="off" />
                        <TextField label="Later button" value={s.later_text} onChange={(v) => set("later_text", v)} maxLength={20} autoComplete="off" />
                      </InlineGrid>
                      <TextField label="Offer badge (optional)" value={s.badge_text} onChange={(v) => set("badge_text", v)} maxLength={60} autoComplete="off" />
                      <RangeSlider label={`Show after · ${s.delay}s on the page`} min={0} max={60} value={s.delay} onChange={(v) => set("delay", v)} />
                      <RangeSlider label={`"Later" hides it for · ${s.later_days} day${s.later_days === 1 ? "" : "s"}`} min={0} max={30} value={s.later_days} onChange={(v) => set("later_days", v)} />
                      <Checkbox label="Animated bell" checked={!!s.show_bell} onChange={(v) => set("show_bell", v)} />
                      <Checkbox label="Hide on mobile phones" checked={!!s.hide_mobile} onChange={(v) => set("hide_mobile", v)} helpText="Phones skip this popup; the lead popup still shows there as usual." />
                      {!s.hide_mobile && (
                        <Select label="On phones, show it as" options={[{ label: "A sheet from the bottom", value: "sheet" }, { label: "A slim bar at the very top", value: "topbar" }]} value={s.mobile_layout || "sheet"} onChange={(v) => set("mobile_layout", v)}
                          helpText="The bar sits above your store's own top bar and moves the page down while it shows." />
                      )}
                      {!s.hide_mobile && s.mobile_layout === "topbar" && (
                        <InlineGrid columns={2} gap="200">
                          <TextField label="Text on the bar" value={s.mobile_text || ""} onChange={(v) => set("mobile_text", v)} maxLength={70} autoComplete="off" />
                          <TextField label="Button on the bar" value={s.mobile_button || ""} onChange={(v) => set("mobile_button", v)} maxLength={14} autoComplete="off" />
                        </InlineGrid>
                      )}
                    </>
                  )}
                  {kind === "lead" && (
                    <>
                      <Divider /><Text variant="headingSm" as="h3">After they submit</Text>
                      <TextField label="Success title" value={s.success_title || ""} onChange={(v) => set("success_title", v)} maxLength={50} autoComplete="off" />
                      <TextField label="Success message" value={s.success_message || ""} onChange={(v) => set("success_message", v)} maxLength={120} autoComplete="off" />
                      <TextField label="Success button" value={s.success_button || ""} onChange={(v) => set("success_button", v)} maxLength={24} autoComplete="off" />
                    </>
                  )}
                  <Checkbox label={kind === "lead" && s.layout === "glass" ? 'Show "Secured by Retner"' : 'Show "Powered by Retner.ai"'} checked={data?.can_remove_branding ? !!s.show_brand : true} disabled={!data?.can_remove_branding} onChange={(v) => set("show_brand", v)} helpText={data?.can_remove_branding ? undefined : "Removing the Retner line is part of Starter ($9) and above."} />
                  {!data?.can_remove_branding && <Button url="/app/plan" variant="plain">See plans</Button>}
                  <Button variant="primary" onClick={save} loading={busyType === "save"} disabled={!dirty} fullWidth>Save changes</Button>
                </BlockStack>
              </Card>
              )}
              <div style={{ position: "sticky", top: 16 }}>
              <Card>
                <BlockStack gap="300">
                  <InlineStack align="space-between" blockAlign="center">
                    <Text variant="headingMd" as="h2">Live preview</Text>
                    <ButtonGroup variant="segmented"><Button pressed={!mobile} onClick={() => setMobile(false)}>Desktop</Button><Button pressed={mobile} onClick={() => setMobile(true)}>Phone</Button></ButtonGroup>
                  </InlineStack>
                  {previewSettings && <PopupPreview settings={previewSettings} kind={previewKind} storeName={storeName} storeLogo={data?.store_logo} url={shopDomain.replace(".myshopify.com", ".com")} height={previewHeight} mobile={mobile} brand={b} />}
                  <Text tone="subdued" variant="bodySm">{kind === "lead" ? (s.layout === "glass" ? "The page behind is blurred. The consent box starts unticked; the wheel or scratch card decides nothing in the browser, the prize comes from our server." : "Shown after the subscribe step. On phones it opens as a sheet from the bottom; the number is saved before anything else happens.") : kind === "brand" ? "The brand kit as the glass lead popup sees it (or the subscribe popup when no glass design is in use)." : "On phones every layout opens as a sheet from the bottom. Allow opens the browser's own permission prompt."}</Text>
                </BlockStack>
              </Card>
              </div>
            </InlineGrid>
          </Layout.Section>
        )}
      </Layout>
    </Page>
  );
}
