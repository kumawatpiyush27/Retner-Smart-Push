// GET https://<shop>/apps/push/config — storefront popup settings.
import { json } from "@remix-run/node";
import prisma from "../db.server";
import { verifyAppProxy } from "../app-proxy.server";
import { recordStorefrontHeartbeat } from "../storefront-status.server";
import { prismaDb } from "../tracking.server";

export const loader = async ({ request }) => {
  const proxy = verifyAppProxy(request);
  if (!proxy) return json({ success: false }, { status: 401 });
  try {
    let rows;
    try {
      [rows] = await Promise.all([
        prisma.$queryRawUnsafe(`SELECT direct_prompt_enabled, popup_settings, logo_url FROM stores WHERE store_id = $1`, proxy.storeId),
        recordStorefrontHeartbeat(proxy.storeId, prismaDb(prisma)),
      ]);
    } catch (e) {
      // popup_settings column not created yet (first store before any design was saved)
      [rows] = await Promise.all([
        prisma.$queryRawUnsafe(`SELECT direct_prompt_enabled, logo_url FROM stores WHERE store_id = $1`, proxy.storeId),
        recordStorefrontHeartbeat(proxy.storeId, prismaDb(prisma)),
      ]);
    }
    const row = rows[0] || {};
    let popup = row.popup_settings;
    if (typeof popup === "string") { try { popup = JSON.parse(popup); } catch { popup = null; } }
    // The popup design chosen in the app (null = use the theme editor settings).
    // v2 rows ({push, lead}) are also flattened so storefronts still running the
    // single-popup embed keep showing the chosen subscribe design.
    let out = popup || null;
    if (popup && popup.v === 2 && popup.push) {
      const lead = popup.lead || {};
      out = Object.assign({}, popup.push, { v: 2, push: popup.push, lead: popup.lead || null,
        collect: lead.enabled ? lead.collect : "none", collect_required: !!lead.required, consent_text: lead.consent_text || "", country: lead.country || "IN", reward_code: lead.reward_code || "" });
    }
    return json(
      { success: true, direct_prompt_enabled: !!row.direct_prompt_enabled, popup: out, store_logo: row.logo_url || "" },
      { headers: { "Cache-Control": "public, max-age=300" } }
    );
  } catch (e) {
    console.error("Config error:", e.message);
    return json({ success: true, direct_prompt_enabled: false });
  }
};
