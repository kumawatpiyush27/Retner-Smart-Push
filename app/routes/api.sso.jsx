import { json } from "@remix-run/node";
import { authenticate } from "../shopify.server";
import { dashboardUrl } from "../backend.server";

// Returns a one-hour login link to the Retner SmartPush dashboard.
export const loader = async ({ request }) => {
    const { session } = await authenticate.admin(request);
    const view = new URL(request.url).searchParams.get("view") || undefined;
    return json({ url: dashboardUrl(session.shop, view) });
};
