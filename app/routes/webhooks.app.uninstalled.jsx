import { authenticate } from "../shopify.server";
import db from "../db.server";
import { backendFetch } from "../backend.server";

export const action = async ({ request }) => {
  const { shop, topic } = await authenticate.webhook(request);

  console.log(`Received ${topic} webhook for ${shop}`);

  // Always delete, even when `session` is undefined. With expiring offline
  // tokens the library has to refresh an expired token before calling us, and
  // Shopify has already revoked the refresh token on uninstall, so `session`
  // comes back undefined even though rows still exist. deleteMany is
  // idempotent, so repeated deliveries of this webhook are harmless.
  await db.session.deleteMany({ where: { shop } });
  // Shopify ends the subscription on uninstall; the backend drops the plan to Free.
  try { await backendFetch(shop, "/my-store/billing-sync", { method: "POST", body: { status: "NONE", reason: "uninstalled", force: true } }); }
  catch (e) { console.error("billing-sync failed:", e.message); }

  return new Response();
};
