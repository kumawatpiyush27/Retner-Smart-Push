// Retner SmartPush order detection pixel.
// Tells Retner which push subscriber placed an order, so cart reminders stop
// immediately and recovered revenue is measured. Handles Shopify checkout
// (checkout_completed) and GoKwik checkout (gokwik_purchase_event, published
// by GoKwik's script with Shopify.analytics.publish).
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
