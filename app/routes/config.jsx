// GET https://<shop>/apps/push/config — storefront popup settings.
// The backend owns the popup design (stores.popup_settings, migrated to v3 on
// read); it hands us a `storefront` object with only what the theme needs.
import { json } from "@remix-run/node";
import { db } from "../db.server";
import { verifyStorefront, cors, preflightAction } from "../headless.server";
import { backendFetch } from "../backend.server";
import { recordStorefrontHeartbeat } from "../storefront-status.server";

export const action = preflightAction;

export const loader = async ({ request }) => {
  const proxy = await verifyStorefront(request);
  if (!proxy) return json({ success: false }, { status: 401 });
  try {
    const [rows, popupRes] = await Promise.all([
      db.query(`SELECT direct_prompt_enabled, logo_url, store_name FROM stores WHERE store_id = $1`, [proxy.storeId]).catch(() => []),
      backendFetch(proxy.shop, "/my-store/popup").catch(() => ({ ok: false, data: {} })),
      recordStorefrontHeartbeat(proxy.storeId, db).catch(() => null),
    ]);
    const row = rows[0] || {};
    let popup = null;
    if (popupRes.ok && popupRes.data.success && popupRes.data.saved) {
      const d = popupRes.data;
      popup = d.storefront || { v: 3, brand: d.brand, push: d.push, lead: d.lead, icon: d.icon };
      // Plan locks are decided by the backend: "Powered/Secured by Retner" stays on
      // Free and after the trial; the lead popup only runs from Growth up.
      if (d.can_remove_branding === false) { if (popup.push) popup.push.show_brand = true; if (popup.lead) popup.lead.show_brand = true; }
      if (d.lead_popup_unlocked === false && popup.lead) popup.lead.enabled = false;
      // Smart popups collect numbers like the lead popup: same plan lock, and "Secured by Retner" follows the same rule.
      if (popup.smart && popup.smart.enabled) { if (d.lead_popup_unlocked === false) popup.smart = { enabled: false }; else if (d.can_remove_branding === false) popup.smart.show_brand = true; }
      // Older embeds (before the two-popup split) read a flat object.
      const lead = popup.lead || {};
      Object.assign(popup, popup.push || {}, { v: 3, push: popup.push, lead: popup.lead || null, brand: popup.brand || null, icon: popup.icon || null,
        collect: lead.enabled ? lead.collect : "none", collect_required: !!lead.required, consent_text: lead.consent_text || "", country: lead.country || "IN", reward_code: lead.reward_code || "" });
    }
    // Retner Pass (OTP login): only what the storefront script needs, and only when it can run.
    const pass = popupRes.ok && popupRes.data.pass && popupRes.data.pass.enabled && !proxy.headless ? popupRes.data.pass : null;
    return cors(proxy, json(
      { success: true, direct_prompt_enabled: !!row.direct_prompt_enabled, popup, pass, store_logo: row.logo_url || "", store_name: row.store_name || "" },
      { headers: { "Cache-Control": proxy.headless ? "private, max-age=300" : "public, max-age=300", Vary: "X-Retner-Key" } }
    ));
  } catch (e) {
    console.error("Config error:", e.message);
    return cors(proxy, json({ success: true, direct_prompt_enabled: false }));
  }
};
