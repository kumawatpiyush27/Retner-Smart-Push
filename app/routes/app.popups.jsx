// Popups tab: two independent popups. "Subscribe" asks for notification
// permission; "Lead" asks for a phone/email a few seconds later. Each has its
// own designs, editor, timing and live preview. Saved to the backend
// (stores.popup_settings {push, lead}) and served to the storefront.
import { useEffect, useState } from "react";
import { json } from "@remix-run/node";
import { useActionData, useLoaderData, useNavigation, useSubmit } from "@remix-run/react";
import {
  Page, Layout, Card, Text, BlockStack, InlineStack, InlineGrid, Box, Badge, Button, Banner, TextField, Checkbox, RangeSlider, Select, ButtonGroup, Divider, Tabs,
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
    return json({ ok: true, uploadedUrl: r.data.url, kind: String(form.get("kind") || "push") });
  }
  const kind = String(form.get("kind") || "push") === "lead" ? "lead" : "push";
  let body;
  if (type === "apply_preset") { body = { apply_preset: { kind, key: String(form.get("preset") || "") } }; if (kind === "lead") body.lead = { enabled: String(form.get("lead_unlocked") || "") !== "0" }; }
  else { let settings = {}; try { settings = JSON.parse(String(form.get("settings") || "{}")); } catch { settings = {}; } body = { [kind]: settings }; }
  const r = await backendFetch(session.shop, "/my-store/popup", { method: "POST", body });
  if (!r.ok || !r.data.success) return json({ ok: false, message: r.data.error || "Could not save." });
  return json({ ok: true, push: r.data.push, lead: r.data.lead, kind, message: type === "apply_preset" ? (kind === "lead" && body.lead && !body.lead.enabled ? "Design saved. The lead popup goes live once you are on Growth or above." : `Design applied${kind === "lead" ? " and the lead popup is on" : ""}. Live on your storefront within 5 minutes.`) : "Saved. Shoppers see the change within 5 minutes." });
};

const KINDS = [{ id: "push", content: "Subscribe popup" }, { id: "lead", content: "Lead popup" }];

export default function PopupsPage() {
  const { data, library, storeName, shopDomain, error } = useLoaderData();
  const result = useActionData();
  const submit = useSubmit();
  const navigation = useNavigation();
  const busy = navigation.state !== "idle";
  const busyType = busy ? navigation.formData?.get("actionType") : null;

  const [kindIdx, setKindIdx] = useState(0);
  const kind = KINDS[kindIdx].id;
  const [all, setAll] = useState({ push: data?.push || null, lead: data?.lead || null });
  const s = all[kind];
  const [dirty, setDirty] = useState(false);
  const [mobile, setMobile] = useState(false);
  useEffect(() => { if (result?.push) { setAll({ push: result.push, lead: result.lead }); setDirty(false); } }, [result]);
  useEffect(() => { if (result?.uploadedUrl) { const k = result.kind || "push"; setAll((v) => ({ ...v, [k]: { ...v[k], logo_url: result.uploadedUrl } })); setDirty(true); } }, [result]);

  const set = (k, v) => { setAll((cur) => ({ ...cur, [kind]: { ...cur[kind], [k]: v } })); setDirty(true); };
  const leadLocked = kind === "lead" && data?.lead_popup_unlocked === false;
  const applyPreset = (key) => submit({ actionType: "apply_preset", kind, preset: key, lead_unlocked: leadLocked ? "0" : "1" }, { method: "POST" });
  const save = () => submit({ actionType: "save", kind, settings: JSON.stringify(s) }, { method: "POST" });
  const uploadLogo = (file) => { const d = new FormData(); d.append("actionType", "upload_logo"); d.append("kind", kind); d.append("file", file); submit(d, { method: "POST", encType: "multipart/form-data" }); };
  const presets = data?.presets?.[kind] || [];
  const css = popupCss(".rp-mini");
  const p = all.push, l = all.lead;
  const colorRow = (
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
  );

  return (
    <Page
      title="Popups"
      subtitle="Two popups on your storefront: Subscribe asks for notification permission; Lead asks for a phone or email a few seconds later."
      backAction={{ content: "Dashboard", url: "/app" }}
      primaryAction={{ content: dirty ? "Save changes" : "Saved", onAction: save, loading: busyType === "save", disabled: !s || !dirty }}
    >
      <Layout>
        <Layout.Section>
          <BlockStack gap="300">
            {error && <Banner tone="critical">{error}</Banner>}
            {result?.message && <Banner tone={result.ok ? "success" : "warning"}>{result.message}</Banner>}
            {p && l && (
              <Card>
                <InlineStack gap="300" blockAlign="center" wrap>
                  <Badge tone={p.enabled ? "info" : undefined}>{`Subscribe popup · ${p.enabled ? `${p.delay}s after page load` : "off"}`}</Badge>
                  <Text tone="subdued">→</Text>
                  <Badge tone={l.enabled ? "info" : undefined}>{`Lead popup · ${l.enabled ? (l.trigger === "timer" ? `${l.delay}s after page load` : l.trigger === "second_page" ? `2nd page, +${l.delay}s` : `${l.delay}s after the subscribe step`) : "off"}`}</Badge>
                  <Text tone="subdued" variant="bodySm">{!p.enabled && !l.enabled ? "Both are off: shoppers see nothing." : "Never both at once. Each remembers its own answer."}</Text>
                </InlineStack>
              </Card>
            )}
            {data && !data.saved && !result?.push && (
              <Banner tone="info" title="You have not chosen a design yet">
                <p>Your storefront shows the default corner card from the theme editor. Pick any design below; it replaces the theme-editor settings and you can change everything here from now on.</p>
              </Banner>
            )}
            <Tabs tabs={KINDS} selected={kindIdx} onSelect={(i) => { if (dirty && !window.confirm("Unsaved changes on this popup. Switch anyway?")) return; setKindIdx(i); setDirty(false); }} />
          </BlockStack>
        </Layout.Section>

        <Layout.Section>
          <BlockStack gap="300">
            <Text variant="headingMd" as="h2">{kind === "lead" ? "Lead popup designs" : "Subscribe popup designs"}</Text>
            <style>{css}</style>
            <InlineGrid columns={{ xs: 1, sm: 2, lg: 4 }} gap="400">
              {presets.map((pr) => {
                const current = s?.preset === pr.key;
                return (
                  <Card key={pr.key} padding="300">
                    <BlockStack gap="200">
                      <div className="rp-mini" style={{ position: "relative", height: 150, borderRadius: 10, overflow: "hidden", background: "linear-gradient(180deg,#fafafa,#eceff3)" }}>
                        <div style={{ position: "absolute", inset: 0, transform: "scale(.62)", transformOrigin: "top left", width: "161%", height: "161%" }}>
                          <PopupMarkup s={pr.settings} kind={kind} storeName={storeName} storeLogo={data?.store_logo} />
                        </div>
                      </div>
                      <InlineStack align="space-between" blockAlign="center"><Text fontWeight="semibold">{pr.name}</Text>{current ? <Badge tone="success">In use</Badge> : <Badge>{pr.settings.layout}</Badge>}</InlineStack>
                      <Text tone="subdued" variant="bodySm">{pr.blurb}</Text>
                      <Button fullWidth variant={current ? "secondary" : "primary"} disabled={current} loading={busyType === "apply_preset" && navigation.formData?.get("preset") === pr.key} onClick={() => applyPreset(pr.key)}>{current ? "Current design" : "Use this design"}</Button>
                    </BlockStack>
                  </Card>
                );
              })}
            </InlineGrid>
          </BlockStack>
        </Layout.Section>

        {s && (
          <Layout.Section>
            <InlineGrid columns={{ xs: 1, lg: ["oneHalf", "oneHalf"] }} gap="400" alignItems="start">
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
                      <Select label="Trigger" options={[{ label: "After the subscribe step", value: "after_push" }, { label: "On its own timer (after page load)", value: "timer" }, { label: "On the 2nd page of the visit", value: "second_page" }]} value={s.trigger} onChange={(v) => set("trigger", v)} helpText="After the subscribe step = when the visitor answered, closed or skipped the subscribe popup (also with the browser prompt)." />
                      <RangeSlider label={`Delay · ${s.delay}s`} min={0} max={120} value={s.delay} onChange={(v) => set("delay", v)} />
                      <Select label="Pages" options={[{ label: "All pages", value: "all" }, { label: "Product pages", value: "product" }, { label: "Cart page", value: "cart" }, { label: "Product + cart pages", value: "product_cart" }]} value={s.pages} onChange={(v) => set("pages", v)} />
                      <RangeSlider label={`"No thanks" hides it for · ${s.later_days} day${s.later_days === 1 ? "" : "s"}`} min={0} max={30} value={s.later_days} onChange={(v) => set("later_days", v)} />
                      <RangeSlider label={`Maximum times per visitor · ${s.max_shows}`} min={1} max={20} value={s.max_shows} onChange={(v) => set("max_shows", v)} />
                      <Divider /><Text variant="headingSm" as="h3">What to collect</Text>
                      <Select label="Ask for" options={[{ label: "Phone number", value: "phone" }, { label: "Email", value: "email" }, { label: "Phone or email", value: "either" }]} value={s.collect} onChange={(v) => set("collect", v)} />
                      <Checkbox label="Required before continuing" checked={!!s.required} onChange={(v) => set("required", v)} />
                      <TextField label="Consent text" value={s.consent_text || ""} onChange={(v) => set("consent_text", v)} maxLength={120} autoComplete="off" />
                      <InlineGrid columns={2} gap="200">
                        <Select label="Default country" options={[{ label: "India (+91)", value: "IN" }, { label: "United States (+1)", value: "US" }, { label: "United Kingdom (+44)", value: "GB" }, { label: "UAE (+971)", value: "AE" }, { label: "Singapore (+65)", value: "SG" }, { label: "Australia (+61)", value: "AU" }]} value={s.country || "IN"} onChange={(v) => set("country", v)} />
                        <TextField label="Reward code shown after" value={s.reward_code || ""} onChange={(v) => set("reward_code", v)} maxLength={40} autoComplete="off" placeholder="WELCOME5" />
                      </InlineGrid>
                    </>
                  )}
                  <Divider /><Text variant="headingSm" as="h3">Look</Text>
                  <Select label="Layout" options={kind === "lead" ? [{ label: "Offer sheet (full-screen on phones)", value: "sheet" }, { label: "Centered", value: "center" }, { label: "Corner card", value: "corner" }, { label: "Top bar", value: "topbar" }] : [{ label: "Corner card", value: "corner" }, { label: "Centered", value: "center" }, { label: "Top bar", value: "topbar" }]} value={s.layout} onChange={(v) => set("layout", v)} />
                  {s.layout === "corner" && <Select label="Corner" options={[{ label: "Bottom right", value: "right" }, { label: "Bottom left", value: "left" }]} value={s.position} onChange={(v) => set("position", v)} />}
                  {colorRow}
                  {kind === "push" && s.layout !== "topbar" && <Select label="Header" options={[{ label: "Brand colour band", value: "band" }, { label: "Gradient band", value: "gradient" }, { label: "No band", value: "none" }]} value={s.header} onChange={(v) => set("header", v)} />}
                  <RangeSlider label={`Corner roundness · ${s.radius}px`} min={0} max={32} value={s.radius} onChange={(v) => set("radius", v)} />
                  {kind === "lead" && s.layout === "sheet" && <TextField label="Top ribbon (optional)" value={s.ribbon_text || ""} onChange={(v) => set("ribbon_text", v)} maxLength={40} autoComplete="off" placeholder="Get up to 60% off" />}
                  <ImagePicker label="Logo in the popup" value={s.logo_url} onChange={(v) => set("logo_url", v)} library={library} onUpload={uploadLogo} uploading={busyType === "upload_logo"} hint="Empty = your store logo from Settings" />
                  <Divider /><Text variant="headingSm" as="h3">Text</Text>
                  <TextField label="Title" value={s.title} onChange={(v) => set("title", v)} maxLength={60} showCharacterCount autoComplete="off" />
                  <TextField label={kind === "lead" ? "Message (optional)" : "Message"} value={s.message} onChange={(v) => set("message", v)} maxLength={160} showCharacterCount multiline={2} autoComplete="off" />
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
                  <Checkbox label='Show "Powered by Retner.ai"' checked={data?.can_remove_branding ? !!s.show_brand : true} disabled={!data?.can_remove_branding} onChange={(v) => set("show_brand", v)} helpText={data?.can_remove_branding ? undefined : "Removing the Retner line is part of Starter ($9) and above."} />
                  {!data?.can_remove_branding && <Button url="/app/plan" variant="plain">See plans</Button>}
                  <Button variant="primary" onClick={save} loading={busyType === "save"} disabled={!dirty} fullWidth>Save changes</Button>
                </BlockStack>
              </Card>
              <div style={{ position: "sticky", top: 16 }}>
              <Card>
                <BlockStack gap="300">
                  <InlineStack align="space-between" blockAlign="center">
                    <Text variant="headingMd" as="h2">Live preview</Text>
                    <ButtonGroup variant="segmented"><Button pressed={!mobile} onClick={() => setMobile(false)}>Desktop</Button><Button pressed={mobile} onClick={() => setMobile(true)}>Phone</Button></ButtonGroup>
                  </InlineStack>
                  <PopupPreview settings={s} kind={kind} storeName={storeName} storeLogo={data?.store_logo} url={shopDomain.replace(".myshopify.com", ".com")} height={kind === "lead" && s.layout === "sheet" ? 440 : 360} mobile={mobile} />
                  <Text tone="subdued" variant="bodySm">{kind === "lead" ? "Shown after the subscribe step. On phones it opens as a sheet from the bottom; the number is saved before anything else happens." : "On phones every layout opens as a sheet from the bottom. Allow opens the browser's own permission prompt."}</Text>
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
