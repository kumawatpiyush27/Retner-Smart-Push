// POST https://<shop>/apps/push/subscribe  (Shopify app proxy)
// Saves a shopper's push subscription in Retner, which sends the welcome push.
import { json } from "@remix-run/node";
import { relayProxyPost } from "../proxy-events.server";

export const loader = async () => json({ status: "Active", method: "POST required" });

export const action = ({ request }) => relayProxyPost(request, "/subscribe");
