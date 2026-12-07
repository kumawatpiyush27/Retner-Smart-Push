// Builds public/retner-embed.js, the popup for headless storefronts (Hydrogen etc.).
//
// The theme app extension (extensions/push-notification-popup/blocks/popup.liquid)
// stays the single source of truth for the popup's CSS, markup and behaviour:
// this script lifts those three parts out of the Liquid file, swaps the few
// Shopify-only bits (app proxy URLs, window.Shopify, Liquid settings) for the
// headless core in scripts/embed-core.js, and writes one self-contained file.
//
//   node scripts/build-embed.mjs            # run after every popup.liquid change
//
// Every replacement below asserts how many times it matches, so a change in
// popup.liquid that would silently break the headless build fails loudly here.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const liquidPath = path.join(root, "extensions/push-notification-popup/blocks/popup.liquid");
const corePath = path.join(root, "scripts/embed-core.js");
const outPath = path.join(root, "public/retner-embed.js");

const liquid = fs.readFileSync(liquidPath, "utf8");
const core = fs.readFileSync(corePath, "utf8");
const version = new Date().toISOString().slice(0, 10).replace(/-/g, "") + "-" + String(Date.now()).slice(-4);

function replaceN(src, from, to, n, label) {
  const parts = src.split(from);
  if (parts.length - 1 !== n) throw new Error(`${label}: expected ${n} match(es) of ${JSON.stringify(from.slice(0, 70))}, found ${parts.length - 1}`);
  return parts.join(to);
}
function between(src, start, end, label) {
  const a = src.indexOf(start);
  const b = src.indexOf(end, a + start.length);
  if (a < 0 || b < 0) throw new Error(`${label}: markers not found`);
  return src.slice(a + start.length, b);
}
function assertClean(s, label) {
  for (const bad of ["{{", "{%", "/apps/push", "ShopifyAnalytics", "preview_theme_id"]) {
    if (s.includes(bad)) throw new Error(`${label}: still contains ${bad}`);
  }
}

// Defaults of the theme block (schema at the bottom of popup.liquid). The app's
// saved design replaces them as soon as /config answers.
const D = { title: "Stay Updated! 🔔", message: "Subscribe for exclusive deals, restocks & flash sales!", btn_text: "Allow Notifications", offer_text: "Subscribers get Early Access to Sales!", bg_color: "#ffffff", text_color: "#1a1a1a", btn_color: "#008060", delay: 5, logo: "https://push-retner.vercel.app/logo.png" };

// 1. CSS
let css = between(liquid, "{% style %}", "{% endstyle %}", "css");
css = replaceN(css, "{{ block.settings.btn_color }}", D.btn_color, 1, "css accent");
css = replaceN(css, "{{ block.settings.bg_color }}", D.bg_color, 1, "css bg");
css = replaceN(css, "{{ block.settings.text_color }}", D.text_color, 1, "css text");
assertClean(css, "css");

// 2. Markup
let markup = between(liquid, "{% endstyle %}", "<script src=", "markup");
markup = replaceN(markup, `{% if block.settings.logo_url != blank %}{{ block.settings.logo_url }}{% else %}${D.logo}{% endif %}`, D.logo, 1, "markup logo");
markup = replaceN(markup, "{{ shop.name }}", "", 2, "markup shop name");
markup = replaceN(markup, "{{ block.settings.title }}", D.title, 1, "markup title");
markup = replaceN(markup, "{{ block.settings.message }}", D.message, 1, "markup message");
markup = replaceN(markup, "{{ block.settings.btn_text }}", D.btn_text, 1, "markup button");
markup = replaceN(markup, "{% if block.settings.offer_text == blank %} rp-hidden{% endif %}", "", 1, "markup offer class");
markup = replaceN(markup, "{{ block.settings.offer_text }}", D.offer_text, 1, "markup offer text");
// Hydrogen ships a Content-Security-Policy with a script nonce, which blocks
// inline handlers (onclick="…"). The core attaches them from JavaScript instead.
const HANDLERS = {
  "handleRetnerAllow()": 1, "handleRetnerClose()": 3, "handleRetnerLeadClose()": 4, "handleRetnerLeadSubmit()": 2,
  "window.__retnerHideLead && window.__retnerHideLead()": 2, "window.__retnerHidePopup && window.__retnerHidePopup()": 1,
};
for (const [h, n] of Object.entries(HANDLERS)) markup = replaceN(markup, `onclick="${h}"`, `data-rp-click="${h}"`, n, `markup handler ${h}`);
markup = replaceN(markup, `onerror="this.src='${D.logo}'"`, `data-rp-fallback="${D.logo}"`, 2, "markup logo fallback");
if (/\son[a-z]+=/.test(markup)) throw new Error("markup: inline event handler left (blocked by Hydrogen's CSP)");
assertClean(markup, "markup");

// 3. Behaviour
const scriptStart = liquid.indexOf("<script>\n", liquid.indexOf("<script src="));
const scriptEnd = liquid.indexOf("</script>", scriptStart);
if (scriptStart < 0 || scriptEnd < 0) throw new Error("popup script not found");
let js = liquid.slice(scriptStart + "<script>\n".length, scriptEnd);
const J = (v) => JSON.stringify(v);
js = replaceN(js, "{{ block.settings.btn_color | json }}", J(D.btn_color), 1, "js accent");
js = replaceN(js, "{{ block.settings.bg_color | json }}", J(D.bg_color), 1, "js bg");
js = replaceN(js, "{{ block.settings.text_color | json }}", J(D.text_color), 1, "js text");
js = replaceN(js, "{{ block.settings.title | json }}", J(D.title), 1, "js title");
js = replaceN(js, "{{ block.settings.message | json }}", J(D.message), 1, "js message");
js = replaceN(js, "{{ block.settings.btn_text | json }}", J(D.btn_text), 1, "js button");
js = replaceN(js, "{{ block.settings.offer_text | json }}", J(D.offer_text), 1, "js offer");
js = replaceN(js, "{{ block.settings.logo_url | json }}", J(""), 1, "js logo");
js = replaceN(js, "{{ block.settings.delay | default: 5 }}", String(D.delay), 1, "js delay");
js = replaceN(js, "{{ block.settings.bypass_custom_popup | json }}", "false", 1, "js bypass");
js = replaceN(js, "{{ shop.name | json }}", "RP.storeName()", 1, "js shop name");
js = replaceN(js, "var isThemeEditor = window.location.search.includes('preview_theme_id') || window.self !== window.top;", "var isThemeEditor = false;", 1, "js theme editor");
js = replaceN(js,
  "fetch('/apps/push/lead', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), credentials: 'same-origin' })",
  "fetch(RP.url('/lead'), RP.postInit(body))", 2, "js lead fetch");
js = replaceN(js,
  "try { var m = window.ShopifyAnalytics && window.ShopifyAnalytics.meta; if (m && m.page && m.page.customerId) body.customer_id = String(m.page.customerId); } catch (e) {}",
  "if (RP.customerId()) body.customer_id = RP.customerId();", 2, "js customer id");
js = replaceN(js,
  "var response = await fetch('/apps/push/config'); var config = await response.json();\n          if (config.success) {",
  "var response = await fetch(RP.url('/config'), { credentials: 'omit' }); var config = await response.json();\n          if (config.success) { RP.setStoreName(config.store_name);", 1, "js config fetch");
// Client-side navigation (Hydrogen never reloads the page): re-run the lead
// trigger for the new page once the subscribe step is over.
js = replaceN(js,
  "function pushEnded() { if (pushResolve) {",
  "var pushDone = false;\n    function pushEnded() { pushDone = true; if (pushResolve) {", 1, "js pushEnded");
js = replaceN(js,
  "    // ---- run\n",
  `    window.__retnerOnPage = function () {
      try { sessionStorage.setItem('retnerPageViews', String(parseInt(sessionStorage.getItem('retnerPageViews') || '0') + 1)); } catch (e) {}
      if (!pushDone || !lead || !lead.enabled) return;
      if (lead.trigger === 'icon_only' || lead.trigger === 'exit_intent') return;
      if (lead.trigger === 'timer') { setTimeout(function () { if (leadAllowed()) showLead(); }, Math.max(0, (lead.delay || 0) * 1000)); return; }
      leadStep();
    };
    // ---- run
`, 1, "js on page");
assertClean(js, "js");

const out = `/* Retner SmartPush headless embed v${version} — generated by scripts/build-embed.mjs, do not edit by hand.
   Usage: <script src="https://retner-smart-push.vercel.app/retner-embed.js" data-key="rsk_…" defer></script>
   Hydrogen: see the Hydrogen guide in the app (Settings → Hydrogen / headless). */
(function () {
  'use strict';
  if (window.RetnerPush && window.RetnerPush.__loaded) return;
  var CSS = ${JSON.stringify(css.trim())};
  var MARKUP = ${JSON.stringify(markup.trim())};
${core.replace("__RETNER_EMBED_VERSION__", version)}
  // ------------------------------------------------------------- popup UI (from popup.liquid)
${js}
  window.retnerToast = retnerToast;
  window.handleRetnerAllow = handleRetnerAllow;
  window.handleRetnerClose = handleRetnerClose;
  window.handleRetnerLeadSubmit = handleRetnerLeadSubmit;
  window.handleRetnerLeadClose = handleRetnerLeadClose;
})();
`;
fs.mkdirSync(path.dirname(outPath), { recursive: true });
fs.writeFileSync(outPath, out);
console.log(`wrote ${path.relative(root, outPath)} (${(out.length / 1024).toFixed(1)} KB, v${version})`);
