// GET /app/contacts-export?filter=&q=  → CSV file from the backend (admin session required).
import { authenticate } from "../shopify.server";
import { appToken } from "../backend.server";

const BACKEND_URL = (process.env.RETNER_BACKEND_URL || "https://push-retner.vercel.app").replace(/\/$/, "");

export const loader = async ({ request }) => {
  const { session } = await authenticate.admin(request);
  const url = new URL(request.url);
  const qs = new URLSearchParams();
  if (url.searchParams.get("filter")) qs.set("filter", url.searchParams.get("filter"));
  if (url.searchParams.get("q")) qs.set("q", url.searchParams.get("q"));
  const res = await fetch(`${BACKEND_URL}/my-store/contacts.csv?${qs}`, { headers: { Authorization: `Bearer ${appToken(session.shop)}` } });
  const body = await res.text();
  return new Response(body, { status: res.ok ? 200 : 500, headers: { "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": `attachment; filename="contacts-${session.shop.split(".")[0]}.csv"` } });
};
