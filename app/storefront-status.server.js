// Storefront helpers. Whether the Retner app embed is live on the store is
// judged by the backend (GET /api/push/app/automations returns `storefront`).

// Opens the theme editor with the Retner app embed (blocks/popup.liquid)
// switched on. Format: activateAppId={client_id}/{block file name}.
export function themeEditorUrl(shop) {
  return `https://${shop}/admin/themes/current/editor?context=apps&activateAppId=${process.env.SHOPIFY_API_KEY}/popup`;
}
