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
  DropZone,
  Thumbnail,
  Button,
} from "@shopify/polaris";
import { authenticate } from "../shopify.server";
import { backendFetch, backendUpload } from "../backend.server";

const IMAGE_TYPES = ["image/jpeg", "image/png", "image/webp"];
const MAX_UPLOAD = 2 * 1024 * 1024;

export const loader = async ({ request }) => {
  const { session } = await authenticate.admin(request);
  const res = await backendFetch(session.shop, "/details");
  return json({
    store: res.ok && res.data.success ? res.data.store : null,
    storeId: session.shop.split(".")[0],
    error: res.ok ? null : res.status === 404 ? "This store is not connected to Retner yet. Connect it in the Retner dashboard first." : "Could not load your settings. Please refresh the page.",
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

  const current = await backendFetch(session.shop, "/details");
  const store = current.ok && current.data.success ? current.data.store : {};
  const res = await backendFetch(session.shop, "/update-settings", {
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
  const { store, storeId, error } = useLoaderData();
  const result = useActionData();
  const submit = useSubmit();
  const navigation = useNavigation();
  const busy = navigation.state === "submitting";
  const uploading = busy && navigation.formData?.get("intent") === "upload_logo";

  const [storeName, setStoreName] = useState(store?.store_name || "");
  const [logoUrl, setLogoUrl] = useState(store?.logo_url || "");
  const [storeEmail, setStoreEmail] = useState(store?.store_email || "");
  const [directPromptEnabled, setDirectPromptEnabled] = useState(!!store?.direct_prompt_enabled);
  const [fileError, setFileError] = useState("");

  useEffect(() => {
    if (result?.uploadedUrl) setLogoUrl(result.uploadedUrl);
  }, [result]);

  const handleDrop = (_dropped, accepted, rejected) => {
    setFileError("");
    if (rejected.length) return setFileError("Only JPG, PNG and WebP images are supported.");
    const file = accepted[0];
    if (!file) return;
    if (file.size > MAX_UPLOAD) return setFileError("Image is too large. The maximum is 2 MB.");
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
                <BlockStack gap="200">
                  <Text as="p" fontWeight="medium">Notification logo</Text>
                  <InlineStack gap="400" blockAlign="center" wrap={false}>
                    <Thumbnail source={logoUrl || "https://cdn-icons-png.flaticon.com/512/733/733585.png"} alt="Logo" size="large" />
                    <Box minWidth="260px" width="100%">
                      <DropZone accept="image/jpeg,image/png,image/webp" type="image" allowMultiple={false} onDrop={handleDrop} disabled={uploading}>
                        <DropZone.FileUpload actionTitle={uploading ? "Uploading…" : "Upload logo"} actionHint="JPG, PNG or WebP · up to 2 MB · square works best" />
                      </DropZone>
                    </Box>
                  </InlineStack>
                  {fileError && <Text tone="critical">{fileError}</Text>}
                  <TextField label="Or paste an image link" value={logoUrl} onChange={setLogoUrl} autoComplete="off" placeholder="https://…"
                    helpText="Shown as the icon of every notification." connectedRight={logoUrl ? <Button onClick={() => setLogoUrl("")}>Remove</Button> : null} />
                </BlockStack>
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
