// One image field, three ways to fill it: upload a file, paste an image
// link, or pick an image uploaded before (library = GET /my-store/media).
// Upload goes through the route's action ("upload_logo" / onUpload).
import { useState } from "react";
import { BlockStack, InlineStack, Text, Button, ButtonGroup, DropZone, TextField, Thumbnail, Box } from "@shopify/polaris";

export const IMAGE_TYPES = ["image/jpeg", "image/png", "image/webp"];
export const MAX_UPLOAD = 2 * 1024 * 1024;
const PLACEHOLDER = "https://cdn-icons-png.flaticon.com/512/733/733585.png";

export default function ImagePicker({ label = "Image", value, onChange, library = [], onUpload, uploading = false, hint = "JPG, PNG or WebP · up to 2 MB" }) {
  const [mode, setMode] = useState("upload");
  const [link, setLink] = useState("");
  const [error, setError] = useState("");

  const handleDrop = (_dropped, accepted, rejected) => {
    setError("");
    if (rejected.length) return setError("Only JPG, PNG and WebP images are supported.");
    const file = accepted[0];
    if (!file) return;
    if (file.size > MAX_UPLOAD) return setError("Image is too large. The maximum is 2 MB.");
    onUpload(file);
  };
  const useLink = () => {
    const u = link.trim();
    if (!/^https:\/\/.{3,490}$/.test(u)) return setError("Please use a link that starts with https://");
    setError("");
    onChange(u);
  };

  return (
    <BlockStack gap="200">
      <Text as="p" fontWeight="medium">{label}</Text>
      <InlineStack gap="400" blockAlign="start" wrap={false}>
        <Thumbnail source={value || PLACEHOLDER} alt="" size="large" />
        <Box width="100%" minWidth="240px">
          <BlockStack gap="200">
            <ButtonGroup variant="segmented">
              <Button pressed={mode === "upload"} onClick={() => setMode("upload")}>Upload</Button>
              <Button pressed={mode === "link"} onClick={() => setMode("link")}>Image link</Button>
              <Button pressed={mode === "library"} onClick={() => setMode("library")}>Choose from library</Button>
            </ButtonGroup>
            {mode === "upload" && (
              <DropZone accept="image/jpeg,image/png,image/webp" type="image" allowMultiple={false} onDrop={handleDrop} disabled={uploading}>
                <DropZone.FileUpload actionTitle={uploading ? "Uploading…" : "Upload image"} actionHint={hint} />
              </DropZone>
            )}
            {mode === "link" && (
              <TextField label="Image address" labelHidden value={link} onChange={setLink} autoComplete="off" placeholder="https://yourstore.com/images/logo.png"
                connectedRight={<Button onClick={useLink}>Use link</Button>} helpText="A public https link to a JPG, PNG or WebP image." />
            )}
            {mode === "library" && (
              library.length ? (
                <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(84px, 1fr))", gap: 8, maxHeight: 220, overflowY: "auto" }}>
                  {library.map((img) => (
                    <button key={img.id} type="button" onClick={() => { setError(""); onChange(img.url); }} title={`${img.purpose || "image"} · ${img.width || "?"}×${img.height || "?"}`}
                      style={{ border: value === img.url ? "2px solid #2563eb" : "2px solid transparent", borderRadius: 8, padding: 0, background: "#f3f4f6", cursor: "pointer", overflow: "hidden" }}>
                      <img src={img.url} alt="" loading="lazy" style={{ width: "100%", aspectRatio: "3 / 2", objectFit: "cover", display: "block" }} />
                    </button>
                  ))}
                </div>
              ) : (
                <Text tone="subdued" variant="bodySm">No images yet. Upload one and it appears here next time.</Text>
              )
            )}
            {error && <Text tone="critical" variant="bodySm">{error}</Text>}
            {value && (
              <InlineStack gap="200" blockAlign="center">
                <Text tone="subdued" variant="bodySm" truncate>{value}</Text>
                <Button variant="plain" tone="critical" onClick={() => onChange("")}>Remove</Button>
              </InlineStack>
            )}
          </BlockStack>
        </Box>
      </InlineStack>
    </BlockStack>
  );
}
