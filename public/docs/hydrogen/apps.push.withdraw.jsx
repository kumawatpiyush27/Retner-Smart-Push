// Retner SmartPush for Hydrogen (optional) — copy to app/routes/apps.push.withdraw.jsx
//
// On theme stores the "stop marketing messages" page lives at
// https://yourbrand.com/apps/push/withdraw. Retner's consent texts and
// privacy notes point there, so this route keeps that address working by
// sending visitors to the same page hosted by Retner for your store.
import {redirect} from '@shopify/remix-oxygen';

// Paste your storefront key (Retner SmartPush → Settings → Hydrogen / headless).
const RETNER_STORE_KEY = 'rsk_YOUR_KEY_HERE';

export async function loader() {
  return redirect(`https://retner-smart-push.vercel.app/withdraw?key=${encodeURIComponent(RETNER_STORE_KEY)}`, 302);
}
