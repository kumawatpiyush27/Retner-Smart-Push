// Retner SmartPush for Hydrogen — copy this file to app/routes/retner-sw[.]js.jsx
//
// Serves the Retner push service worker from YOUR domain at /retner-sw.js.
// Browsers only accept a service worker from the site's own origin, so this
// route fetches the current worker from Retner and passes it through. The
// worker shows notifications and opens the right page when one is clicked;
// it never touches your pages, cache or cart.
const RETNER_SW_URL = 'https://retner-smart-push.vercel.app/sw.js';

export async function loader() {
  let body = '';
  try {
    const res = await fetch(RETNER_SW_URL, {headers: {Accept: 'application/javascript'}});
    if (res.ok) body = await res.text();
  } catch (e) {
    body = '';
  }
  if (!body) {
    // Retner unreachable: keep an already-installed worker alive, do nothing else.
    body = '/* Retner SmartPush service worker unavailable right now */';
  }
  return new Response(body, {
    status: 200,
    headers: {
      'Content-Type': 'application/javascript; charset=utf-8',
      'Service-Worker-Allowed': '/',
      'Cache-Control': 'public, max-age=0, must-revalidate',
    },
  });
}
