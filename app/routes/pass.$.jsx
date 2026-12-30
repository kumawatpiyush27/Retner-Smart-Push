// Retner Pass storefront API: POST https://<shop>/apps/push/pass/<action> (app proxy).
// Shopify signs the request, so the shop is known; the shopper is known by the
// login token in the body (the app proxy strips cookies). The backend owns codes,
// sessions and the contact; Shopify customers, addresses and orders are read and
// written here (app/pass-shopify.server.js).
import { json } from "@remix-run/node";
import { verifyStorefront, cors, preflight } from "../headless.server";
import { backendFetch } from "../backend.server";
import {
  accountData, deleteAddress, findOrCreateCustomer, markSmsConsent, moreOrders, saveAddress, setDefaultAddress, updateCustomer,
} from "../pass-shopify.server";

export const loader = async () => json({ status: "Active", method: "POST required" });

const clean = (v, n) => (typeof v === "string" ? v.replace(/[\u0000-\u001f\u007f]/g, " ").trim().slice(0, n) : "");
const VID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const TOKEN_RE = /^[A-Za-z0-9_-]{40,50}$/;
const EVENT_KINDS = ["view", "wb_view", "return"];

function clientIp(request) {
  // Never x-real-ip: behind the app proxy that is Shopify's server, shared by every shopper.
  const h = request.headers;
  return clean(h.get("x-shopify-client-ip") || (h.get("x-forwarded-for") || "").split(",")[0], 64);
}
const within = (promise, ms) => Promise.race([promise, new Promise((resolve) => setTimeout(() => resolve(null), ms))]);

// Shopify's app proxy does not hand a 5xx answer to the storefront: it puts its own error page in its place, so
// the shopper would read "Something went wrong" where our answer said why ("Email codes cannot be sent right
// now"). The message is in the body and `success` is false, so those go out as 409.
const proxyStatus = (status) => (status >= 500 ? 409 : status || 200);

// Passes the backend's answer on (its messages are written for the shopper).
function relayed(r, fallback) {
  const d = r.data || {};
  if (r.ok && d.success) return null;
  const out = { success: false, error: d.error && r.status !== 403 ? d.error : fallback || "Something went wrong. Please try again." };
  if (r.status === 403 && d.code === "plan") out.error = "Login is not available on this store right now.";
  for (const k of ["code", "retry_in", "tries_left"]) if (d[k] !== undefined) out[k] = d[k];
  return { body: out, status: r.status >= 400 && r.status < 600 ? r.status : 500 };
}

// Finds (or creates) the Shopify customer of a logged-in phone and tells the backend.
async function linkShopifyCustomer(shop, token, profile, consent) {
  const c = await findOrCreateCustomer(shop, { phone: profile.phone, firstName: profile.first_name, lastName: profile.last_name, consent });
  if (!c || !c.ok || !c.customer || !c.customer.id) return null;
  await backendFetch(shop, "/my-store/pass/link-customer", {
    method: "POST",
    body: { token, customer_id: c.customer.id, first_name: c.customer.first_name, last_name: c.customer.last_name, email: c.customer.email },
  }).catch(() => null);
  if (consent && !c.created) markSmsConsent(shop, c.customer.id).catch(() => null);
  return c;
}

async function sessionOf(shop, token) {
  if (!TOKEN_RE.test(token)) return { fail: { body: { success: false, error: "Please log in again.", code: "session" }, status: 401 } };
  const s = await backendFetch(shop, "/my-store/pass/session", { method: "POST", body: { token } });
  const fail = relayed(s, "Please log in again.");
  return fail ? { fail } : { profile: s.data.profile, customerId: s.data.session.customer_id || null, phone: s.data.session.phone || s.data.profile.phone || null, orderIds: s.data.session.order_ids || [], expiresAt: s.data.session.expires_at || null };
}

const handlers = {
  "otp/send": async ({ shop, data, request }) => {
    const r = await backendFetch(shop, "/my-store/pass/otp/send", {
      method: "POST",
      body: { phone: clean(data.phone, 30), country: clean(data.country, 2), channel: clean(data.channel, 12), client_ip: clientIp(request) },
    });
    return relayed(r, "We could not send the code. Please try again.")
      || { body: { success: true, via: r.data.via, to: r.data.to, expires_in: r.data.expires_in, resend_in: r.data.resend_in, other_channels: r.data.other_channels || [] } };
  },

  "otp/verify": async ({ shop, data, request }) => {
    const r = await backendFetch(shop, "/my-store/pass/otp/verify", {
      method: "POST",
      body: {
        phone: clean(data.phone, 30), country: clean(data.country, 2), code: clean(data.code, 6), vid: VID_RE.test(data.vid || "") ? data.vid : undefined,
        consent: data.consent === true, name: clean(data.name, 80) || undefined, back: data.back === true,
        page: clean(data.page, 300), client_ip: clientIp(request), user_agent: clean(request.headers.get("user-agent") || "", 300),
      },
    });
    const fail = relayed(r, "We could not check the code. Please try again.");
    if (fail) return fail;
    const d = r.data;
    // The Shopify customer is looked up now so the account page opens ready; a
    // slow Shopify answer never holds up the login (the account page retries).
    const linked = await within(linkShopifyCustomer(shop, d.token, d.profile, !!d.consented).catch((e) => { console.error("Pass link error:", e.message); return null; }), 6000);
    const profile = { ...d.profile };
    if (linked && linked.customer) {
      if (!profile.first_name) { profile.first_name = linked.customer.first_name; profile.last_name = linked.customer.last_name; profile.name = [profile.first_name, profile.last_name].filter(Boolean).join(" "); }
      if (!profile.email) profile.email = linked.customer.email;
    }
    delete profile.customer_id;
    return { body: { success: true, token: d.token, expires_at: d.expires_at, profile, after_login: d.after_login, new_customer: !!(linked && linked.created) } };
  },

  // Login without a code, only while the Retner team has no login channel connected. The number is not
  // proven, so the backend saves it as a lead and gives no session: nothing is read from or written to
  // Shopify here, and the answer carries only what the shopper typed.
  quick: async ({ shop, data, request }) => {
    const r = await backendFetch(shop, "/my-store/pass/quick", {
      method: "POST",
      body: {
        phone: clean(data.phone, 30), country: clean(data.country, 2), vid: VID_RE.test(data.vid || "") ? data.vid : undefined,
        consent: data.consent === true, name: clean(data.name, 80) || undefined, back: data.back === true,
        page: clean(data.page, 300), client_ip: clientIp(request), user_agent: clean(request.headers.get("user-agent") || "", 300),
      },
    });
    return relayed(r, "We could not log you in. Please try again.") || { body: { success: true, quick: true, first_name: clean(r.data.first_name || "", 80) } };
  },

  // "Welcome back" after a log out on the same device: is the login this browser kept still good? Nothing new is
  // created; a login that has ended or was revoked answers 401 and the popup sends a code as usual.
  resume: async ({ shop, data }) => {
    const s = await sessionOf(shop, clean(data.token, 60));
    if (s.fail) return s.fail;
    return { body: { success: true, first_name: clean(s.profile.first_name || "", 80), expires_at: s.expiresAt } };
  },

  me: async ({ shop, data }) => {
    const token = clean(data.token, 60);
    const s = await sessionOf(shop, token);
    if (s.fail) return s.fail;
    let customerId = s.customerId;
    if (!customerId) {
      const linked = await linkShopifyCustomer(shop, token, s.profile, false).catch(() => null);
      customerId = linked && linked.customer ? linked.customer.id : null;
    }
    const verifiedEmail = s.profile.email_verified ? s.profile.email : null;
    const mine = { verifiedEmail, phone: s.phone, orderIds: s.orderIds };
    let acc = await accountData(shop, customerId, mine);
    if (acc.gone) {
      // The customer was deleted or merged in Shopify: find them again by phone.
      const linked = await linkShopifyCustomer(shop, token, s.profile, false).catch(() => null);
      acc = await accountData(shop, linked && linked.customer ? linked.customer.id : null, mine);
    }
    const c = acc.customer || {};
    const profile = {
      first_name: s.profile.first_name || c.first_name || "", last_name: s.profile.first_name ? s.profile.last_name : c.last_name || "",
      phone: s.profile.phone, email: s.profile.email || c.email || "", email_verified: !!s.profile.email_verified,
    };
    profile.name = [profile.first_name, profile.last_name].filter(Boolean).join(" ");
    return { body: { success: true, profile, access: acc.access, addresses: acc.addresses, found_addresses: acc.foundAddresses || [], orders: acc.orders, more_order_ids: acc.moreOrderIds || [], shopify_error: !!acc.error } };
  },

  // "Show more orders": the next ids of the list `me` gave. Each order is checked against the session again.
  orders: async ({ shop, data }) => {
    const s = await sessionOf(shop, clean(data.token, 60));
    if (s.fail) return s.fail;
    if (!s.customerId) return { body: { success: false, error: "Orders are not available right now." }, status: 409 };
    const verifiedEmail = s.profile.email_verified ? s.profile.email : null;
    const r = await moreOrders(shop, s.customerId, { verifiedEmail, phone: s.phone }, Array.isArray(data.ids) ? data.ids.slice(0, 20) : []);
    return r.ok ? { body: { success: true, orders: r.orders } } : { body: { success: false, error: "We could not load more orders. Please try again." }, status: 409 };
  },

  name: async ({ shop, data }) => {
    const token = clean(data.token, 60);
    const body = { token, first_name: clean(data.first_name, 80), last_name: clean(data.last_name, 80) };
    const r = await backendFetch(shop, "/my-store/pass/name", { method: "POST", body });
    const fail = relayed(r, "We could not save your name.");
    if (fail) return fail;
    const customerId = r.data.profile.customer_id;
    if (customerId) await within(updateCustomer(shop, customerId, { firstName: body.first_name, lastName: body.last_name }).catch(() => null), 6000);
    const profile = { ...r.data.profile }; delete profile.customer_id;
    return { body: { success: true, profile } };
  },

  "email/send": async ({ shop, data, request }) => {
    const r = await backendFetch(shop, "/my-store/pass/email/send", { method: "POST", body: { token: clean(data.token, 60), email: clean(data.email, 200), client_ip: clientIp(request) } });
    return relayed(r, "We could not send the code. Please try again.") || { body: { success: true, to: r.data.to, expires_in: r.data.expires_in, resend_in: r.data.resend_in } };
  },

  "email/verify": async ({ shop, data }) => {
    const r = await backendFetch(shop, "/my-store/pass/email/verify", { method: "POST", body: { token: clean(data.token, 60), email: clean(data.email, 200), code: clean(data.code, 6) } });
    const fail = relayed(r, "We could not check the code. Please try again.");
    if (fail) return fail;
    const p = r.data.profile;
    // A proven email goes onto the Shopify customer. When another Shopify
    // customer already has it (guest orders), its orders are shown as well.
    if (p.customer_id) await within(updateCustomer(shop, p.customer_id, { email: p.email }).catch(() => null), 6000);
    const profile = { ...p }; delete profile.customer_id;
    return { body: { success: true, profile } };
  },

  "address/save": async ({ shop, data }) => {
    const s = await sessionOf(shop, clean(data.token, 60));
    if (s.fail) return s.fail;
    if (!s.customerId) return { body: { success: false, error: "Addresses are not available right now." }, status: 409 };
    const r = await saveAddress(shop, s.customerId, { id: clean(data.id, 120) || null, address: data.address && typeof data.address === "object" ? data.address : {}, makeDefault: data.make_default === true });
    return r.ok ? { body: { success: true } } : { body: { success: false, error: r.error }, status: r.denied ? 409 : 400 };
  },
  "address/delete": async ({ shop, data }) => {
    const s = await sessionOf(shop, clean(data.token, 60));
    if (s.fail) return s.fail;
    if (!s.customerId) return { body: { success: false, error: "Addresses are not available right now." }, status: 409 };
    const r = await deleteAddress(shop, s.customerId, clean(data.id, 120));
    return r.ok ? { body: { success: true } } : { body: { success: false, error: r.error }, status: r.denied ? 409 : 400 };
  },
  "address/default": async ({ shop, data }) => {
    const s = await sessionOf(shop, clean(data.token, 60));
    if (s.fail) return s.fail;
    if (!s.customerId) return { body: { success: false, error: "Addresses are not available right now." }, status: 409 };
    const r = await setDefaultAddress(shop, s.customerId, clean(data.id, 120));
    return r.ok ? { body: { success: true } } : { body: { success: false, error: r.error }, status: r.denied ? 409 : 400 };
  },

  // Counts for the merchant's dashboard (popup shown, shopper came back). Nothing personal, and never an error for the shopper.
  event: async ({ shop, data, request }) => {
    const kind = clean(data.kind, 12);
    if (!EVENT_KINDS.includes(kind)) return { body: { success: false }, status: 400 };
    const token = clean(data.token, 60);
    await backendFetch(shop, "/my-store/pass/event", { method: "POST", body: { kind, token: TOKEN_RE.test(token) ? token : undefined, client_ip: clientIp(request) } }).catch(() => null);
    return { body: { success: true } };
  },

  logout: async ({ shop, data }) => {
    await backendFetch(shop, "/my-store/pass/logout", { method: "POST", body: { token: clean(data.token, 60) } }).catch(() => null);
    return { body: { success: true } };
  },
};

export const action = async ({ request, params }) => {
  if (request.method === "OPTIONS") return preflight(request);
  if (request.method !== "POST") return json({ success: false, error: "Method not allowed" }, { status: 405 });
  const proxy = await verifyStorefront(request);
  if (!proxy) return json({ success: false, error: "Unauthorized" }, { status: 401 });
  // Shopper login runs on the Shopify storefront only; a headless key (public in that site's code) does not open it.
  if (proxy.headless) return cors(proxy, json({ success: false, error: "Not available" }, { status: 403 }));
  const name = String(params["*"] || "").replace(/\/+$/, "");
  const handler = Object.prototype.hasOwnProperty.call(handlers, name) ? handlers[name] : null;
  if (!handler) return cors(proxy, json({ success: false, error: "Not found" }, { status: 404 }));
  let data = {};
  try { data = await request.json(); } catch { data = {}; }
  if (!data || typeof data !== "object") data = {};
  try {
    const out = await handler({ shop: proxy.shop, data, request });
    return cors(proxy, json(out.body, { status: proxyStatus(out.status), headers: { "Cache-Control": "no-store" } }));
  } catch (e) {
    console.error("Pass route error:", e.message);
    return cors(proxy, json({ success: false, error: "Something went wrong. Please try again." }, { status: proxyStatus(500), headers: { "Cache-Control": "no-store" } }));
  }
};
