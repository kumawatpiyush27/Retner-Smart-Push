import { json } from "@remix-run/node";
import { authenticate } from "../shopify.server";
import { dashboardUrl } from "../backend.server";

// Link to the push channel in the Retner dashboard (the merchant logs in
// with their Retner account).
export const loader = async ({ request }) => {
  const { session } = await authenticate.admin(request);
  const view = new URL(request.url).searchParams.get("view") || undefined;
  return json({ url: dashboardUrl(session.shop, view) });
};
