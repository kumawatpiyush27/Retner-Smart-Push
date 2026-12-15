// POST https://<shop>/apps/push/e  (Shopify app proxy -> /e)
// Storefront visitor events from retner-events.js, for every visitor (not only
// push subscribers); relayed to the backend collector. See visitor-events.server.js.
import { relayEvents } from "../visitor-events.server";

export const loader = () => new Response(null, { status: 405 });

export const action = ({ request }) => relayEvents(request);
