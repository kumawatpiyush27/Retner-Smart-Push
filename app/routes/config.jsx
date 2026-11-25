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
    const [rows] = await Promise.all([
      prisma.$queryRawUnsafe(
        `SELECT direct_prompt_enabled FROM stores WHERE store_id = $1`,
        proxy.storeId
      ),
      recordStorefrontHeartbeat(proxy.storeId, prismaDb(prisma)),
    ]);
    return json(
      { success: true, direct_prompt_enabled: !!(rows[0] && rows[0].direct_prompt_enabled) },
      { headers: { "Cache-Control": "public, max-age=300" } }
    );
  } catch (e) {
    console.error("Config error:", e.message);
    return json({ success: true, direct_prompt_enabled: false });
  }
};
