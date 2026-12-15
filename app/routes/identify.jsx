// POST https://<shop>/apps/push/identify — a logged-in shopper on a known device,
// or a push subscriber's browser linking its visitor id. See visitor-events.server.js.
import { json } from "@remix-run/node";
import { identify } from "../visitor-events.server";

export const loader = async () => json({ status: "Active", method: "POST required" });

export const action = ({ request }) => identify(request);
