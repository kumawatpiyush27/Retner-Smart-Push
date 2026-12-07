// GET /cron/rewards — safety net for unique coupon codes (see rewards.server.js):
// every store that still has `shopify_pending` rewards gets them created now.
// Vercel calls this on the schedule in vercel.json with Authorization: Bearer CRON_SECRET.
import { json } from "@remix-run/node";
import prisma from "../db.server";
import { syncPendingRewards } from "../rewards.server";

export const loader = async ({ request }) => {
  const secret = process.env.CRON_SECRET;
  if (!secret) return json({ ok: false, error: "CRON_SECRET is not set" }, { status: 503 });
  if (request.headers.get("authorization") !== `Bearer ${secret}`) return json({ ok: false }, { status: 401 });
  const sessions = await prisma.session.findMany({ where: { isOnline: false }, select: { shop: true }, distinct: ["shop"], take: 500 });
  const started = Date.now();
  const report = [];
  for (const { shop } of sessions) {
    if (Date.now() - started > 50_000) { report.push({ shop, skipped: "time budget" }); continue; }
    try {
      const s = await syncPendingRewards(shop, { limit: 100 });
      if (s.pending) report.push({ shop, pending: s.pending, synced: s.synced, failed: s.failed, needsScope: s.needsScope });
    } catch (e) { report.push({ shop, error: e.message }); }
  }
  return json({ ok: true, shops: sessions.length, stores_with_pending: report.length, report });
};
