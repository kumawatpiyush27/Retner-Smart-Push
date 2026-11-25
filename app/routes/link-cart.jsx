// POST https://<shop>/apps/push/link-cart — kept for storefront scripts that
// are still cached in shoppers' browsers. New scripts use /apps/push/track.
import { json } from "@remix-run/node";
import { relayProxyPost } from "../proxy-events.server";

export const loader = () => json({ ok: true, method: "POST required" });

export const action = ({ request }) => relayProxyPost(request, "/track", (body) => ({ ...body, event: "link" }));
