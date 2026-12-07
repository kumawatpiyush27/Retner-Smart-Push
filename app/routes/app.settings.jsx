import { useEffect, useState } from "react";
import { json } from "@remix-run/node";
import { useActionData, useLoaderData, useNavigation, useSubmit } from "@remix-run/react";
import {
  Page,
  Layout,
  Card,
  Text,
  BlockStack,
  TextField,
  Box,
  InlineStack,
  Divider,
  Checkbox,
  Banner,
  Button,
} from "@shopify/polaris";
import { authenticate } from "../shopify.server";
import { backendFetch, backendUpload } from "../backend.server";
import ImagePicker, { IMAGE_TYPES, MAX_UPLOAD } from "../components/ImagePicker";

export const loader = async ({ request }) => {
  const { session } = await authenticate.admin(request);
  const [res, mediaRes] = await Promise.all([backendFetch(session.shop, "/my-store/details"), backendFetch(session.shop, "/my-store/media?limit=60")]);
  return json({
    store: res.ok && res.data.success ? res.data.store : null,
    library: mediaRes.ok && mediaRes.data.success ? mediaRes.data.images : [],
    storeId: session.shop.split(".")[0],
    error: res.ok ? null : "Could not load your settings. Please refresh the page.",
  });
};

export const action = async ({ request }) => {
  const { session } = await authenticate.admin(request);
  const form = await request.formData();

  if (form.get("intent") === "upload_logo") {
    const file = form.get("file");
    if (!file || typeof file.arrayBuffer !== "function") return json({ ok: false, message: "No image received." });
    if (!IMAGE_TYPES.includes(file.type)) return json({ ok: false, message: "Only JPG, PNG and WebP images are supported." });
    if (file.size > MAX_UPLOAD) return json({ ok: false, message: "Image is too large. The maximum is 2 MB." });
    const res = await backendUpload(session.shop, Buffer.from(await file.arrayBuffer()), file.type, "logo");
    if (!res.ok || !res.data.success) return json({ ok: false, message: res.data.error || "Upload failed. Please try again." });
    return json({ ok: true, uploadedUrl: res.data.url, message: "Logo uploaded. Click Save to use it." });
  }

  const current = await backendFetch(session.shop, "/my-store/details");
  const store = current.ok && current.data.success ? current.data.store : {};
  const res = await backendFetch(session.shop, "/my-store/update-settings", {
    method: "POST",
    body: {
      storeName: String(form.get("storeName") || store.store_name || ""),
      logoUrl: String(form.get("logoUrl") || ""),
      storeEmail: String(form.get("storeEmail") || ""),
      directPromptEnabled: form.get("directPromptEnabled") === "true",
    },
  });
  if (!res.ok || !res.data.success) return json({ ok: false, message: res.data.error || "Could not save. Please try again." });
  return json({ ok: true, message: "Settings saved." });
};

export default function SettingsPage() {
  const { store, storeId, error, library } = useLoaderData();
  const result = useActionData();
  const submit = useSubmit();
  const navigation = useNavigation();
  const busy = navigation.state === "submitting";
  const uploading = busy && navigation.formData?.get("intent") === "upload_logo";

  const [storeName, setStoreName] = useState(store?.store_name || "");
  const [logoUrl, setLogoUrl] = useState(store?.logo_url || "");
  const [storeEmail, setStoreEmail] = useState(store?.store_email || "");
  const [directPromptEnabled, setDirectPromptEnabled] = useState(!!store?.direct_prompt_enabled);
  useEffect(() => {
    if (result?.uploadedUrl) setLogoUrl(result.uploadedUrl);
  }, [result]);

  const uploadLogo = (file) => {
    const data = new FormData();
    data.append("intent", "upload_logo");
    data.append("file", file);
    submit(data, { method: "POST", encType: "multipart/form-data" });
  };

  const save = () => submit(
    { storeName, logoUrl, storeEmail, directPromptEnabled: String(directPromptEnabled) },
    { method: "POST" }
  );

  return (
    <Page title="Settings" backAction={{ content: "Dashboard", url: "/app" }}
      primaryAction={{ content: "Save", onAction: save, loading: busy && !uploading, disabled: !store }}>
      <Layout>
        <Layout.Section>
          <BlockStack gap="300">
            {error && <Banner tone="critical">{error}</Banner>}
            {result?.message && <Banner tone={result.ok ? "success" : "warning"}>{result.message}</Banner>}
          </BlockStack>
        </Layout.Section>

        {store && (
          <Layout.Section>
            <Card>
              <BlockStack gap="400">
                <Text variant="headingMd" as="h2">Branding</Text>
                <TextField label="Store name" value={storeName} onChange={setStoreName} autoComplete="off" maxLength={100} />
                <ImagePicker label="Notification logo (shown as the icon of every notification)" value={logoUrl} onChange={setLogoUrl} library={library} onUpload={uploadLogo} uploading={uploading} hint="JPG, PNG or WebP · up to 2 MB · square works best" />
              </BlockStack>
            </Card>
          </Layout.Section>
        )}

        {store && (
          <Layout.Section>
            <Card>
              <BlockStack gap="400">
                <Text variant="headingMd" as="h2">Subscription popup</Text>
                <Checkbox
                  label="Show the browser's permission prompt directly"
                  checked={directPromptEnabled}
                  onChange={setDirectPromptEnabled}
                  helpText="Skips Retner's popup and asks visitors with the browser's own prompt."
                />
                <Divider />
                <TextField label="Contact email" type="email" value={storeEmail} onChange={setStoreEmail} autoComplete="email"
                  helpText="Used as the sender contact for push services." />
              </BlockStack>
            </Card>
          </Layout.Section>
        )}

        <Layout.Section>
          <Card>
            <BlockStack gap="300">
              <Text variant="headingMd" as="h2">Hydrogen / headless storefront</Text>
              <Text tone="subdued">
                Store built with Hydrogen or another custom front end instead of an Online Store theme? Create a storefront key and hand your
                developer the guide. Theme stores do not need this.
              </Text>
              <InlineStack>
                <Button url="/app/headless">Set up headless storefront</Button>
              </InlineStack>
            </BlockStack>
          </Card>
        </Layout.Section>

        <Layout.Section>
          <Card>
            <BlockStack gap="300">
              <Text variant="headingMd" as="h2">Account</Text>
              <InlineStack align="space-between">
                <Text tone="subdued">Store ID</Text>
                <Text fontWeight="bold">{storeId}</Text>
              </InlineStack>
            </BlockStack>
          </Card>
        </Layout.Section>
      </Layout>
    </Page>
  );
}
