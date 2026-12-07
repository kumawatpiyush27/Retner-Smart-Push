// Retner SmartPush for Hydrogen — copy this file to app/components/RetnerSmartPush.jsx
//
// Loads the Retner popup (push subscribe + lead form) on every page and keeps
// Retner in sync with the things a headless site does not expose on its own:
// the cart (for abandoned-cart reminders), the current product (browse
// abandonment / back in stock), the logged-in customer and client-side
// navigation. Nothing renders on the server, so it is safe in root.jsx.
//
//   <RetnerSmartPush storeKey="rsk_…" cart={cart} customer={customer} product={product} />
//
// Props
//   storeKey  (required) the storefront key from Retner SmartPush → Settings → Hydrogen / headless
//   cart      the Storefront API cart object (await it first, see root.jsx example) — optional
//   customer  the Customer Account API customer, or just its id — optional
//   product   the Storefront API product on product pages — optional
//   swPath    where your site serves the service worker, default "/retner-sw.js"
//   base      Retner app origin, default "https://retner-smart-push.vercel.app"
import {useEffect} from 'react';
import {useLocation} from '@remix-run/react';

const EMBED_ID = 'retner-smartpush-embed';

export function RetnerSmartPush({
  storeKey,
  cart = null,
  customer = null,
  product = null,
  swPath = '/retner-sw.js',
  base = 'https://retner-smart-push.vercel.app',
}) {
  const location = useLocation();

  // 1. Load the embed once (client only).
  useEffect(() => {
    if (!storeKey || typeof document === 'undefined') return;
    if (document.getElementById(EMBED_ID)) return;
    const s = document.createElement('script');
    s.id = EMBED_ID;
    s.src = `${base.replace(/\/$/, '')}/retner-embed.js`;
    s.async = true;
    s.dataset.key = storeKey;
    s.dataset.sw = swPath;
    document.body.appendChild(s);
  }, [storeKey, swPath, base]);

  // 2. Cart changes → abandoned cart tracking.
  useEffect(() => {
    whenReady((rp) => rp.setCart(cart));
  }, [cart]);

  // 3. Product pages → browse abandonment.
  useEffect(() => {
    whenReady((rp) => rp.setProduct(product));
  }, [product]);

  // 4. Logged-in customer → one contact across devices.
  useEffect(() => {
    const id = customer && typeof customer === 'object' ? customer.id : customer;
    whenReady((rp) => rp.identify(id || null));
  }, [customer]);

  // 5. Client-side navigation → page rules of the lead popup.
  useEffect(() => {
    whenReady((rp) => rp.page());
  }, [location.pathname]);

  return null;
}

// Runs fn as soon as the embed has loaded (it is async), at most ~10 s later.
function whenReady(fn, tries = 50) {
  if (typeof window === 'undefined') return;
  const rp = window.RetnerPush;
  if (rp && rp.__loaded) {
    fn(rp);
    return;
  }
  if (tries <= 0) return;
  setTimeout(() => whenReady(fn, tries - 1), 200);
}

export default RetnerSmartPush;
