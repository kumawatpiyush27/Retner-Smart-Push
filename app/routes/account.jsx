// The shopper's account page of Retner Pass: https://<shop>/apps/push/account
// (app proxy, rendered inside the store's theme). The page itself is an empty
// shell: the storefront script (retner-pass.js, loaded by the app embed) draws
// the profile, addresses and orders after checking the login token, or opens
// the login popup when nobody is logged in.
import { verifyStorefront } from "../headless.server";

const SHELL = `<div id="retner-pass-account" data-retner-pass-account style="min-height:60vh;max-width:1100px;margin:0 auto;padding:24px 16px">
  <p id="retner-pass-account-wait" style="text-align:center;color:#6b7280;font:15px/1.5 -apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;padding:60px 0">Loading your account…</p>
</div>
<script>
  window.__retnerPassAccount = true;
  setTimeout(function () {
    var w = document.getElementById('retner-pass-account-wait');
    if (w && !window.RetnerPass) w.innerHTML = 'Your account cannot be shown right now. <a href="/account" style="color:inherit;text-decoration:underline">Open the store account page</a>';
  }, 8000);
</script>`;

export const loader = async ({ request }) => {
  const ctx = await verifyStorefront(request);
  if (!ctx) return new Response("Unauthorized", { status: 401 });
  if (ctx.headless) return new Response("Not available on headless storefronts yet.", { status: 404 });
  return new Response(SHELL, { headers: { "Content-Type": "application/liquid", "Cache-Control": "no-store" } });
};
