// node test/smoke-embed.mjs
// Loads public/retner-embed.js in headless Chrome against a fake Retner app,
// behind a Hydrogen-style Content-Security-Policy (script nonce, so inline
// onclick handlers would be blocked), and checks the whole shopper flow:
// config → subscribe popup → "Not now" → lead popup → submit → coupon shown,
// plus the RetnerPush.* bridge (Storefront API cart / product / customer).
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { execFile } from "node:child_process";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const CHROME = process.env.CHROME || "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const PORT = 45180;
const ORIGIN = `http://localhost:${PORT}`;        // the Retner app (API)
const PAGE_ORIGIN = `http://127.0.0.1:${PORT}`;    // the storefront: a different origin, so every call is cross-origin like on Hydrogen
const KEY = "rsk_" + "ab".repeat(16);
const embed = fs.readFileSync(path.join(root, "public/retner-embed.js"), "utf8");
const calls = [];

const CONFIG = {
  success: true, direct_prompt_enabled: false, store_logo: "", store_name: "Smoke Store",
  popup: {
    v: 3,
    push: { enabled: true, layout: "corner", position: "right", delay: 0, later_days: 1, title: "Hello from config", message: "m", allow_text: "Allow", show_brand: true },
    lead: { enabled: true, layout: "sheet", trigger: "after_push", delay: 0, later_days: 3, max_shows: 3, pages: "all", collect: "phone", required: true, country: "IN", title: "Get 10% off", button_text: "Get code", skip_text: "No thanks", consent_text: "I agree to get offers", show_brand: true },
    brand: null, icon: null,
  },
};

const PAGE = (nonce) => `<!DOCTYPE html><html><head><meta charset="utf-8"><title>Smoke</title></head><body>
<h1>Hydrogen-like page</h1>
<pre id="log"></pre>
<script nonce="${nonce}">
  // A device that already subscribed earlier (so tracking calls are sent).
  localStorage.setItem('retnerEndpoint', 'https://fcm.googleapis.com/fcm/send/smoke-endpoint-0123456789');
  function log(s) { document.getElementById('log').textContent += s + '\\n'; }
  // Load the embed the way the Hydrogen component does (dynamic script element).
  var s = document.createElement('script'); s.src = ${JSON.stringify(ORIGIN)} + '/retner-embed.js'; s.async = true;
  s.dataset.key = ${JSON.stringify(KEY)}; s.dataset.base = ${JSON.stringify(ORIGIN)}; s.dataset.sw = '/retner-sw.js';
  document.body.appendChild(s);
  function whenReady(fn, n) { if (window.RetnerPush && window.RetnerPush.__loaded) return fn(); if (n <= 0) return log('EMBED_NOT_LOADED'); setTimeout(function () { whenReady(fn, n - 1); }, 100); }
  whenReady(function () {
    log('loaded:' + !!document.getElementById('retnerPushRoot'));
    window.RetnerPush.setCart({ id: 'gid://shopify/Cart/Z2NwLXVzLWVhc3QxOjAxSE1TTUtFVEVTVA?key=abc', totalQuantity: 2,
      cost: { totalAmount: { amount: '49.50', currencyCode: 'INR' } },
      lines: { nodes: [{ id: 'gid://shopify/CartLine/1', quantity: 2, merchandise: { id: 'gid://shopify/ProductVariant/4455', title: 'Blue', price: { amount: '24.75' }, image: { url: 'https://cdn.shopify.com/x.jpg' }, product: { id: 'gid://shopify/Product/9988', title: 'Tee', handle: 'tee' } } }] } });
    window.RetnerPush.setProduct({ id: 'gid://shopify/Product/9988', title: 'Tee', handle: 'tee', featuredImage: { url: 'https://cdn.shopify.com/x.jpg' }, variants: { nodes: [{ id: 'gid://shopify/ProductVariant/4455', price: { amount: '24.75' } }] } });
    window.RetnerPush.identify('gid://shopify/Customer/123');
    setTimeout(function () {
      log('storeName:' + document.querySelector('#retnerPushRoot .rp-store').textContent);
      log('pushTitle:' + document.getElementById('retnerPopupTitle').textContent);
      log('pushActive:' + document.getElementById('retnerPushPopup').classList.contains('active'));
      document.querySelector('#retnerPushPopup [data-rp-click="handleRetnerClose()"]').click();
      setTimeout(function () {
        log('leadActive:' + document.getElementById('retnerLeadPopup').classList.contains('active'));
        document.getElementById('retnerLeadInput').value = '9876543210';
        document.getElementById('retnerConsentBox').checked = true;
        document.querySelector('#retnerLeadPopup [data-rp-click="handleRetnerLeadSubmit()"]').click();
        setTimeout(function () {
          log('leadSuccessShown:' + (document.getElementById('retnerLeadSuccess').style.display === 'block'));
          log('code:' + document.getElementById('retnerSuccessCode').textContent);
          log('captured:' + !!localStorage.getItem('retnerLeadCaptured'));
          log('DONE');
        }, 1500);
      }, 800);
    }, 1200);
  }, 50);
</script></body></html>`;

const server = http.createServer((req, res) => {
  const url = new URL(req.url, ORIGIN);
  let body = "";
  req.on("data", (c) => (body += c));
  req.on("end", () => {
    calls.push({ method: req.method, path: url.pathname, key: url.searchParams.get("key"), origin: req.headers.origin || null, ct: req.headers["content-type"] || null, body: body ? JSON.parse(body) : null });
    const jsonOut = (o) => { res.writeHead(200, { "Content-Type": "application/json", "Access-Control-Allow-Origin": PAGE_ORIGIN, Vary: "Origin" }); res.end(JSON.stringify(o)); };
    if (url.pathname === "/") {
      const nonce = "n0nce123";
      res.writeHead(200, {
        "Content-Type": "text/html",
        // Hydrogen-like: scripts only by nonce or from allowed origins, no inline handlers.
        "Content-Security-Policy": `default-src 'self'; script-src 'nonce-${nonce}' ${ORIGIN}; style-src 'self' 'unsafe-inline'; connect-src 'self' ${ORIGIN}; img-src 'self' data: https://cdn.shopify.com https://push-retner.vercel.app; worker-src 'self'`,
      });
      return res.end(PAGE(nonce));
    }
    if (url.pathname === "/retner-embed.js") { res.writeHead(200, { "Content-Type": "application/javascript" }); return res.end(embed); }
    if (url.pathname === "/config") return jsonOut(CONFIG);
    if (url.pathname === "/lead") return jsonOut({ success: true, contact_id: 7, consented: ["whatsapp"], reward: { code: "SMOKE10", type: "percent", value: 10 } });
    if (["/track", "/identify", "/subscribe"].includes(url.pathname)) return jsonOut({ ok: true, success: true });
    res.writeHead(404); res.end("nope");
  });
});

function runChrome() {
  return new Promise((resolve, reject) => {
    const profile = fs.mkdtempSync(path.join(os.tmpdir(), "retner-smoke-"));
    execFile(CHROME, ["--headless=new", "--disable-gpu", "--no-first-run", "--no-sandbox", `--user-data-dir=${profile}`, "--virtual-time-budget=12000", "--dump-dom", `${PAGE_ORIGIN}/`],
      { timeout: 60000, maxBuffer: 50e6 }, (err, stdout, stderr) => { fs.rmSync(profile, { recursive: true, force: true }); if (err && !stdout) return reject(new Error(stderr || err.message)); resolve(stdout); });
  });
}

const failures = [];
const check = (cond, msg) => { if (!cond) failures.push(msg); console.log(`${cond ? "ok " : "FAIL"} ${msg}`); };

if (!fs.existsSync(CHROME)) { console.log("Chrome not found, smoke test skipped"); process.exit(0); }
await new Promise((r) => server.listen(PORT, r));
let dom = "";
try { dom = await runChrome(); } finally { server.close(); }

const logText = (dom.match(/<pre id="log">([\s\S]*?)<\/pre>/) || [, ""])[1];
const log = Object.fromEntries(logText.trim().split("\n").filter((l) => l.includes(":")).map((l) => [l.slice(0, l.indexOf(":")), l.slice(l.indexOf(":") + 1)]));
console.log("page log:", log);
console.log("calls:", calls.map((c) => `${c.method} ${c.path} key=${c.key ? "yes" : "no"} origin=${c.origin}`).join("\n"));
const by = (p) => calls.filter((c) => c.path === p);

check(log.loaded === "true", "embed mounted its markup");
check(by("/config").length >= 1 && by("/config")[0].key === KEY && by("/config")[0].origin === PAGE_ORIGIN, "config fetched cross-origin with key + Origin header");
check(log.storeName === "Smoke Store", "store name from config applied");
check(log.pushTitle === "Hello from config", "subscribe popup uses the app design, not the defaults");
check(log.pushActive === "true", "subscribe popup opened (delay 0)");
check(log.leadActive === "true", "lead popup opened after Not now (click via data-rp-click under CSP)");
const lead = by("/lead")[0];
check(!!lead && lead.body.phone === "9876543210" && lead.body.consent === true && lead.body.page === "/" && lead.body.customer_id === "123", "lead posted with phone, consent, page, customer id");
check(!!lead && lead.ct && lead.ct.startsWith("text/plain") && lead.key === KEY, "lead POST is a simple request (text/plain + ?key=)");
check(log.leadSuccessShown === "true" && log.code === "SMOKE10" && log.captured === "true", "coupon shown and lead marked captured");
const cart = by("/track").find((c) => c.body.event === "cart");
check(!!cart && cart.body.cart.token === "Z2NwLXVzLWVhc3QxOjAxSE1TTUtFVEVTVA" && cart.body.cart.total_price === 4950 && cart.body.cart.currency === "INR" && cart.body.cart.items[0].variant_id === 4455 && cart.body.cart.items[0].product_id === 9988 && cart.body.cart.items[0].url === "/products/tee", "Storefront API cart converted to cart.js shape (token without ?key, cents, numeric ids)");
const pv = by("/track").find((c) => c.body.event === "product_view");
check(!!pv && pv.body.product.id === 9988 && pv.body.product.variant_id === 4455 && pv.body.product.price === 2475, "product view sent from setProduct");
check(by("/track").some((c) => c.body.event === "visit"), "visit tracked for an existing subscriber");
const idf = by("/identify")[0];
check(!!idf && idf.body.customerId === "123" && idf.body.endpoint.includes("smoke-endpoint"), "identify sent with numeric customer id");
check(calls.every((c) => ["/", "/retner-embed.js", "/favicon.ico"].includes(c.path) || (c.key === KEY && c.origin === PAGE_ORIGIN)), "every API call carries the key and the storefront Origin");

if (failures.length) { console.log(`\n${failures.length} check(s) failed`); process.exit(1); }
console.log("\nALL PASSED");
