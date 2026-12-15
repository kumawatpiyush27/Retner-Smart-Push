// Retner SmartPush order detection pixel.
// Tells Retner which push subscriber placed an order, so cart reminders stop
// immediately and recovered revenue is measured. Handles Shopify checkout
// (checkout_completed) and GoKwik checkout (gokwik_purchase_event, published
// by GoKwik's script with Shopify.analytics.publish).
// Also sends checkout steps for the visitor timeline (see below).
// Sends no names, emails, phones or addresses.
import { register } from "@shopify/web-pixels-extension";

const COLLECTOR_URL = "https://retner-smart-push.vercel.app/pixel";

register(({ analytics, browser, init }) => {
  const shop = init && init.data && init.data.shop ? init.data.shop.myshopifyDomain : null;

  async function identity() {
    let endpoint = null;
    let cartToken = null;
    try { endpoint = await browser.localStorage.getItem("retnerEndpoint"); } catch (e) { endpoint = null; }
    try { cartToken = await browser.cookie.get("cart"); } catch (e) { cartToken = null; }
    return { endpoint, cartToken };
  }

  async function send(payload) {
    // A string body is sent as text/plain: no CORS preflight from the sandbox.
    await fetch(COLLECTOR_URL, { method: "POST", keepalive: true, body: JSON.stringify(payload) });
  }

  // ---------------------------------------------------------- visitor timeline
  // Shopify checkout steps for the visitor id that retner-events.js put in this
  // browser. No phone, email or address is sent: the backend learns who the
  // shopper is from Shopify's checkout webhook instead.
  const RE_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  async function visitorId() {
    let v = null;
    try { v = await browser.localStorage.getItem("_rtnr_vid"); } catch (e) { v = null; }
    if (!v || !RE_UUID.test(v)) { try { v = await browser.cookie.get("_rtnr_vid"); } catch (e) { v = null; } }
    return v && RE_UUID.test(v) ? v : null;
  }
  // Shopify's browser id for the storefront script (retner-events.js reads
  // _rtnr_cid; the _shopify_y cookie it used is gone since 2026). Written only
  // where the script already gave this browser a visitor id (analytics consent).
  let cidSaved = false;
  analytics.subscribe("page_viewed", async (event) => {
    try {
      if (cidSaved || !event || !event.clientId || !(await visitorId())) return;
      const cur = await browser.localStorage.getItem("_rtnr_cid");
      if (cur !== event.clientId) await browser.localStorage.setItem("_rtnr_cid", String(event.clientId).slice(0, 100));
      cidSaved = true;
    } catch (e) {
      // storage not available in this sandbox
    }
  });

  function checkoutProps(checkout) {
    const total = checkout.totalPrice || {};
    return {
      checkout_token: checkout.token || null,
      cart_value: total.amount !== undefined && total.amount !== null ? Number(total.amount) : null,
      currency: total.currencyCode || checkout.currencyCode || null,
      item_count: (checkout.lineItems || []).reduce((n, l) => n + (l.quantity || 0), 0),
    };
  }
  const STEPS = {
    checkout_started: "checkout_started",
    checkout_contact_info_submitted: "contact_entered",
    checkout_address_info_submitted: "address_entered",
    payment_info_submitted: "payment_selected",
    checkout_completed: "order_placed",
  };
  Object.keys(STEPS).forEach((name) => {
    analytics.subscribe(name, async (event) => {
      try {
        const vid = await visitorId();
        if (!shop || !vid) return; // no storefront consent or no Retner script on this store
        const checkout = (event && event.data && event.data.checkout) || {};
        const props = checkoutProps(checkout);
        if (name === "checkout_address_info_submitted") props.country = (checkout.shippingAddress || {}).countryCode || null;
        if (name === "checkout_completed" && checkout.order && checkout.order.id) props.order_id = String(checkout.order.id);
        const loc = event && event.context && event.context.document && event.context.document.location;
        const nav = init && init.context && init.context.navigator;
        await send({
          event: "visitor", shop, vid, cid: (event && event.clientId) || null, ua: (nav && nav.userAgent) || null,
          events: [{ id: event && event.id, type: STEPS[name], ts: event && event.timestamp, url: loc ? loc.href : null, props }],
        });
      } catch (e) {
        // Never break checkout analytics because of Retner.
      }
    });
  });

  analytics.subscribe("checkout_completed", async (event) => {
    try {
      const checkout = (event && event.data && event.data.checkout) || {};
      const order = checkout.order || {};
      if (!shop || !order.id) return;
      const { endpoint, cartToken } = await identity();
      if (!endpoint && !cartToken) return; // not a Retner push subscriber

      const total = checkout.totalPrice || {};
      await send({
        event: "order",
        source: "shopify_checkout",
        shop,
        endpoint,
        cartToken,
        checkoutToken: checkout.token || null,
        orderId: order.id,
        total: total.amount,
        currency: total.currencyCode || checkout.currencyCode || null,
        items: (checkout.lineItems || []).slice(0, 50).map((line) => {
          const variant = line.variant || {};
          return { variant_id: variant.id || null, product_id: variant.product ? variant.product.id : null, quantity: line.quantity, title: line.title };
        }),
      });
    } catch (e) {
      // Never break checkout analytics because of Retner.
    }
  });

  analytics.subscribe("gokwik_purchase_event", async (event) => {
    try {
      const r = (event && event.customData) || {};
      const orderId = r.moid || r.orderName;
      if (!shop || !orderId) return;
      const cart = r.cart || {};
      const { endpoint, cartToken } = await identity();
      if (!endpoint && !cart.token && !cartToken) return;

      let total = Number(r.finalPayablePrice);
      if (!(total > 0)) total = Number(cart.original_total_price) / 100;
      await send({
        event: "order",
        source: "gokwik",
        shop,
        endpoint,
        cartToken: cart.token || cartToken,
        orderId: String(orderId),
        total: Number.isFinite(total) ? total : 0,
        currency: "INR",
        items: (cart.items || []).slice(0, 50).map((i) => ({
          variant_id: i.variant_id || i.id, product_id: i.product_id, quantity: i.quantity, title: i.product_title || i.title,
        })),
      });
    } catch (e) {
      // ignore
    }
  });
});
