// Popups tab: pick one of the ready designs in one click, then tweak brand
// colour, logo, text and timing with a live preview. Saved to the backend
// (stores.popup_settings) and served to the storefront via /apps/push/config.
import { useEffect, useState } from "react";
import { json } from "@remix-run/node";
import { useActionData, useLoaderData, useNavigation, useSubmit } from "@remix-run/react";
import {
  Page, Layout, Card, Text, BlockStack, InlineStack, InlineGrid, Box, Badge, Button, Banner, TextField, Checkbox, RangeSlider, Select, ButtonGroup, Divider,
} from "@shopify/polaris";
import { authenticate } from "../shopify.server";
import { backendFetch, backendUpload } from "../backend.server";
import PopupPreview, { PopupMarkup, popupCss } from "../components/PopupPreview";
import ImagePicker, { IMAGE_TYPES, MAX_UPLOAD } from "../components/ImagePicker";

export const loader = async ({ request }) => {
  const { session, admin } = await authenticate.admin(request);
  const [res, media, shopRes] = await Promise.all([
    backendFetch(session.shop, "/my-store/popup"),
    backendFetch(session.shop, "/my-store/media?limit=60"),
    admin.graphql(`{ shop { name } }`).then((r) => r.json()).catch(() => null),
  ]);
  return json({
    data: res.ok && res.data.success ? res.data : null,
    library: media.ok && media.data.success ? media.data.images : [],
    storeName: shopRes?.data?.shop?.name || session.shop.split(".")[0],
    shopDomain: session.shop,
    error: res.ok && res.data.success ? null : "Could not load the popup designs. Please refresh.",
  });
};

export const action = async ({ request }) => {
  const { session } = await authenticate.admin(request);
  const form = await request.formData();
  const type = String(form.get("actionType") || "save");
  if (type === "upload_logo") {
    const file = form.get("file");
    if (!file || typeof file.arrayBuffer !== "function") return json({ ok: false, message: "No image received." });
    if (!IMAGE_TYPES.includes(file.type)) return json({ ok: false, message: "Only JPG, PNG and WebP images are supported." });
    if (file.size > MAX_UPLOAD) return json({ ok: false, message: "Image is too large. The maximum is 2 MB." });
    const r = await backendUpload(session.shop, Buffer.from(await file.arrayBuffer()), file.type, "logo");
    if (!r.ok || !r.data.success) return json({ ok: false, message: r.data.error || "Upload failed." });
    return json({ ok: true, uploadedUrl: r.data.url });
  }
  if (type === "apply_preset") {
    const r = await backendFetch(session.shop, "/my-store/popup", { method: "POST", body: { apply_preset: String(form.get("preset") || "") } });
    if (!r.ok || !r.data.success) return json({ ok: false, message: r.data.error || "Could not apply the design." });
    return json({ ok: true, settings: r.data.settings, message: "Design applied. It is live on your storefront within a few minutes." });
  }
  let settings = {};
  try { settings = JSON.parse(String(form.get("settings") || "{}")); } catch { settings = {}; }
  const r = await backendFetch(session.shop, "/my-store/popup", { method: "POST", body: settings });
  if (!r.ok || !r.data.success) return json({ ok: false, message: r.data.error || "Could not save." });
  return json({ ok: true, settings: r.data.settings, message: "Saved. Shoppers see the new popup within a few minutes." });
};

const FIELD = (label, key, props = {}) => ({ label, key, ...props });

export default function PopupsPage() {
  const { data, library, storeName, shopDomain, error } = useLoaderData();
  const result = useActionData();
  const submit = useSubmit();
  const navigation = useNavigation();
  const busy = navigation.state !== "idle";
  const busyType = busy ? navigation.formData?.get("actionType") : null;

  const [s, setS] = useState(data?.settings || null);
  const [dirty, setDirty] = useState(false);
  const [mobile, setMobile] = useState(false);
  useEffect(() => { if (result?.settings) { setS(result.settings); setDirty(false); } }, [result]);
  useEffect(() => { if (result?.uploadedUrl) { setS((v) => ({ ...v, logo_url: result.uploadedUrl })); setDirty(true); } }, [result]);

  const set = (k, v) => { setS((cur) => ({ ...cur, [k]: v })); setDirty(true); };
  const applyPreset = (key) => submit({ actionType: "apply_preset", preset: key }, { method: "POST" });
  const save = () => submit({ actionType: "save", settings: JSON.stringify(s) }, { method: "POST" });
  const uploadLogo = (file) => { const d = new FormData(); d.append("actionType", "upload_logo"); d.append("file", file); submit(d, { method: "POST", encType: "multipart/form-data" }); };
  const presets = data?.presets || [];
  const css = popupCss(".rp-mini");

  return (
    <Page
      title="Popups"
      subtitle="The subscribe popup shoppers see on your storefront. Pick a design, make it yours, save."
      backAction={{ content: "Dashboard", url: "/app" }}
      primaryAction={{ content: dirty ? "Save changes" : "Saved", onAction: save, loading: busyType === "save", disabled: !s || !dirty }}
    >
      <Layout>
        <Layout.Section>
          <BlockStack gap="300">
            {error && <Banner tone="critical">{error}</Banner>}
            {result?.message && <Banner tone={result.ok ? "success" : "warning"}>{result.message}</Banner>}
            {data && !data.saved && !result?.settings && (
              <Banner tone="info" title="You have not chosen a design yet">
                <p>Your storefront shows the default corner card from the theme editor. Pick any design below; it replaces the theme-editor settings and you can change everything here from now on.</p>
              </Banner>
            )}
          </BlockStack>
        </Layout.Section>

        {/* ── Gallery ── */}
        <Layout.Section>
          <BlockStack gap="300">
            <Text variant="headingMd" as="h2">Ready designs</Text>
            <Text tone="subdued">One click applies the layout, colours and copy. Your logo, timing and brand line are kept.</Text>
            <style>{css}</style>
            <InlineGrid columns={{ xs: 1, sm: 2, lg: 4 }} gap="400">
              {presets.map((p) => {
                const current = s?.preset === p.key;
                return (
                  <Card key={p.key} padding="300">
                    <BlockStack gap="200">
                      <div className="rp-mini" style={{ position: "relative", height: 150, borderRadius: 10, overflow: "hidden", background: "linear-gradient(180deg,#fafafa,#eceff3)" }}>
                        <div style={{ position: "absolute", inset: 0, transform: "scale(.62)", transformOrigin: "top left", width: "161%", height: "161%" }}>
                          <PopupMarkup s={p.settings} storeName={storeName} storeLogo={data?.store_logo} />
                        </div>
                      </div>
                      <InlineStack align="space-between" blockAlign="center">
                        <Text fontWeight="semibold">{p.name}</Text>
                        {current ? <Badge tone="success">In use</Badge> : <Badge>{p.settings.layout}</Badge>}
                      </InlineStack>
                      <Text tone="subdued" variant="bodySm">{p.blurb}</Text>
                      <Button fullWidth variant={current ? "secondary" : "primary"} disabled={current} loading={busyType === "apply_preset" && navigation.formData?.get("preset") === p.key} onClick={() => applyPreset(p.key)}>
                        {current ? "Current design" : "Use this design"}
                      </Button>
                    </BlockStack>
                  </Card>
                );
              })}
            </InlineGrid>
          </BlockStack>
        </Layout.Section>

        {/* ── Editor + preview ── */}
        {s && (
          <Layout.Section>
            <InlineGrid columns={{ xs: 1, lg: ["oneThird", "twoThirds"] }} gap="400" alignItems="start">
              <Card>
                <BlockStack gap="400">
                  <Text variant="headingMd" as="h2">Make it yours</Text>
                  <Select label="Layout" options={[{ label: "Corner card", value: "corner" }, { label: "Centered", value: "center" }, { label: "Top bar", value: "topbar" }, { label: "Offer sheet (full-screen on phones)", value: "sheet" }]} value={s.layout} onChange={(v) => set("layout", v)} />
                  {s.layout === "corner" && <Select label="Corner" options={[{ label: "Bottom right", value: "right" }, { label: "Bottom left", value: "left" }]} value={s.position} onChange={(v) => set("position", v)} />}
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
                  {s.layout !== "topbar" && s.layout !== "sheet" && <Select label="Header" options={[{ label: "Brand colour band", value: "band" }, { label: "Gradient band", value: "gradient" }, { label: "No band", value: "none" }]} value={s.header} onChange={(v) => set("header", v)} />}
                  <RangeSlider label={`Corner roundness · ${s.radius}px`} min={0} max={32} value={s.radius} onChange={(v) => set("radius", v)} />
                  <Divider />
                  <TextField label="Title" value={s.title} onChange={(v) => set("title", v)} maxLength={60} showCharacterCount autoComplete="off" />
                  <TextField label="Message" value={s.message} onChange={(v) => set("message", v)} maxLength={160} showCharacterCount multiline={2} autoComplete="off" />
                  <InlineGrid columns={2} gap="200">
                    <TextField label="Allow button" value={s.allow_text} onChange={(v) => set("allow_text", v)} maxLength={30} autoComplete="off" />
                    <TextField label="Later button" value={s.later_text} onChange={(v) => set("later_text", v)} maxLength={20} autoComplete="off" />
                  </InlineGrid>
                  <Divider />
                  <Text variant="headingSm" as="h3">Collect phone &amp; email</Text>
                  <Text tone="subdued" variant="bodySm">Ask for a contact before the browser prompt. The lead is saved even when notifications are blocked and shows in the dashboard's Contacts tab.</Text>
                  <Select label="Ask for" options={[{ label: "Nothing (push only)", value: "none" }, { label: "Phone number", value: "phone" }, { label: "Email", value: "email" }, { label: "Phone or email", value: "either" }]} value={s.collect || "none"} onChange={(v) => set("collect", v)} />
                  {s.collect && s.collect !== "none" && (
                    <>
                      <Checkbox label="Required before continuing" checked={!!s.collect_required} onChange={(v) => set("collect_required", v)} />
                      <TextField label="Consent text" value={s.consent_text || ""} onChange={(v) => set("consent_text", v)} maxLength={120} autoComplete="off" />
                      <InlineGrid columns={2} gap="200">
                        <Select label="Default country" options={[{ label: "India (+91)", value: "IN" }, { label: "United States (+1)", value: "US" }, { label: "United Kingdom (+44)", value: "GB" }, { label: "UAE (+971)", value: "AE" }, { label: "Singapore (+65)", value: "SG" }, { label: "Australia (+61)", value: "AU" }]} value={s.country || "IN"} onChange={(v) => set("country", v)} />
                        <TextField label="Reward code shown after" value={s.reward_code || ""} onChange={(v) => set("reward_code", v)} maxLength={40} autoComplete="off" placeholder="WELCOME5" />
                      </InlineGrid>
                    </>
                  )}
                  <Divider />
                  <TextField label="Offer badge (optional)" value={s.badge_text} onChange={(v) => set("badge_text", v)} maxLength={60} autoComplete="off" helpText="Leave empty to hide the badge." />
                  {(s.layout === "sheet" || s.layout === "center") && (
                    <>
                      {s.layout === "sheet" && <TextField label="Top ribbon (optional)" value={s.ribbon_text} onChange={(v) => set("ribbon_text", v)} maxLength={40} autoComplete="off" placeholder="Get up to 60% off" />}
                      <TextField label="Fine print under the button (optional)" value={s.fine_print} onChange={(v) => set("fine_print", v)} maxLength={90} autoComplete="off" placeholder="Keep me posted about sales and offers" />
                      <Divider />
                      <Text variant="headingSm" as="h3">After they allow</Text>
                      <TextField label="Success title" value={s.success_title} onChange={(v) => set("success_title", v)} maxLength={50} autoComplete="off" />
                      <TextField label="Success message (put the code here)" value={s.success_message} onChange={(v) => set("success_message", v)} maxLength={120} autoComplete="off" />
                      <TextField label="Success button" value={s.success_button} onChange={(v) => set("success_button", v)} maxLength={24} autoComplete="off" />
                    </>
                  )}
                  <ImagePicker label="Logo in the popup" value={s.logo_url} onChange={(v) => set("logo_url", v)} library={library} onUpload={uploadLogo} uploading={busyType === "upload_logo"} hint="Empty = your store logo from Settings" />
                  <Divider />
                  <RangeSlider label={`Show after · ${s.delay}s on the page`} min={0} max={60} value={s.delay} onChange={(v) => set("delay", v)} />
                  <RangeSlider label={`"Later" hides it for · ${s.later_days} day${s.later_days === 1 ? "" : "s"}`} min={0} max={30} value={s.later_days} onChange={(v) => set("later_days", v)} />
                  <Checkbox label="Animated bell" checked={s.show_bell} onChange={(v) => set("show_bell", v)} />
                  <Checkbox label='Show "Powered by Retner.ai"' checked={s.show_brand} onChange={(v) => set("show_brand", v)} />
                  <Button variant="primary" onClick={save} loading={busyType === "save"} disabled={!dirty} fullWidth>Save changes</Button>
                </BlockStack>
              </Card>
              <Card>
                <BlockStack gap="300">
                  <InlineStack align="space-between" blockAlign="center">
                    <Text variant="headingMd" as="h2">Live preview</Text>
                    <ButtonGroup variant="segmented">
                      <Button pressed={!mobile} onClick={() => setMobile(false)}>Desktop</Button>
                      <Button pressed={mobile} onClick={() => setMobile(true)}>Phone</Button>
                    </ButtonGroup>
                  </InlineStack>
                  <PopupPreview settings={s} storeName={storeName} storeLogo={data?.store_logo} url={shopDomain.replace(".myshopify.com", ".com")} height={360} mobile={mobile} />
                  <Text tone="subdued" variant="bodySm">On phones every layout opens as a sheet from the bottom edge, with a full-width Allow button. The browser's own permission prompt follows when a shopper taps Allow.</Text>
                </BlockStack>
              </Card>
            </InlineGrid>
          </Layout.Section>
        )}
      </Layout>
    </Page>
  );
}
