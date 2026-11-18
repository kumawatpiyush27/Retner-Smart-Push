// Retner SmartPush order detection pixel.
// On checkout_completed it tells Retner which push subscriber placed the
// order, so cart reminders stop immediately and recovered revenue is measured.
// Sends no names, emails, phones or addresses.
import { register } from "@shopify/web-pixels-extension";

const COLLECTOR_URL = "https://retner-smart-push.vercel.app/pixel";

register(({ analytics, browser, init }) => {
  const shop = init && init.data && init.data.shop ? init.data.shop.myshopifyDomain : null;

  analytics.subscribe("checkout_completed", async (event) => {
    try {
      const checkout = (event && event.data && event.data.checkout) || {};
      const order = checkout.order || {};
      if (!shop || !order.id) return;

      let endpoint = null;
      let cartToken = null;
      try { endpoint = await browser.localStorage.getItem("retnerEndpoint"); } catch (e) { endpoint = null; }
      try { cartToken = await browser.cookie.get("cart"); } catch (e) { cartToken = null; }
      if (!endpoint && !cartToken) return; // not a Retner push subscriber

      const total = checkout.totalPrice || {};
      const items = (checkout.lineItems || []).slice(0, 50).map((line) => {
        const variant = line.variant || {};
        return {
          variant_id: variant.id || null,
          product_id: variant.product ? variant.product.id : null,
          quantity: line.quantity,
          title: line.title,
        };
      });

      // A string body is sent as text/plain: no CORS preflight from the sandbox.
      await fetch(COLLECTOR_URL, {
        method: "POST",
        keepalive: true,
        body: JSON.stringify({
          event: "order",
          shop,
          endpoint,
          cartToken,
          checkoutToken: checkout.token || null,
          orderId: order.id,
          total: total.amount,
          currency: total.currencyCode || checkout.currencyCode || null,
          items,
        }),
      });
    } catch (e) {
      // Never break checkout analytics because of Retner.
    }
  });
});
