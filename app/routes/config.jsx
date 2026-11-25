// GET https://<shop>/apps/push/config — storefront popup settings (and the
// backend records that the theme embed is live on this store).
import { json } from "@remix-run/node";
import { verifyAppProxy } from "../app-proxy.server";
import { backendFetch } from "../backend.server";

export const loader = async ({ request }) => {
  const proxy = verifyAppProxy(request);
  if (!proxy) return json({ success: false }, { status: 401 });
  try {
    const r = await backendFetch(proxy.shop, "/config");
    if (r.ok && r.data && r.data.success) {
      return json(r.data, { headers: { "Cache-Control": "public, max-age=300" } });
    }
  } catch (e) {
    console.error("Config error:", e.message);
  }
  return json({ success: true, direct_prompt_enabled: false });
};
