// POST https://<shop>/apps/push/link-cart — kept for storefront scripts that
// are still cached in shoppers' browsers. New scripts use /apps/push/track.
import { json } from "@remix-run/node";
import { handleProxyEvent } from "../proxy-events.server";

export const loader = () => json({ ok: true, method: "POST required" });

export const action = ({ request }) => handleProxyEvent(request, (body) => ({ ...body, event: "link" }));
