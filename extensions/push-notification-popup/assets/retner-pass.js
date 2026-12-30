// Retner Pass: login with a one-time code on the storefront.
//  1. Takes over the theme's account icon and links (when the merchant keeps
//     "replace the account icon" on): shows the Retner icon and opens the login
//     popup instead of Shopify's login page.
//  2. Login popup: mobile number -> 6-digit code (WhatsApp or SMS) -> logged in.
//     Seven designs, a frosted backdrop, and the merchant's own HTML and CSS (see the pass-popup block).
//     A shopper who logged in on this device before is greeted with "Welcome back, continue as +91 ......1209".
//  3. Account page (/apps/push/account): profile, addresses and recent orders.
// Loaded by the app embed (blocks/popup.liquid) only when login is switched on.
// The login token lives in localStorage and travels in request bodies, because
// Shopify's app proxy removes cookies.
(function () {
    'use strict';
    if (window.RetnerPass) return;
    if (window.Shopify && window.Shopify.designMode) return;   // theme editor: leave the theme as it is

    var API = '/apps/push/pass/', ACCOUNT_URL = '/apps/push/account';
    var TOKEN_KEY = 'retner_pass', CFG_KEY = 'retner_pass_cfg', LAST_KEY = 'retner_pass_last', SEEN_KEY = 'retner_pass_seen';
    var cfg = null, modal = null, observer = null, swapTimer = null, accountView = null;

    var COUNTRIES = [['IN', '+91', 'India'], ['US', '+1', 'United States'], ['GB', '+44', 'United Kingdom'], ['AE', '+971', 'United Arab Emirates'], ['SA', '+966', 'Saudi Arabia'],
        ['SG', '+65', 'Singapore'], ['AU', '+61', 'Australia'], ['CA', '+1', 'Canada'], ['DE', '+49', 'Germany'], ['FR', '+33', 'France'], ['NP', '+977', 'Nepal'], ['BD', '+880', 'Bangladesh'],
        ['LK', '+94', 'Sri Lanka'], ['MY', '+60', 'Malaysia'], ['QA', '+974', 'Qatar'], ['KW', '+965', 'Kuwait'], ['OM', '+968', 'Oman'], ['BH', '+973', 'Bahrain'], ['NZ', '+64', 'New Zealand'], ['ZA', '+27', 'South Africa']];
    var IN_STATES = [['AN', 'Andaman and Nicobar Islands'], ['AP', 'Andhra Pradesh'], ['AR', 'Arunachal Pradesh'], ['AS', 'Assam'], ['BR', 'Bihar'], ['CH', 'Chandigarh'], ['CG', 'Chhattisgarh'],
        ['DN', 'Dadra and Nagar Haveli'], ['DD', 'Daman and Diu'], ['DL', 'Delhi'], ['GA', 'Goa'], ['GJ', 'Gujarat'], ['HR', 'Haryana'], ['HP', 'Himachal Pradesh'], ['JK', 'Jammu and Kashmir'],
        ['JH', 'Jharkhand'], ['KA', 'Karnataka'], ['KL', 'Kerala'], ['LA', 'Ladakh'], ['LD', 'Lakshadweep'], ['MP', 'Madhya Pradesh'], ['MH', 'Maharashtra'], ['MN', 'Manipur'], ['ML', 'Meghalaya'],
        ['MZ', 'Mizoram'], ['NL', 'Nagaland'], ['OR', 'Odisha'], ['PY', 'Puducherry'], ['PB', 'Punjab'], ['RJ', 'Rajasthan'], ['SK', 'Sikkim'], ['TN', 'Tamil Nadu'], ['TS', 'Telangana'],
        ['TR', 'Tripura'], ['UP', 'Uttar Pradesh'], ['UK', 'Uttarakhand'], ['WB', 'West Bengal']];

    // ------------------------------------------------------------ small helpers
    function read(key) { try { return JSON.parse(localStorage.getItem(key) || 'null'); } catch (e) { return null; } }
    function write(key, value) { try { if (value === null) localStorage.removeItem(key); else localStorage.setItem(key, JSON.stringify(value)); } catch (e) {} }
    function track(type, props) { try { if (window.RetnerEvents) window.RetnerEvents.track(type, props || {}); } catch (e) {} }
    function visitorId() { try { return window.RetnerEvents ? window.RetnerEvents.vid() : null; } catch (e) { return null; } }
    // h('div', { class: 'x', onclick: fn }, [child, 'text'])
    function h(tag, attrs, kids) {
        var el = document.createElement(tag), k;
        for (k in attrs || {}) {
            if (attrs[k] === null || attrs[k] === undefined || attrs[k] === false) continue;
            if (k.slice(0, 2) === 'on') el.addEventListener(k.slice(2), attrs[k]);
            else if (k === 'text') el.textContent = attrs[k];
            else el.setAttribute(k, attrs[k] === true ? '' : attrs[k]);
        }
        (Array.isArray(kids) ? kids : kids === undefined || kids === null ? [] : [kids]).forEach(function (c) {
            if (c === null || c === undefined || c === false) return;
            el.appendChild(typeof c === 'string' || typeof c === 'number' ? document.createTextNode(String(c)) : c);
        });
        return el;
    }
    function api(path, body) {
        return fetch(API + path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body || {}) })
            .then(function (res) { return res.json().then(function (data) { return { status: res.status, data: data || {} }; }, function () { return { status: res.status, data: { success: false, error: 'Something went wrong. Please try again.' } }; }); })
            .catch(function () { return { status: 0, data: { success: false, error: 'Check your internet connection and try again.' } }; });
    }
    function onAccent(hex) {
        var m = /^#?([0-9a-f]{6})$/i.exec(String(hex || ''));
        if (!m) return '#ffffff';
        var n = parseInt(m[1], 16), r = n >> 16, g = (n >> 8) & 255, b = n & 255;
        return (r * 299 + g * 587 + b * 114) / 1000 > 160 ? '#111827' : '#ffffff';
    }
    function accent() { return cfg && /^#[0-9a-f]{6}$/i.test(cfg.accent || '') ? cfg.accent : '#111827'; }

    // ------------------------------------------------------------ session
    // Two kinds. With a code: { t: token, exp, n }, a real login that opens the account page. Without a code
    // (login codes are switched off): { q: 1, exp, n }, remembered on this browser only; the number was
    // not proven, so there is no token and the account page shows no orders or addresses.
    function session() {
        var s = read(TOKEN_KEY);
        if (!s) return null;
        if (s.exp && new Date(s.exp).getTime() < Date.now()) { write(TOKEN_KEY, null); return null; }
        if (s.q) return cfg && cfg.no_code ? s : null;   // counts only while the store runs without codes
        return s.t ? s : null;
    }
    // Our popup and account page live in a shadow root, so their <div> has no children of its own. Themes built on
    // Dawn hide every empty <div> (div:empty{display:none}), which hid the whole popup: the inline rule wins over that.
    // The popup also drops everything else a theme may put on a bare <div> (a transform would move it off the screen).
    function keepShown(host, alone) {
        try { host.style.cssText = (alone ? 'all:initial!important;' : 'visibility:visible!important;opacity:1!important;') + 'display:block!important'; }
        catch (e) { host.style.display = 'block'; }
    }
    function setSession(token, expires, profile) { write(TOKEN_KEY, { t: token, exp: expires, n: (profile && profile.first_name) || '' }); }
    function clearSession() { write(TOKEN_KEY, null); }
    function setQuick(name) { write(TOKEN_KEY, { q: 1, exp: new Date(Date.now() + 30 * 86400000).toISOString(), n: String(name || '').slice(0, 40) }); }

    // The number that last logged in on this device ({ c: country, d: digits, cc: '+91', n: first name }), for "Welcome back".
    function known() {
        var k = read(LAST_KEY);
        return k && /^[A-Z]{2}$/.test(k.c || '') && /^\d{6,14}$/.test(k.d || '') && /^\+\d{1,4}$/.test(k.cc || '') ? k : null;
    }
    function remember(data, profile) {
        var c = COUNTRIES.filter(function (x) { return x[0] === data.country; })[0];
        if (c && data.digits) write(LAST_KEY, { c: c[0], d: data.digits, cc: c[1], n: String((profile && profile.first_name) || '').slice(0, 40) });
    }
    // The first name is kept with the number, so the greeting can use it after the login has ended.
    function rememberName(name) { var k = known(); if (k) { k.n = String(name || '').slice(0, 40); write(LAST_KEY, k); } }
    function forget() { write(LAST_KEY, null); }
    // "Log out" on this device keeps the login with the remembered number ({ t, exp } beside it), so "Welcome back"
    // lets the same shopper in again with one tap and no new code. It ends for real with "Use another number", or
    // when the login runs out (the store's "stay logged in" days). kept(): that login, while it can still be used.
    function keep(s) { var k = known(); if (!k || !s || !s.t) return false; k.t = s.t; k.exp = s.exp; write(LAST_KEY, k); return true; }
    function kept(k) { return k && /^[A-Za-z0-9_-]{40,50}$/.test(k.t || '') && k.exp && new Date(k.exp).getTime() > Date.now() ? k.t : null; }
    function unkeep() { var k = known(); if (k && (k.t || k.exp)) { delete k.t; delete k.exp; write(LAST_KEY, k); } }
    // Only the last four digits are shown.
    function masked(k) { return k.cc + ' ' + new Array(Math.max(3, k.d.length - 4) + 1).join('\u2022') + k.d.slice(-4); }
    function today() { var d = new Date(); return d.getFullYear() + '-' + (d.getMonth() + 1) + '-' + d.getDate(); }
    // What this device already did today, so each thing is counted and shown once a day.
    function seen() { var v = read(SEEN_KEY); return v && typeof v === 'object' ? v : {}; }
    function mark(key, value) { var v = seen(); v[key] = value; write(SEEN_KEY, v); }
    // Numbers for the merchant's dashboard: how many shoppers saw the popup and how many came back. No personal data.
    function count(kind) {
        if (seen()[kind] === today()) return;
        mark(kind, today());
        var s = session();
        api('event', { kind: kind, token: s ? s.t : undefined });
    }

    // ------------------------------------------------------------ the icon
    // The person outline follows the theme's icon colour; the bolt keeps the brand colours.
    // Inline styles on every shape: theme CSS like `.icon { fill: currentColor }` must not repaint it.
    function iconSvg(size) {
        var ns = 'http://www.w3.org/2000/svg';
        var svg = document.createElementNS(ns, 'svg');
        svg.setAttribute('viewBox', '80 70 870 870'); svg.setAttribute('width', size); svg.setAttribute('height', size);
        svg.setAttribute('aria-hidden', 'true'); svg.setAttribute('focusable', 'false'); svg.setAttribute('data-retner-pass-icon', '');
        svg.style.cssText = 'display:block;width:' + size + 'px;height:' + size + 'px;fill:none;overflow:visible;flex:none';
        var line = 'fill:none;stroke:currentColor;stroke-width:66;stroke-linecap:butt', solid = 'fill:currentColor;stroke:none';
        // The merchant can pick a plain person outline instead; it takes the theme's icon colour as a whole.
        var plain = !!(cfg && cfg.icon === 'person');
        if (plain) svg.setAttribute('viewBox', '0 0 18 18');
        (plain ? [['path', { d: 'M13.0111 5.30078C13.011 2.90552 11.0695 0.963867 8.67419 0.963867C6.27899 0.96396 4.33737 2.90558 4.33728 5.30078C4.33728 7.69606 6.27893 9.6376 8.67419 9.6377V10.6016C5.74663 10.6015 3.37341 8.22836 3.37341 5.30078C3.3735 2.37328 5.74669 9.25132e-05 8.67419 0C11.6018 0 13.9749 2.37322 13.975 5.30078C13.975 8.22842 11.6018 10.6016 8.67419 10.6016V9.6377C11.0695 9.6377 13.0111 7.69612 13.0111 5.30078Z' }, solid],
            ['path', { d: 'M16.4832 11.5704C16.9691 11.6198 17.3484 12.0304 17.3484 12.5294V17.3487H16.3845V12.5294H0.963854V17.3487H0V12.5294C0 12.0304 0.379233 11.6198 0.865223 11.5704L0.963854 11.5655H16.3845L16.4832 11.5704Z' }, solid]] : [['path', { d: 'M622 170A196 196 0 1 0 355 458' }, line], ['path', { d: 'M147 937A345 345 0 0 1 328 646' }, line], ['path', { d: 'M790 764A345 345 0 0 1 826 937' }, line],
            ['polygon', { points: '742,498 900,498 546,908 512,908 534,612 728,612' }, 'fill:#FDBBB0;stroke:#FDBBB0;stroke-width:16;stroke-linejoin:round'],
            ['polygon', { points: '738,200 768,200 724,608 384,608' }, 'fill:#FD8B7B;stroke:#FD8B7B;stroke-width:16;stroke-linejoin:round']]).forEach(function (s) {
            var el = document.createElementNS(ns, s[0]);
            for (var k in s[1]) el.setAttribute(k, s[1][k]);
            el.style.cssText = s[2];
            svg.appendChild(el);
        });
        return svg;
    }

    var LINKS = 'a[href*="/account"], a[href*="customer_authentication"], a[href*="shopify.com/authentication"], a[href*="customer_identity"]';
    // Links that mean "my account / log in". Password reset, activation and order pages keep working as before.
    function isAccountLink(a) {
        var href = a.getAttribute('href') || '';
        if (/logout/i.test(href)) return false;
        if (/customer_authentication|shopify\.com\/authentication|customer_identity/i.test(href)) return true;
        var u;
        try { u = new URL(href, location.href); } catch (e) { return false; }
        if (u.host !== location.host) return /(^|\.)shopify\.com$/i.test(u.host) && /^\/\d+\/account\/?$/.test(u.pathname);
        return /^\/(?:[a-z]{2}(?:-[a-z0-9]{2,4})?\/)?account(?:\/(?:login|register|addresses))?\/?$/i.test(u.pathname);
    }
    function takesOver() { return !!(cfg && cfg.enabled && cfg.replace_icon); }
    function inHeader(el) { return !!el.closest('header, nav, [class*="header"], [class*="Header"], [id*="header"], [id*="Header"], [class*="drawer"], [class*="Drawer"]') && !el.closest('footer, [class*="footer"], [class*="Footer"]'); }
    function iconSize(old) {
        var r = old.getBoundingClientRect(), size = Math.round(Math.max(r.width, r.height));
        if (!size) size = parseInt(old.getAttribute('width') || old.getAttribute('height') || '0', 10);
        return Math.min(40, Math.max(18, size || 22));
    }
    // A theme whose header has no account icon at all (for example when Shopify's "show login links" is
    // off): ours is added just before the cart icon, with the cart link's own classes so it sits in line.
    var CART = 'a[href$="/cart"], a[href*="/cart?"], a[href*="/cart#"], [aria-controls*="cart"], [aria-controls*="Cart"], #cart-icon-bubble, button[class*="cart"], a[class*="cart"]';
    function shown(el) { return !!(el.offsetWidth || el.offsetHeight || el.getClientRects().length); }
    function plainClasses(el) {
        return String(el.getAttribute('class') || '').split(/\s+/).filter(function (c) { return c && !/cart|bubble|count|bag|basket|drawer|toggle|open|active|js-/i.test(c); }).join(' ');
    }
    function removeAdded() {
        var list = document.querySelectorAll('[data-retner-pass-added]'), i, top;
        for (i = 0; i < list.length; i++) { top = list[i].__retnerWrap || list[i]; if (top.parentNode) top.parentNode.removeChild(top); }
    }
    // Is one of the theme's own account icons really visible in the header bar (not in a closed menu or drawer)?
    function themeIconShown() {
        var mine = document.querySelectorAll('[data-retner-pass-icon]'), i, el, r, st;
        for (i = 0; i < mine.length; i++) {
            el = mine[i];
            if (el.closest('[data-retner-pass-added]') || !inHeader(el)) continue;
            if (!el.parentNode || el.parentNode.closest('dialog, [role="dialog"], [aria-hidden="true"], [class*="drawer"], [class*="Drawer"], [class*="sidebar"], [class*="Sidebar"], [class*="menu-drawer"], details:not([open])')) continue;
            r = el.getBoundingClientRect();
            if (!r.width || !r.height) continue;   // display:none somewhere above it
            if (r.right <= 0 || r.left >= (window.innerWidth || document.documentElement.clientWidth)) continue;   // parked off screen
            try { st = window.getComputedStyle(el); if (st.visibility === 'hidden' || st.opacity === '0') continue; } catch (e) { /* keep it */ }
            return true;
        }
        return false;
    }
    var placedAgain = 0, recheck = null;
    function addIcon() {
        var added = document.querySelector('[data-retner-pass-added]'), list, i, el, ref = null, anchor, link, wrap, cls, size;
        // The theme's own account icon (already replaced) is on screen: ours is not needed. Many themes hide theirs on
        // phones (it moves into the menu), so "on screen" is checked each time, not "is in the page".
        if (themeIconShown()) { if (added) removeAdded(); return; }
        if (added && shown(added)) return;
        if (added) { if (++placedAgain > 5) return; removeAdded(); }   // the header changed (phone / desktop layout): place it again, a few times at most
        list = document.querySelectorAll(CART);
        for (i = 0; i < list.length && !ref; i++) {
            el = list[i];
            if (!el.closest('header, [class*="header"], [class*="Header"], [id*="header"], [id*="Header"]')) continue;
            if (el.closest('footer, dialog, [role="dialog"], [class*="drawer"], [class*="Drawer"], [class*="footer"], [class*="Footer"]')) continue;
            if (shown(el) && el.querySelector('svg, img')) ref = el;
        }
        if (!ref) return;
        // The cart link may sit alone inside a wrapper (an <li>, a <div>): the new icon gets the same kind of wrapper.
        anchor = ref;
        for (i = 0; i < 2 && anchor.parentNode && anchor.parentNode.children.length === 1 && anchor.parentNode !== document.body; i++) anchor = anchor.parentNode;
        size = Math.min(24, iconSize(ref.querySelector('svg, img')));
        cls = plainClasses(ref);
        link = h('a', { href: ACCOUNT_URL, class: cls || null, 'aria-label': 'Account', 'data-retner-pass-login': true, 'data-retner-pass-added': true,
            style: 'display:inline-flex;align-items:center;justify-content:center;color:inherit;text-decoration:none' }, iconSvg(size));
        wrap = link;
        if (anchor !== ref) {
            wrap = h(anchor.tagName.indexOf('-') === -1 ? anchor.tagName.toLowerCase() : 'div', { class: plainClasses(anchor) || null }, link);
            link.__retnerWrap = wrap;
        }
        anchor.parentNode.insertBefore(wrap, anchor);
        // A header that fades its own icon in late: look again, so the two never sit side by side.
        if (!recheck) recheck = setTimeout(function () { recheck = null; swapIcons(); }, 1500);
    }
    function swapIcons() {
        if (!takesOver()) return;
        var list = document.querySelectorAll(LINKS), i, a, old;
        for (i = 0; i < list.length; i++) {
            a = list[i];
            if (a.__retnerPass || !isAccountLink(a) || !inHeader(a)) continue;
            old = a.querySelector('svg, img');
            if (!old) continue;   // a text link keeps its text; the click is still taken over
            a.__retnerPass = { old: old };
            a.setAttribute('data-retner-pass', '');
            old.parentNode.replaceChild(iconSvg(iconSize(old)), old);
        }
        // Newer themes draw the account button as a web component: show our own next to it.
        list = document.querySelectorAll('shopify-account');
        for (i = 0; i < list.length; i++) {
            a = list[i];
            if (a.__retnerPass) continue;
            var link = h('a', { href: ACCOUNT_URL, 'aria-label': 'Account', 'data-retner-pass-login': true, style: 'display:inline-flex;align-items:center;justify-content:center;color:inherit;min-width:44px;min-height:44px' }, iconSvg(22));
            a.__retnerPass = { link: link, display: a.style.display };
            a.style.display = 'none';
            a.parentNode.insertBefore(link, a.nextSibling);
        }
        addIcon();
    }
    function restoreIcons() {
        removeAdded();
        var list = document.querySelectorAll('[data-retner-pass], shopify-account'), i, a, mine;
        for (i = 0; i < list.length; i++) {
            a = list[i];
            if (!a.__retnerPass) continue;
            if (a.__retnerPass.old) { mine = a.querySelector('[data-retner-pass-icon]'); if (mine) mine.parentNode.replaceChild(a.__retnerPass.old, mine); a.removeAttribute('data-retner-pass'); }
            if (a.__retnerPass.link) { if (a.__retnerPass.link.parentNode) a.__retnerPass.link.parentNode.removeChild(a.__retnerPass.link); a.style.display = a.__retnerPass.display || ''; }
            a.__retnerPass = null;
        }
    }
    function watch() {
        if (observer || !window.MutationObserver || !document.body) return;
        observer = new MutationObserver(function () { if (!swapTimer) swapTimer = setTimeout(function () { swapTimer = null; swapIcons(); }, 250); });
        observer.observe(document.body, { childList: true, subtree: true });
    }
    function unwatch() { if (observer) { observer.disconnect(); observer = null; } }
    // Themes swap their header between a phone and a desktop layout: check the icon again after a resize.
    var resizeTimer = null;
    window.addEventListener('resize', function () { if (resizeTimer) clearTimeout(resizeTimer); resizeTimer = setTimeout(function () { resizeTimer = null; swapIcons(); }, 300); });

    // True when the tap was handled. "back" is where the theme's own link goes, used if the popup cannot be shown.
    function go(back) {
        if (session()) { if (accountEl()) window.scrollTo(0, 0); else location.href = ACCOUNT_URL; return true; }
        return openLogin('tap', back);
    }
    // Capture phase: before the theme's own handlers and before the browser follows the link.
    document.addEventListener('click', function (e) {
        if (!cfg || !cfg.enabled || e.button || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
        var t = e.target;
        if (!t || !t.closest) return;
        var el = t.closest('[data-retner-pass-login], a[href="#retner-pass"], a[href], shopify-account');
        if (!el) return;
        var own = el.hasAttribute('data-retner-pass-login') || el.getAttribute('href') === '#retner-pass';
        if (!own && !(takesOver() && (el.tagName === 'SHOPIFY-ACCOUNT' || (el.tagName === 'A' && isAccountLink(el))))) return;
        var ok = false;
        try { ok = go(!own && el.tagName === 'A' ? el.href : ''); }
        catch (err) { dropLogin(); try { console.warn('Retner login could not open', err); } catch (e2) {} }
        if (!ok) return;   // nothing of ours opened: the link works the way the theme made it, never a dead icon
        e.preventDefault(); e.stopPropagation();
    }, true);

    // ------------------------------------------------------------ login popup
    /* pass-popup:start
     * The look of the login popup. This block is kept word for word in two places:
     *   - the storefront script (extensions/push-notification-popup/assets/retner-pass.js, in the Shopify app)
     *   - the dashboard preview (backend/public/js/pass.js)
     * so the preview shows what shoppers get. backend/test/pass-popup-sync.test.js compares the two. */
    var POP_CSS = ':host{all:initial}*{box-sizing:border-box}' +
        '.shade{position:fixed;inset:0;display:flex;align-items:center;justify-content:center;padding:16px;z-index:2147483000;font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,Helvetica,Arial,sans-serif;font-size:14px;line-height:1.5;text-align:left;' +
        '--ink:#111827;--mut:#4b5563;--dim:#9ca3af;--line:#d1d5db;--field:#fff;--soft:#f3f4f6;--bad:#b91c1c;--surface:#fff}' +
        '.shade::before{content:"";position:absolute;inset:0;background:rgba(17,24,39,.55);animation:fade .2s ease-out}' +
        '.b-blur::before{background:rgba(17,24,39,.3);-webkit-backdrop-filter:blur(12px) saturate(1.4);backdrop-filter:blur(12px) saturate(1.4)}' +
        '.b-clear::before{background:rgba(17,24,39,.1)}' +
        '.card{position:relative;width:100%;max-width:400px;max-height:calc(100vh - 32px);overflow:auto;background:var(--surface);color:var(--ink);border-radius:20px;box-shadow:0 24px 60px rgba(0,0,0,.28);animation:rise .26s cubic-bezier(.2,.9,.3,1.1)}' +
        '.main{position:relative;padding:26px 24px 18px;min-width:0}.side{display:none}' +
        '@keyframes fade{from{opacity:0}to{opacity:1}}@keyframes rise{from{transform:translateY(18px);opacity:0}to{transform:none;opacity:1}}' +
        '@media (prefers-reduced-motion:reduce){.shade::before,.card{animation:none}}' +
        '.d-glass .card{--surface:rgba(255,255,255,.76);--field:rgba(255,255,255,.78);--soft:rgba(255,255,255,.74);--line:rgba(17,24,39,.2);--mut:#1f2937;--dim:#4b5563;-webkit-backdrop-filter:blur(28px) saturate(1.8);backdrop-filter:blur(28px) saturate(1.8);border:1px solid rgba(255,255,255,.72);box-shadow:0 30px 80px rgba(15,23,42,.3),inset 0 1px 0 rgba(255,255,255,.85)}' +
        '.d-midnight .card{--surface:rgba(17,24,39,.82);--ink:#f9fafb;--mut:#cbd5e1;--dim:#94a3b8;--line:rgba(255,255,255,.26);--field:rgba(255,255,255,.08);--soft:rgba(255,255,255,.1);--bad:#fca5a5;-webkit-backdrop-filter:blur(28px) saturate(1.6);backdrop-filter:blur(28px) saturate(1.6);border:1px solid rgba(255,255,255,.14);box-shadow:0 30px 80px rgba(0,0,0,.5)}' +
        '@supports not ((backdrop-filter:blur(1px)) or (-webkit-backdrop-filter:blur(1px))){.d-glass .card{--surface:rgba(255,255,255,.97)}.d-midnight .card{--surface:#111827}}' +
        '.d-split .card{max-width:780px;display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1fr)}' +
        '.d-split .side{display:flex;flex-direction:column;justify-content:flex-end;gap:12px;min-height:460px;padding:28px 26px;position:relative;color:var(--onbrand);background-color:var(--brand);background-image:linear-gradient(160deg,rgba(255,255,255,.16),rgba(0,0,0,.22));background-size:cover;background-position:center}' +
        '.d-split .side.pic{color:#fff}.d-split .side.pic::before{content:"";position:absolute;inset:0;background:linear-gradient(180deg,rgba(0,0,0,.05) 35%,rgba(0,0,0,.74))}' +
        '.side>*{position:relative}.side h3{margin:0;font-size:24px;line-height:1.2;font-weight:700;letter-spacing:-.01em;color:inherit;overflow-wrap:anywhere}' +
        '.side ul{list-style:none;margin:0;padding:0;display:grid;gap:8px;font-size:14.5px;line-height:1.4}.side li{display:flex;gap:9px;align-items:flex-start;overflow-wrap:anywhere}' +
        '.side li::before{content:"\u2713";flex:none;width:20px;height:20px;border-radius:50%;background:rgba(255,255,255,.24);display:flex;align-items:center;justify-content:center;font-size:12px;font-weight:700}' +
        '.d-corner{align-items:flex-end;justify-content:flex-end;padding:24px}.d-corner .card{max-width:380px}' +
        // "offer": a frosted card with the logo and a headline, and the form on a white card inside it.
        '.d-offer .card{max-width:440px;padding:0 14px 14px;border-radius:28px;background:linear-gradient(180deg,rgba(52,54,62,.68),rgba(52,54,62,.46));-webkit-backdrop-filter:blur(24px) saturate(1.5);backdrop-filter:blur(24px) saturate(1.5);border:1px solid rgba(255,255,255,.42);box-shadow:0 30px 80px rgba(15,23,42,.4),inset 0 1px 0 rgba(255,255,255,.3)}' +
        '@supports not ((backdrop-filter:blur(1px)) or (-webkit-backdrop-filter:blur(1px))){.d-offer .card{background:#5b5d66}}' +
        '.hero{padding:30px 16px 24px;text-align:center;color:#fff}.hero .logo{margin:0 auto 20px;max-width:200px;max-height:84px}.wm{font-size:26px;line-height:1.15;font-weight:800;letter-spacing:-.01em;overflow-wrap:anywhere}.hero .wm{margin-bottom:18px}' +
        '.hero h3{margin:0;font-size:29px;line-height:1.16;font-weight:800;letter-spacing:-.01em;color:#fff;overflow-wrap:anywhere;text-shadow:0 1px 2px rgba(0,0,0,.18)}.hero p{margin:10px 0 0;font-size:17px;line-height:1.4;color:rgba(255,255,255,.95);text-shadow:0 1px 2px rgba(0,0,0,.18)}' +
        '.d-offer .main{background:#fff;border-radius:18px;padding:22px 22px 14px}.d-offer .x{top:14px;right:14px;width:34px;height:34px;background:rgba(255,255,255,.6);border:1px solid rgba(255,255,255,.55);color:#374151;font-size:20px}.d-offer .x:hover{background:rgba(255,255,255,.85)}' +
        '.d-offer select,.d-offer input[type=tel],.d-offer input[type=text],.d-offer .btn{border-radius:10px}.d-offer .row{gap:0}.d-offer .row select{width:86px;border-right:0;border-radius:10px 0 0 10px;background:var(--soft)}.d-offer .row input{border-radius:0 10px 10px 0;background:var(--soft)}' +
        '.lab{display:none}.d-offer .lab{display:block;margin:14px 0 6px;font-size:11.5px;line-height:1.3;letter-spacing:.06em;text-transform:uppercase;color:var(--mut)}.d-offer .lab b{color:var(--bad);font-weight:400}.d-offer .lab+.name,.d-offer .lab+.row{margin-top:0}' +
        // "perks": the logo, a welcome line and the benefits on the left, the form on the right.
        '.d-perks .card{max-width:860px;display:grid;grid-template-columns:minmax(0,1.06fr) minmax(0,1fr);border-radius:14px}' +
        '.d-perks .side{display:flex;flex-direction:column;align-items:center;justify-content:center;gap:16px;min-height:400px;padding:34px 30px 20px;text-align:center;color:#0b0f19;background:linear-gradient(180deg,#a7abb1 0%,#dce1e8 46%,#e9edf3 100%)}' +
        '.d-perks .side .logo{margin:0;max-width:210px;max-height:118px}.d-perks .side .wm{font-size:30px}.d-perks .side h3{font-size:23px;line-height:1.36;font-weight:700}' +
        '.perk{margin-top:auto;width:100%;display:flex;align-items:center;gap:10px;min-height:50px;padding:8px 12px;border-radius:8px;background:rgba(17,24,39,.13);font-size:16.5px;line-height:1.3;font-weight:600;color:#0b0f19}' +
        '.perk i{flex:none;width:32px;height:32px;border-radius:50%;background:var(--brand);color:var(--onbrand);display:flex;align-items:center;justify-content:center;font-size:15px;font-style:normal;font-weight:700}.perk span{flex:1;min-width:0;padding-right:42px;overflow-wrap:anywhere}' +
        '.dots{display:flex;gap:6px;justify-content:center}.dots i{width:7px;height:7px;border-radius:50%;border:1px solid rgba(17,24,39,.4)}.dots i.on{background:#fff;border-color:#fff}' +
        '.d-perks .main{display:flex;flex-direction:column;justify-content:center;padding:40px 30px 20px}.d-perks .x{top:10px;right:10px;width:30px;height:30px;font-size:18px;background:#fff;color:#111827;box-shadow:0 1px 5px rgba(0,0,0,.28)}' +
        '.d-perks select,.d-perks input[type=tel],.d-perks input[type=text],.d-perks .btn{border-radius:8px}.d-perks form{display:flex;flex-direction:column}.d-perks form>.check{order:3}.d-perks form>.foot{order:4}' +
        // "banner": your picture across the top (or the logo on the button colour) and a plain, square form under it.
        '.d-banner .card{max-width:400px;border-radius:4px;--line:#d5d8dd;box-shadow:0 20px 56px rgba(0,0,0,.32)}' +
        '.d-banner .side{display:flex;align-items:center;justify-content:center;height:206px;padding:20px;text-align:center;color:var(--onbrand);background-color:var(--brand);background-image:linear-gradient(160deg,rgba(255,255,255,.16),rgba(0,0,0,.2));background-size:cover;background-position:center}' +
        '.d-banner .side .logo{margin:0;max-width:230px;max-height:120px}.d-banner .side .wm{font-size:30px}' +
        '.d-banner .side.whole{display:block;height:auto;min-height:90px;padding:0;background:var(--soft)}.d-banner .side.whole img{display:block;width:100%;height:auto;max-height:56vh;object-fit:cover}' +
        '.d-banner .main{padding:30px 44px 14px}.d-banner form{display:flex;flex-direction:column}.d-banner form>h2{font-size:22px;font-weight:500;margin-bottom:8px}.d-banner form>h2+p{font-size:13.5px}' +
        '.d-banner .row{gap:0;margin-top:22px;border:1px solid var(--line);border-radius:3px;overflow:hidden}.d-banner .row:focus-within{border-color:#aeb4bd}.d-banner select,.d-banner input[type=tel],.d-banner input[type=text]{height:46px;border-width:1px;border-radius:3px}.d-banner select:focus,.d-banner input:focus{border-color:#aeb4bd;box-shadow:none}.d-banner .row select{height:44px;border:0;border-right:1px solid var(--line);border-radius:0}.d-banner .row input{height:44px;border:0;border-radius:0}' +
        '.d-banner .check{justify-content:center;align-items:center;margin-top:16px}.d-banner .check input{margin:0;accent-color:var(--brand)}' +
        '.d-banner .btn{align-self:center;width:auto;min-width:150px;max-width:100%;height:44px;margin-top:22px;padding:0 28px;border-radius:3px;box-shadow:0 3px 8px rgba(0,0,0,.24)}.d-banner .foot{margin-top:24px}' +
        '.d-banner .x{top:10px;right:10px;width:30px;height:30px;font-size:18px;background:rgba(255,255,255,.92);color:#111827;box-shadow:0 1px 5px rgba(0,0,0,.28)}' +
        // In these, the logo sits outside the form, so the form starts with a centred heading.
        '.d-offer form>.mark,.d-offer form>.logo,.d-perks form>.mark,.d-perks form>.logo,.d-banner form>.mark,.d-banner form>.logo{display:none}.d-offer form>h2,.d-offer form>h2+p,.d-perks form>h2,.d-perks form>h2+p,.d-banner form>h2,.d-banner form>h2+p{text-align:center}.d-perks form>h2{font-size:24px;margin-bottom:8px}.d-offer .err:empty,.d-perks .err:empty,.d-banner .err:empty{min-height:0;margin-top:0}' +
        '.x{position:absolute;top:10px;right:10px;z-index:2;width:36px;height:36px;padding:0;border:0;background:transparent;border-radius:50%;cursor:pointer;color:var(--mut);font-size:22px;line-height:1;font-family:inherit}.x:hover{background:var(--soft)}' +
        '.mark{width:44px;height:44px;border-radius:12px;background:var(--soft);display:flex;align-items:center;justify-content:center;color:var(--mut);margin-bottom:14px}' +
        '.logo{display:block;max-width:170px;max-height:46px;width:auto;height:auto;object-fit:contain;margin-bottom:14px}' +
        'h2{margin:0 0 6px;font-size:21px;line-height:1.25;font-weight:700;letter-spacing:-.01em;color:var(--ink);overflow-wrap:anywhere}p{margin:0;font-size:14px;line-height:1.5;color:var(--mut);overflow-wrap:anywhere}' +
        '.row{display:flex;gap:8px;margin-top:18px}select,input[type=tel],input[type=text]{height:50px;border:1px solid var(--line);border-radius:12px;background:var(--field);color:var(--ink);font-size:16px;font-family:inherit;padding:0 12px;outline:none;min-width:0}' +
        'option{color:#111827;background:#fff}input::placeholder{color:var(--dim);opacity:1}' +
        'select{flex:none;width:92px;padding-right:4px}.row select.dial-code{width:80px}.row select.dial-country{width:66px}input[type=tel],input[type=text]{flex:1;width:100%}select:focus,input:focus{border-color:#b6bbc4;border-color:color-mix(in srgb,var(--ink) 20%,var(--line))}select:focus-visible{box-shadow:0 0 0 3px color-mix(in srgb,var(--ink) 10%,transparent)}' +
        '.name{margin-top:18px}.name~.row{margin-top:10px}' +
        '.code{letter-spacing:.5em;text-align:center;font-size:24px!important;font-weight:600;padding-left:.5em!important;margin-top:18px}' +
        '.check{display:flex;gap:10px;align-items:flex-start;margin-top:14px;font-size:13px;line-height:1.45;color:var(--mut);cursor:pointer}.check input{width:18px;height:18px;margin:1px 0 0;flex:none;accent-color:var(--link)}' +
        '.btn{display:block;width:100%;height:50px;margin-top:16px;border:0;border-radius:12px;background:var(--a);color:var(--on);font-size:16px;font-weight:600;font-family:inherit;cursor:pointer}.btn[disabled]{opacity:.55;cursor:default}' +
        '.err{min-height:20px;margin-top:10px;font-size:13px;line-height:1.4;color:var(--bad)}' +
        '.links{display:flex;flex-wrap:wrap;gap:6px 16px;justify-content:center;margin-top:12px;font-size:14px;color:var(--dim)}.link{border:0;background:none;padding:6px 2px;font:inherit;color:var(--link);font-weight:600;cursor:pointer;text-decoration:underline;text-underline-offset:3px}.link[disabled]{color:var(--dim);text-decoration:none;cursor:default;font-weight:400}' +
        '.foot{display:flex;flex-wrap:wrap;align-items:center;justify-content:center;gap:4px 14px;margin-top:14px;font-size:11.5px;color:var(--dim)}.foot.two{justify-content:space-between}.foot a{color:inherit;text-decoration:none}.foot a:hover{text-decoration:underline}.foot .sec{white-space:nowrap}.foot .rt{display:inline-flex;align-items:baseline;color:var(--mut)}.foot .rt svg{display:block;flex:none;width:15px;height:13px}.foot .rt b{margin-left:-.5px;font:800 12.5px/1 -apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,Helvetica,Arial,sans-serif;letter-spacing:-.04em}.d-midnight .foot .rt path:first-child{fill:#25B865}.foot .rt.pic{align-items:center;vertical-align:middle}.foot .rt img{width:auto;height:18px;max-width:none;margin:-2px 0 0 1px;border:0;border-radius:0;box-shadow:none}.ok{width:56px;height:56px;border-radius:50%;background:#dcfce7;color:#15803d;display:flex;align-items:center;justify-content:center;font-size:28px;margin:6px auto 14px}.center{text-align:center}' +
        '.html{color:var(--ink);overflow-wrap:anywhere}.html img{max-width:100%;height:auto}.html a{color:var(--link)}.html h1,.html h3,.html h4{margin:0 0 6px;line-height:1.25;color:var(--ink)}.slot{display:block}.slot>form>h2:first-child{margin-top:16px}';
    // Added on top of POP_CSS on small screens: the popup becomes a sheet at the bottom.
    var POP_CSS_PHONE = '.shade{align-items:flex-end;justify-content:center;padding:0}.card,.d-split .card,.d-corner .card,.d-offer .card,.d-perks .card{max-width:none;max-height:92vh;border-radius:22px 22px 0 0}.main{padding-bottom:max(18px,env(safe-area-inset-bottom))}' +
        '.d-glass .card,.d-midnight .card{border-width:1px 0 0}' +
        '.d-split .card{display:block}.d-split .side{min-height:0;height:128px;padding:16px 20px}.d-split .side ul{display:none}.d-split .side h3{font-size:19px}.d-split .x{background:rgba(255,255,255,.9);color:#111827}' +
        '.d-offer .card{padding:0 10px 10px;border-width:1px 0 0}.hero{padding:22px 44px 16px}.hero .logo{max-height:56px;margin-bottom:12px}.hero .wm{font-size:21px;margin-bottom:10px}.hero h3{font-size:23px}.hero p{font-size:15px;margin-top:6px}.d-offer .main{padding:18px 16px max(12px,env(safe-area-inset-bottom))}' +
        '.d-perks .card{display:block}.d-perks .side{min-height:0;gap:10px;padding:18px 44px 14px}.d-perks .side .logo{max-height:50px}.d-perks .side .wm{font-size:21px}.d-perks .side h3{font-size:17px}.perk{margin-top:2px;min-height:40px;padding:5px 10px;font-size:14px}.perk i{width:26px;height:26px;font-size:13px}.perk span{padding-right:36px}' +
        '.d-perks .main{display:block;padding:20px 20px max(16px,env(safe-area-inset-bottom))}' +
        // "banner" stays a card in the middle of the screen on phones too.
        '.d-banner{align-items:center;padding:16px}.d-banner .card{max-width:400px;border-radius:4px}.d-banner .side{height:168px}.d-banner .main{padding:24px 22px 12px}';
    var POP_DESIGNS = ' classic glass midnight split corner offer perks banner ', POP_BACKDROPS = ' blur dim clear ';
    // The merchant's own HTML is rebuilt from this allow-list; everything in POP_DROP is removed with its content.
    var POP_TAGS = ' div span p h1 h2 h3 h4 h5 h6 a img br hr ul ol li b strong i em u s small sup sub mark section header footer figure figcaption blockquote table thead tbody tr td th center ';
    var POP_DROP = ' script iframe frame object embed template noscript textarea select option button input form svg math link meta base title head audio video source canvas dialog ';
    function popLum(hex) { var n = parseInt(String(hex).slice(1), 16); return ((n >> 16) * 299 + ((n >> 8) & 255) * 587 + (n & 255) * 114) / 1000; }
    // Colours for one design: the button, the text on it, links, and the picture side of "split".
    function popVars(accent, design) {
        var a = /^#[0-9a-f]{6}$/i.test(accent || '') ? accent : '#111827', dark = design === 'midnight', l = popLum(a);
        var btn = dark && l < 70 ? '#ffffff' : a, link = dark ? (l < 120 ? '#ffffff' : a) : (l > 150 ? '#111827' : a);
        return '--a:' + btn + ';--on:' + (popLum(btn) > 160 ? '#111827' : '#ffffff') + ';--link:' + link + ';--brand:' + a + ';--onbrand:' + (l > 160 ? '#111827' : '#ffffff');
    }
    function popSafeCss(css) {
        return String(css || '').replace(/<\/?style[^>]*>/gi, '').replace(/@import[^;]*;?/gi, '').replace(/expression\s*\(/gi, '(').replace(/(javascript|vbscript)\s*:/gi, '').replace(/(behavior|-moz-binding)\s*:/gi, 'x:');
    }
    // https pictures and links only; links may also be mailto:, tel: or a path on the store.
    function popSafeUrl(value, isLink) {
        var u = String(value || '').trim();
        if (/^\/\/[^\/]/.test(u)) u = 'https:' + u;
        if (/^https:\/\/[^\s"'<>\\`]+$/i.test(u)) return u;
        if (isLink && (/^(mailto|tel):[^\s"'<>\\`]+$/i.test(u) || /^[\/#?][^\s"'<>\\`]*$/.test(u))) return u;
        return '';
    }
    // Builds the merchant's own HTML. Every element is created fresh from the allow-list, so scripts, event
    // handlers, forms and unknown tags never reach the page. {{form}} marks where the login fields go.
    function popSafeHtml(html, values) {
        var out = document.createElement('div'), slot = document.createElement('div'), placed = false, count = 0, src = null;
        out.className = 'html'; slot.className = 'slot';
        try { src = new DOMParser().parseFromString('<!doctype html><body>' + String(html || ''), 'text/html').body; } catch (e) {}
        function text(str, to) {
            var parts = String(str).split('{{form}}'), i, t;
            for (i = 0; i < parts.length; i++) {
                if (i > 0 && !placed) { placed = true; to.appendChild(slot); }
                t = parts[i].replace(/\{\{(brand|title|subtitle)\}\}/g, function (m, k) { return (values && values[k]) || ''; });
                if (t) to.appendChild(document.createTextNode(t));
            }
        }
        function copy(from, to, depth) {
            var kids = from.childNodes, i, n, tag, el, a, name, val;
            for (i = 0; i < kids.length; i++) {
                n = kids[i];
                if (n.nodeType === 3) { text(n.nodeValue, to); continue; }
                if (n.nodeType !== 1 || depth > 20 || ++count > 400) continue;
                tag = String(n.localName || '').toLowerCase();
                if (n.namespaceURI !== 'http://www.w3.org/1999/xhtml' || POP_DROP.indexOf(' ' + tag + ' ') !== -1) continue;
                if (tag === 'style') { el = document.createElement('style'); el.textContent = popSafeCss(n.textContent); to.appendChild(el); continue; }
                if (POP_TAGS.indexOf(' ' + tag + ' ') === -1) { copy(n, to, depth + 1); continue; }
                el = document.createElement(tag);
                for (a = 0; a < n.attributes.length; a++) {
                    name = n.attributes[a].name.toLowerCase(); val = n.attributes[a].value;
                    if (name === 'href') { val = tag === 'a' ? popSafeUrl(val, true) : ''; if (val) el.setAttribute('href', val); }
                    else if (name === 'src') { val = tag === 'img' ? popSafeUrl(val, false) : ''; if (val) el.setAttribute('src', val); }
                    else if (name === 'style') el.style.cssText = popSafeCss(val);
                    else if (/^(class|id|title|alt|width|height|role|dir|lang|colspan|rowspan|align|target|loading)$/.test(name) || /^aria-[a-z]+$/.test(name)) el.setAttribute(name, val);
                }
                if (tag === 'img' && !el.getAttribute('src')) continue;
                if (tag === 'a' && el.getAttribute('target')) el.setAttribute('rel', 'noopener noreferrer');
                copy(n, el, depth + 1);
                to.appendChild(el);
            }
        }
        if (src) copy(src, out, 0);
        if (!placed) out.appendChild(slot);
        return { el: out, slot: slot };
    }
    // The frame of the popup: backdrop, card, picture side (split, banner) and the close button.
    // c: { design, backdrop, accent, title, logo, brand_name, image, side_title, side_text, perks }
    function popShell(c) {
        var design = POP_DESIGNS.indexOf(' ' + c.design + ' ') !== -1 ? c.design : 'classic', backdrop = POP_BACKDROPS.indexOf(' ' + c.backdrop + ' ') !== -1 ? c.backdrop : 'blur';
        var mk = function (tag, cls) { var el = document.createElement(tag); if (cls) el.className = cls; return el; };
        var shade = mk('div', 'shade d-' + design + ' b-' + backdrop), card = mk('div', 'card'), main = mk('div', 'main'), x = mk('button', 'x'), side, pic, el, list, i;
        // The logo, or the brand name in its place.
        var brand = function (to) {
            var logo = popSafeUrl(c.logo, false), b;
            if (logo) { b = mk('img', 'logo'); b.alt = c.brand_name || ''; b.src = logo; to.appendChild(b); }
            else if (c.brand_name) { b = mk('div', 'wm'); b.textContent = c.brand_name; to.appendChild(b); }
        };
        shade.style.cssText = popVars(c.accent, design);
        card.setAttribute('role', 'dialog'); card.setAttribute('aria-modal', 'true'); card.setAttribute('aria-label', c.title || 'Log in');
        x.type = 'button'; x.setAttribute('aria-label', 'Close'); x.textContent = '\u00d7';
        if (design === 'split') {
            side = mk('div', 'side'); pic = popSafeUrl(c.image, false);
            if (pic) { side.className = 'side pic'; side.style.backgroundImage = 'url("' + pic + '")'; }
            if (c.side_title) { el = mk('h3'); el.textContent = c.side_title; side.appendChild(el); }
            list = (c.perks || []).filter(function (p) { return !!p; }).slice(0, 3);
            if (list.length) { el = mk('ul'); for (i = 0; i < list.length; i++) el.appendChild(mk('li')).textContent = list[i]; side.appendChild(el); }
            card.appendChild(side);
        } else if (design === 'offer') {
            side = mk('div', 'hero'); brand(side);
            if (c.side_title) { el = mk('h3'); el.textContent = c.side_title; side.appendChild(el); }
            if (c.side_text) { el = mk('p'); el.textContent = c.side_text; side.appendChild(el); }
            card.appendChild(side);
        } else if (design === 'perks') {
            side = mk('div', 'side'); brand(side);
            if (c.side_title) { el = mk('h3'); el.textContent = c.side_title; side.appendChild(el); }
            list = (c.perks || []).filter(function (p) { return !!p; }).slice(0, 3);
            if (list.length) popPerks(side, list, shade);
            card.appendChild(side);
        } else if (design === 'banner') {
            side = mk('div', 'side'); pic = popSafeUrl(c.image, false);
            if (pic && c.fit === 'whole') {
                // The whole picture, nothing cropped: the top takes the picture's own shape.
                side.className = 'side whole'; el = mk('img'); el.alt = ''; el.src = pic; side.appendChild(el);
                el.onerror = (function (to) { return function () { to.className = 'side'; to.textContent = ''; brand(to); }; })(side);
            }
            else if (pic) { side.className = 'side pic'; side.style.backgroundImage = 'url("' + pic + '")'; }
            else brand(side);
            card.appendChild(side);
        }
        card.appendChild(main); card.appendChild(x); shade.appendChild(card);
        return { shade: shade, card: card, main: main, x: x, design: design };
    }
    // The benefits of "perks": one line at a time, changing every few seconds, with a dot for each.
    function popPerks(side, list, shade) {
        var pill = document.createElement('div'), tick = document.createElement('i'), text = document.createElement('span'), dots = null, n = 0, i, timer;
        pill.className = 'perk'; tick.textContent = '\u2713'; text.textContent = list[0];
        pill.appendChild(tick); pill.appendChild(text); side.appendChild(pill);
        if (list.length < 2) return;
        dots = document.createElement('div'); dots.className = 'dots';
        for (i = 0; i < list.length; i++) dots.appendChild(document.createElement('i')).className = i ? '' : 'on';
        side.appendChild(dots);
        timer = setInterval(function () {
            if (!shade.isConnected) { clearInterval(timer); return; }   // the popup was closed
            n = (n + 1) % list.length;
            text.textContent = list[n];
            for (i = 0; i < dots.children.length; i++) dots.children[i].className = i === n ? 'on' : '';
        }, 2600);
    }
    // The line under the form: "Secured by Retner", and the store's terms and privacy pages when asked for.
    function popFoot(c) {
        var f = document.createElement('div'), NS = 'http://www.w3.org/2000/svg', s, a, logo, svg, p, i,
            // The Retner wordmark, as in the dashboard's popup previews: sparkle, bag handle (a stroke), bag, then the "r" that "etner" follows.
            marks = [
                ['M18 22c1.4 6.4 3.6 8.6 10 10-6.4 1.4-8.6 3.6-10 10-1.4-6.4-3.6-8.6-10-10 6.4-1.4 8.6-3.6 10-10z', '#0E7C45'],
                ['M36 41v-9a11 11 0 0 1 22 0v8', ''],
                ['M31 40h30c-6 5-9 12-9 20v32H29a7 7 0 0 1-7-7.5L25 46a6 6 0 0 1 6-6z', '#25B865'],
                ['M61 92V66c0-13 8-21 21-21h7v13h-5c-6 0-10 3-10 11v23z', 'currentColor']
            ];
        f.className = 'foot' + (c && c.policies ? ' two' : '');
        if (c && c.policies) {
            s = document.createElement('span');
            a = document.createElement('a'); a.href = '/policies/terms-of-service'; a.target = '_blank'; a.rel = 'noopener noreferrer'; a.textContent = 'T&C'; s.appendChild(a);
            s.appendChild(document.createTextNode(' | '));
            a = document.createElement('a'); a.href = '/policies/privacy-policy'; a.target = '_blank'; a.rel = 'noopener noreferrer'; a.textContent = 'Privacy'; s.appendChild(a);
            f.appendChild(s);
        }
        s = document.createElement('span'); s.className = 'sec'; s.appendChild(document.createTextNode('Secured by '));
        // Drawn here, nothing is fetched. Not a link: the popup must not send a shopper away in the middle of signing in.
        logo = document.createElement('span'); logo.className = 'rt'; logo.setAttribute('role', 'img'); logo.setAttribute('aria-label', 'Retner');
        svg = document.createElementNS(NS, 'svg'); svg.setAttribute('viewBox', '6 18 85 74'); svg.setAttribute('width', '15'); svg.setAttribute('height', '13');
        svg.setAttribute('aria-hidden', 'true'); svg.setAttribute('focusable', 'false');
        for (i = 0; i < marks.length; i++) {
            p = document.createElementNS(NS, 'path'); p.setAttribute('d', marks[i][0]);
            if (marks[i][1]) p.setAttribute('fill', marks[i][1]);
            else { p.setAttribute('fill', 'none'); p.setAttribute('stroke', '#25B865'); p.setAttribute('stroke-width', '6'); p.setAttribute('stroke-linecap', 'round'); }
            svg.appendChild(p);
        }
        logo.appendChild(svg);
        p = document.createElement('b'); p.setAttribute('aria-hidden', 'true'); p.textContent = 'etner'; logo.appendChild(p);
        // The Retner logo itself (a small picture: window.__retnerPassLogo, set by the page), where its dark letters can
        // be read. On the dark design, on a page that does not pass the picture, or if it does not load, the drawn mark above stays.
        var pic = /^(https:\/\/|\/)/.test(String(window.__retnerPassLogo || '')) && !(c && c.design === 'midnight') ? document.createElement('img') : null;
        if (pic) {
            var drawn = [svg, p];
            pic.alt = ''; pic.width = 63; pic.height = 18; pic.decoding = 'async';
            pic.onload = function () { if (pic.naturalWidth < 8) return; drawn.forEach(function (n) { n.style.display = 'none'; }); pic.style.display = 'block'; logo.className = 'rt pic'; };
            pic.style.display = 'none';
            pic.src = window.__retnerPassLogo;
            logo.appendChild(pic);
        }
        s.appendChild(logo);
        f.appendChild(s);
        return f;
    }
    // Logo (or the icon), heading and one line of text.
    function popHead(c, icon, title, text) {
        var f = document.createDocumentFragment(), logo = popSafeUrl(c && c.logo, false), el;
        if (logo) { el = document.createElement('img'); el.className = 'logo'; el.alt = (c && c.brand_name) || ''; el.src = logo; f.appendChild(el); }
        else if (icon) { el = document.createElement('div'); el.className = 'mark'; el.appendChild(icon); f.appendChild(el); }
        el = document.createElement('h2'); el.textContent = title || ''; f.appendChild(el);
        if (text) { el = document.createElement('p'); el.textContent = text; f.appendChild(el); }
        return f;
    }
    /* pass-popup:end */

    // After an error half way through opening: nothing of the popup is left behind.
    function dropLogin() {
        var list = document.querySelectorAll('[data-retner-pass-modal]'), i;
        for (i = 0; i < list.length; i++) if (list[i].parentNode) list[i].parentNode.removeChild(list[i]);
        if (modal) { if (modal.timer) clearInterval(modal.timer); if (modal.check) clearTimeout(modal.check); try { document.removeEventListener('keydown', modal.onKey, true); } catch (e) {} }
        modal = null;
    }
    // Can the shopper see the popup and tap it? Its card must have a size, be inside the window and not lie under something else.
    function popupShown(host) {
        var card = (host.shadowRoot || host).querySelector('.card'), W = window.innerWidth || document.documentElement.clientWidth, H = window.innerHeight || document.documentElement.clientHeight;
        if (!card || !host.parentNode) return false;
        var b = card.getBoundingClientRect(), l = Math.max(b.left, 0), r = Math.min(b.right, W), t = Math.max(b.top, 0), d = Math.min(b.bottom, H);
        if (r - l < 40 || d - t < 40) return false;
        var pts = [[0.5, 0.5], [0.2, 0.2], [0.8, 0.2], [0.2, 0.8], [0.8, 0.8]], i, el;
        for (i = 0; i < pts.length; i++) {
            el = document.elementFromPoint(l + (r - l) * pts[i][0], t + (d - t) * pts[i][1]);
            if (el && (el === host || host.contains(el))) return true;
        }
        return false;
    }
    // Looked at shortly after it opens. A theme that hides or covers it: first it is moved out of the page body
    // (some themes move or scale the body); if that does not help, the shopper gets the theme's own login page.
    function checkLogin(again) {
        if (!modal) return;
        modal.check = null;
        if (modal.step === 'done' || document.hidden || popupShown(modal.host)) return;
        if (!again) {
            try { document.documentElement.appendChild(modal.host); var f = modal.root.querySelector('input:not([type=checkbox]), .btn'); if (f) f.focus(); } catch (e) {}
            modal.check = setTimeout(function () { checkLogin(true); }, 300);
            return;
        }
        var to = modal.back;
        try { console.warn('Retner login popup is hidden by this theme' + (to ? '; opening the store login page instead' : '')); } catch (e2) {}
        closeLogin('hidden');
        if (to) location.href = to;
    }
    function closeLogin(reason) {
        if (!modal) return;
        if (modal.timer) clearInterval(modal.timer);
        if (modal.check) clearTimeout(modal.check);
        document.removeEventListener('keydown', modal.onKey, true);
        if (modal.host.parentNode) modal.host.parentNode.removeChild(modal.host);
        if (reason !== 'done') track('popup_closed', { popup: 'login', step: modal.step });
        try { if (modal.returnTo && modal.returnTo.focus) modal.returnTo.focus(); } catch (e) {}
        modal = null;
    }

    function openLogin(how, back) {
        if (!cfg || !cfg.enabled) return false;
        if (modal) return true;
        var host = document.createElement('div');
        host.setAttribute('data-retner-pass-modal', '');
        keepShown(host, true);
        var root = host.attachShadow ? host.attachShadow({ mode: 'open' }) : host;
        root.appendChild(h('style', { text: POP_CSS + '@media (max-width:640px){' + POP_CSS_PHONE + '}' }));
        if (cfg.css) root.appendChild(h('style', { text: popSafeCss(cfg.css) }));   // the merchant's own CSS, after ours so it wins
        var shell = popShell(cfg), body = h('div');
        shell.main.appendChild(body);
        shell.x.addEventListener('click', function () { closeLogin(); });
        shell.shade.addEventListener('mousedown', function (e) { if (e.target === shell.shade) closeLogin(); });
        root.appendChild(shell.shade);
        modal = { host: host, root: root, body: body, step: 'phone', timer: null, check: null, back: back || '', returnTo: document.activeElement,
            onKey: function (e) { if (e.key === 'Escape') closeLogin(); } };
        autoDone = true;   // once the shopper has seen the popup on this page, it does not open again by itself
        document.addEventListener('keydown', modal.onKey, true);
        document.body.appendChild(host);
        var known_ = cfg.welcome && known();
        track('popup_shown', { popup: 'login', auto: how === 'auto', welcome: !!known_ });
        if (known_) welcomeStep(known_);
        else { count('view'); phoneStep({}); }
        modal.check = setTimeout(function () { checkLogin(false); }, 700);
        return true;
    }

    function setBody(kids) { modal.body.textContent = ''; kids.forEach(function (k) { if (k) modal.body.appendChild(k); }); }
    // With the merchant's own HTML, the fields go where it says {{form}}; otherwise the form is the whole popup.
    function paint(form) {
        if (!cfg.html) { setBody([form]); return; }
        var own = popSafeHtml(cfg.html, { brand: cfg.brand_name, title: cfg.title, subtitle: cfg.subtitle });
        own.slot.appendChild(form);
        setBody([own.el]);
    }
    function brandFoot() { return popFoot(cfg); }
    function label(text, must) { return h('div', { class: 'lab' }, must ? [text + ' ', h('b', { text: '*' })] : text); }
    function sendError(r) { return r.data.error || 'We could not send the code. Please try again.'; }

    // A shopper who logged in on this device before: one tap sends the code to the same number.
    // If they are still logged in (the greeting that opens by itself), the tap just lets them carry on.
    function welcomeStep(k) {
        if (!modal) return;
        modal.step = 'welcome';
        var s = session(), w = cfg.welcome || {}, who = (s && s.n) || k.n || w.guest || '', name = who ? ', ' + who : '';   // "Welcome back, Asha" or "Welcome back, valued customer"
        if (!s) count('wb_view');
        var err = h('div', { class: 'err', role: 'alert' });
        var btn = h('button', { class: 'btn', type: 'submit', text: 'Continue as ' + masked(k) });
        var data = { country: k.c, digits: k.d, phone: k.cc + k.d, consent: false, back: true };
        var old = s ? null : kept(k);   // logged out on this device, the login itself is still good
        var other = h('button', { class: 'link', type: 'button', text: 'Use another number', onclick: function () {
            forget();
            if (old) api('logout', { token: old });
            if (s) { clearSession(); if (s.t) api('logout', { token: s.t }); }
            count('view'); phoneStep({});
        } });
        var failed = function (r) { btn.disabled = false; btn.textContent = 'Continue as ' + masked(k); err.textContent = sendError(r); };
        var withCode = function () { btn.textContent = cfg.no_code ? 'One moment\u2026' : 'Sending code\u2026'; enter(data, 'welcome', failed); };
        paint(h('form', { novalidate: true, onsubmit: function (e) {
            e.preventDefault();
            if (s) { closeLogin('done'); return; }
            btn.disabled = true; btn.textContent = 'One moment\u2026'; err.textContent = '';
            if (!old) { withCode(); return; }
            // One tap, no code: the server says whether that login still stands. If not, the code is sent as before.
            api('resume', { token: old }).then(function (r) {
                if (!modal) return;
                if (r.data.success) { loggedIn({ token: old, expires_at: r.data.expires_at || k.exp, profile: { first_name: r.data.first_name || k.n || '' }, after_login: cfg.after_login }, data, true); return; }
                if (r.status === 401 || r.data.code === 'session') { old = null; unkeep(); withCode(); return; }
                failed(r);
            });
        } }, [
            cfg.html ? null : popHead(cfg, iconSvg(26), (w.title || 'Welcome back') + name, s ? 'You are logged in with this number.' : 'Log in again with the number you used last time.'),
            cfg.html ? h('h2', { text: (w.title || 'Welcome back') + name }) : null,
            err, btn, h('div', { class: 'links' }, other), brandFoot()]));
        setTimeout(function () { try { btn.focus(); } catch (e) {} }, 60);
    }

    // The number is in. While the Retner team keeps login codes switched off, the number alone logs the shopper in.
    // With codes on, the code is sent. The setting this browser holds can be a few minutes old, so each way falls
    // back to the other once when the server says so ("code_needed" / "no_code").
    function enter(data, step, failed) {
        var tried = {};
        var withCode = function () {
            tried.code = true;
            api('otp/send', { phone: data.phone, country: data.country }).then(function (r) {
                if (!modal) return;
                if (r.data.success) { track('popup_submitted', { popup: 'login', step: step, via: r.data.via }); codeStep(data, r.data); return; }
                if (r.data.code === 'no_code' && !tried.quick) { cfg.no_code = true; quick(); return; }
                failed(r);
            });
        };
        var quick = function () {
            tried.quick = true;
            api('quick', { phone: data.phone, country: data.country, consent: data.consent, name: data.name || undefined, back: data.back === true, vid: visitorId(), page: location.pathname }).then(function (r) {
                if (!modal) return;
                if (r.data.success && r.data.quick) { track('popup_submitted', { popup: 'login', step: step, via: 'none' }); quickIn(r.data, data); return; }
                if (r.data.code === 'code_needed' && !tried.code) { cfg.no_code = false; withCode(); return; }
                failed(r);
            });
        };
        if (cfg.no_code) quick(); else withCode();
    }
    function quickIn(res, data) {
        var name = String(res.first_name || '').slice(0, 40);
        setQuick(name);
        remember(data, { first_name: name });
        mark('return', today()); mark('greet', today());
        try { document.dispatchEvent(new CustomEvent('retner:login', { detail: { new_customer: false, verified: false } })); } catch (e) {}
        setBody([h('div', { class: 'center' }, [h('div', { class: 'ok', text: '\u2713' }), h('h2', { text: name ? 'Welcome, ' + name : 'You are logged in' }), h('p', { text: 'You can keep shopping.' })])]);
        modal.step = 'done';
        setTimeout(function () { closeLogin('done'); if (accountEl()) renderAccount(); }, 900);
    }

    // What the country list next to the number shows, as the merchant chose: "+91" (code, also when nothing is set), "IN" (country) or "+91 IN" (both).
    function dialMode() { return cfg && (cfg.dial === 'country' || cfg.dial === 'both') ? cfg.dial : 'code'; }
    // Two countries with the same code (+1) keep their letters, so the shopper can tell them apart.
    function dialText(c, mode) {
        if (mode === 'country') return c[0];
        if (mode === 'both') return c[1] + ' ' + c[0];
        return COUNTRIES.filter(function (x) { return x[1] === c[1]; }).length > 1 ? c[1] + ' ' + c[0] : c[1];
    }

    function phoneStep(keep) {
        if (!modal) return;
        modal.step = 'phone';
        var def = keep.country || cfg.country || 'IN', dial = dialMode();
        var select = h('select', { class: 'dial-' + dial, 'aria-label': 'Country code' }, COUNTRIES.map(function (c) { return h('option', { value: c[0], selected: c[0] === def, text: dialText(c, dial) }); }));
        var input = h('input', { type: 'tel', inputmode: 'numeric', autocomplete: 'tel-national', placeholder: 'Mobile number', 'aria-label': 'Mobile number', maxlength: '15', value: keep.digits || '' });
        var name = cfg.ask_name ? h('input', { class: 'name', type: 'text', autocomplete: 'name', placeholder: 'Your name', 'aria-label': 'Your name', maxlength: '80', value: keep.name || '' }) : null;
        var go = cfg.button || 'Continue';
        var consent = cfg.consent ? h('input', { type: 'checkbox', checked: keep.consent !== undefined ? keep.consent : !!cfg.consent.checked }) : null;
        var err = h('div', { class: 'err', role: 'alert' });
        var btn = h('button', { class: 'btn', type: 'submit', text: go });
        var form = h('form', { novalidate: true, onsubmit: function (e) {
            e.preventDefault();
            if (name && name.value.trim().length < 2) { err.textContent = 'Enter your name.'; name.focus(); return; }
            var digits = input.value.replace(/\D/g, '').replace(/^0+/, ''), c = COUNTRIES.filter(function (x) { return x[0] === select.value; })[0] || COUNTRIES[0];
            if (c[0] === 'IN' ? !/^[6-9]\d{9}$/.test(digits) : digits.length < 6 || digits.length > 14) { err.textContent = 'Enter a valid mobile number.'; input.focus(); return; }
            var data = { country: c[0], digits: digits, phone: c[1] + digits, consent: consent ? consent.checked : false, name: name ? name.value.trim() : '' };
            btn.disabled = true; btn.textContent = cfg.no_code ? 'One moment\u2026' : 'Sending code\u2026'; err.textContent = '';
            enter(data, 'phone', function (r) { btn.disabled = false; btn.textContent = go; err.textContent = sendError(r); });
        } }, [
            cfg.html ? null : popHead(cfg, iconSvg(26), cfg.title || 'Log in or sign up', cfg.subtitle || ''),
            name ? label('Name', true) : null, name,
            label('Phone', true),
            h('div', { class: 'row' }, [select, input]),
            consent ? h('label', { class: 'check' }, [consent, h('span', { text: cfg.consent.text })]) : null,
            err, btn, brandFoot()]);
        paint(form);
        setTimeout(function () { try { (name && !name.value ? name : input).focus(); } catch (e) {} }, 60);
    }

    function codeStep(data, sent) {
        if (!modal) return;
        modal.step = 'code';
        var names = { whatsapp: 'WhatsApp', sms: 'SMS', test: 'SMS' };
        var input = h('input', { class: 'code', type: 'text', inputmode: 'numeric', autocomplete: 'one-time-code', pattern: '[0-9]*', maxlength: '6', placeholder: '\u2022\u2022\u2022\u2022\u2022\u2022', 'aria-label': '6-digit code' });
        var err = h('div', { class: 'err', role: 'alert' });
        var btn = h('button', { class: 'btn', type: 'submit', text: 'Verify' });
        var resend = h('button', { class: 'link', type: 'button', disabled: true });
        var other = (sent.other_channels || [])[0];
        var switchBtn = other ? h('button', { class: 'link', type: 'button', disabled: true, text: 'Send by ' + (names[other] || other) }) : null;
        var busy = false;
        function countdown(seconds) {
            var left = seconds;
            if (modal.timer) clearInterval(modal.timer);
            var tick = function () {
                if (left > 0) { resend.disabled = true; resend.textContent = 'Resend code in ' + left + 's'; if (switchBtn) switchBtn.disabled = true; left--; return; }
                clearInterval(modal.timer); modal.timer = null; resend.disabled = false; resend.textContent = 'Resend code'; if (switchBtn) switchBtn.disabled = false;
            };
            tick(); modal.timer = setInterval(tick, 1000);
        }
        function sendAgain(channel) {
            err.textContent = ''; resend.disabled = true; if (switchBtn) switchBtn.disabled = true;
            api('otp/send', { phone: data.phone, country: data.country, channel: channel }).then(function (r) {
                if (!modal) return;
                if (r.data.success) { codeStep(data, r.data); return; }
                err.textContent = r.data.error || 'We could not send the code.'; countdown(r.data.retry_in ? Math.min(60, r.data.retry_in) : 5);
            });
        }
        resend.addEventListener('click', function () { sendAgain(sent.via === 'test' ? undefined : sent.via); });
        if (switchBtn) switchBtn.addEventListener('click', function () { sendAgain(other); });
        function submit() {
            var code = input.value.replace(/\D/g, '');
            if (busy) return;
            if (code.length !== 6) { err.textContent = 'Enter the 6-digit code.'; return; }
            busy = true; btn.disabled = true; btn.textContent = 'Checking\u2026'; err.textContent = '';
            api('otp/verify', { phone: data.phone, country: data.country, code: code, consent: data.consent, name: data.name || undefined, back: data.back === true, vid: visitorId(), page: location.pathname }).then(function (r) {
                if (!modal) return;
                busy = false;
                if (r.data.success && r.data.token) { loggedIn(r.data, data); return; }
                btn.disabled = false; btn.textContent = 'Verify'; input.value = ''; input.focus();
                err.textContent = r.data.error || 'That code is not right.';
            });
        }
        input.addEventListener('input', function () { input.value = input.value.replace(/\D/g, '').slice(0, 6); if (input.value.length === 6) submit(); });
        paint(h('form', { novalidate: true, onsubmit: function (e) { e.preventDefault(); submit(); } }, [
            popHead(cfg.html ? null : cfg, cfg.html ? null : iconSvg(26), 'Enter the code', 'We sent a 6-digit code to ' + (sent.to || data.phone) + ' on ' + (names[sent.via] || 'SMS') + '.'),
            input, err, btn,
            h('div', { class: 'links' }, [resend, switchBtn, h('button', { class: 'link', type: 'button', text: 'Change number', onclick: function () { if (modal.timer) clearInterval(modal.timer); phoneStep(data); } })]),
            brandFoot()]));
        countdown(sent.resend_in || 30);
        setTimeout(function () { try { input.focus(); } catch (e) {} }, 60);
    }

    // resumed: "Welcome back" let the shopper in with the login this device had kept (no code this time).
    function loggedIn(res, data, resumed) {
        setSession(res.token, res.expires_at, res.profile);
        remember(data, res.profile);
        mark('return', today()); mark('greet', today());   // logging in today is not "coming back" today
        track('popup_submitted', { popup: 'login', step: resumed ? 'welcome' : 'code', consent: !!data.consent, new_customer: !!res.new_customer, back: !!data.back, resumed: resumed ? true : undefined });
        try { document.dispatchEvent(new CustomEvent('retner:login', { detail: { new_customer: !!res.new_customer } })); } catch (e) {}
        var name = res.profile && res.profile.first_name;
        setBody([h('div', { class: 'center' }, [h('div', { class: 'ok', text: '\u2713' }), h('h2', { text: name ? 'Welcome back, ' + name : 'You are logged in' }),
            h('p', { text: accountEl() || res.after_login !== 'stay' ? 'Opening your account\u2026' : 'You can keep shopping.' })])]);
        modal.step = 'done';
        setTimeout(function () {
            if (accountEl()) { closeLogin('done'); renderAccount(); }
            else if (res.after_login === 'stay') closeLogin('done');
            else location.href = ACCOUNT_URL;
        }, 900);
    }

    // ------------------------------------------------------------ account page
    function accountEl() { return document.getElementById('retner-pass-account'); }

    var ACCOUNT_CSS = ':host{display:block;color:#111827;font-family:inherit;font-size:15px;line-height:1.5;text-align:left}*{box-sizing:border-box}' +
        '.wrap{max-width:1040px;margin:0 auto}.top{display:flex;align-items:center;gap:14px;margin-bottom:22px}.avatar{width:52px;height:52px;border-radius:50%;background:var(--a);color:var(--on);display:flex;align-items:center;justify-content:center;font-weight:700;font-size:19px;flex:none}' +
        '.top h1{margin:0;font-size:24px;line-height:1.2;font-weight:700;letter-spacing:-.01em;color:inherit}.top p{margin:2px 0 0;color:#6b7280;font-size:14px}.grow{flex:1;min-width:0}' +
        '.grid{display:grid;grid-template-columns:minmax(0,340px) minmax(0,1fr);gap:18px;align-items:start}@media (max-width:820px){.grid{grid-template-columns:minmax(0,1fr)}.top h1{font-size:20px}}' +
        '.col{display:flex;flex-direction:column;gap:18px;min-width:0}.card{background:#fff;border:1px solid #e5e7eb;border-radius:16px;padding:18px;min-width:0}' +
        '.card h2{margin:0;font-size:16px;font-weight:700;color:#111827}.head{display:flex;align-items:center;justify-content:space-between;gap:10px;margin-bottom:12px}' +
        '.btn{display:inline-flex;align-items:center;justify-content:center;min-height:42px;padding:0 16px;border-radius:10px;border:1.5px solid var(--a);background:var(--a);color:var(--on);font:600 14px/1 inherit;font-family:inherit;cursor:pointer;text-decoration:none;white-space:nowrap}' +
        '.btn.ghost{background:#fff;color:#111827;border-color:#d1d5db}.btn.small{min-height:36px;padding:0 12px;font-size:13px}.btn[disabled]{opacity:.55;cursor:default}.btn.wide{width:100%}' +
        '.link{border:0;background:none;padding:6px 0;font:600 13.5px/1.2 inherit;font-family:inherit;color:var(--a);cursor:pointer;text-decoration:underline;text-underline-offset:3px}.link.danger{color:#b91c1c}' +
        '.rowi{display:flex;align-items:center;justify-content:space-between;gap:12px;padding:11px 0;border-top:1px solid #f1f2f4}.rowi:first-of-type{border-top:0}.rowi .k{font-size:12.5px;color:#6b7280}.rowi .v{font-weight:600;overflow-wrap:anywhere}' +
        '.pill{display:inline-flex;align-items:center;gap:4px;padding:3px 9px;border-radius:999px;font-size:12px;font-weight:600;background:#f3f4f6;color:#374151;white-space:nowrap}.pill.good{background:#dcfce7;color:#166534}.pill.warn{background:#fef3c7;color:#92400e}.pill.bad{background:#fee2e2;color:#991b1b}.pill.info{background:#dbeafe;color:#1e40af}' +
        '.bar{height:8px;border-radius:999px;background:#eef0f3;overflow:hidden;margin:10px 0 6px}.bar i{display:block;height:100%;background:var(--a);border-radius:999px}' +
        '.todo{display:flex;align-items:center;gap:10px;width:100%;padding:11px 12px;margin-top:8px;border:1px solid #e5e7eb;border-radius:12px;background:#fafafa;font:600 14px/1.3 inherit;font-family:inherit;color:#111827;cursor:pointer;text-align:left}.todo:hover{border-color:var(--a)}.todo span{flex:1}.todo b{color:var(--a);font-size:18px;line-height:1}' +
        '.addr{border:1px solid #e5e7eb;border-radius:12px;padding:13px 14px;margin-top:10px}.addr p{margin:0;color:#374151}.addr .nm{font-weight:700;color:#111827;display:flex;align-items:center;gap:8px;flex-wrap:wrap}.acts{display:flex;gap:16px;flex-wrap:wrap;margin-top:6px}' +
        '.order{border:1px solid #e5e7eb;border-radius:12px;padding:14px;margin-top:10px}.order .oh{display:flex;justify-content:space-between;gap:10px;flex-wrap:wrap;align-items:center}.order .on{font-weight:700}.order .od{color:#6b7280;font-size:13px}.omore{margin-top:12px}.onote{margin:12px 2px 0;text-align:center}' +
        '.items{display:flex;gap:10px;margin:12px 0;align-items:center;min-width:0}.thumb{width:56px;height:56px;border-radius:10px;border:1px solid #e5e7eb;object-fit:cover;background:#f3f4f6;flex:none}.thumb.ph{display:flex;align-items:center;justify-content:center;color:#9ca3af;font-size:12px;font-weight:600}' +
        '.ititle{min-width:0;flex:1;font-size:14px;color:#374151;overflow:hidden;text-overflow:ellipsis;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical}.of{display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap}.total{font-weight:700}.oa{display:flex;gap:8px;flex-wrap:wrap}' +
        '.empty{text-align:center;padding:22px 10px;color:#6b7280}.empty p{margin:0 0 12px}.muted{color:#6b7280;font-size:13px}.skel{height:120px;border-radius:16px;background:linear-gradient(90deg,#f3f4f6,#e9ebef,#f3f4f6);background-size:200% 100%;animation:sh 1.2s linear infinite}@keyframes sh{to{background-position:-200% 0}}' +
        '@media (prefers-reduced-motion:reduce){.skel{animation:none}}' +
        '.dshade{position:fixed;inset:0;background:rgba(17,24,39,.55);-webkit-backdrop-filter:var(--bf,none);backdrop-filter:var(--bf,none);display:flex;align-items:center;justify-content:center;padding:16px;z-index:2147482000;font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,Helvetica,Arial,sans-serif}' +
        '.dlg{width:100%;max-width:460px;max-height:92vh;overflow:auto;background:#fff;color:#111827;border-radius:16px;padding:20px;box-shadow:0 24px 60px rgba(0,0,0,.28)}@media (max-width:520px){.dshade{align-items:flex-end;padding:0}.dlg{max-width:none;border-radius:18px 18px 0 0;padding-bottom:max(20px,env(safe-area-inset-bottom))}}' +
        '.dlg h3{margin:0;font-size:18px;font-weight:700}.dh{display:flex;justify-content:space-between;align-items:center;margin-bottom:14px}.x{width:36px;height:36px;border:0;background:transparent;border-radius:50%;cursor:pointer;color:#6b7280;font-size:22px;line-height:1}.x:hover{background:#f3f4f6}' +
        'label.f{display:block;font-size:13px;font-weight:600;color:#374151;margin-top:12px}label.f input,label.f select{display:block;width:100%;height:46px;margin-top:5px;border:1.5px solid #d1d5db;border-radius:10px;padding:0 12px;font:400 16px/1 inherit;font-family:inherit;color:#111827;background:#fff;outline:none}' +
        'label.f input:focus,label.f select:focus{border-color:var(--a)}.two{display:grid;grid-template-columns:1fr 1fr;gap:10px}.chk{display:flex;gap:10px;align-items:center;margin-top:14px;font-size:14px;color:#374151}.chk input{width:18px;height:18px;accent-color:var(--a)}' +
        '.err{min-height:20px;margin-top:10px;font-size:13px;color:#b91c1c}.dact{display:flex;gap:10px;margin-top:6px}.dact .btn{flex:1;min-height:46px}' +
        '.toast{position:fixed;left:50%;bottom:24px;transform:translateX(-50%);background:#111827;color:#fff;padding:11px 18px;border-radius:999px;font-size:14px;z-index:2147482500;box-shadow:0 8px 24px rgba(0,0,0,.25);max-width:90vw}';

    function toast(text) {
        if (!accountView) return;
        var t = h('div', { class: 'toast', role: 'status', text: text });
        accountView.root.appendChild(t);
        setTimeout(function () { if (t.parentNode) t.parentNode.removeChild(t); }, 2600);
    }
    function dialog(title, build) {
        var body = h('div');
        function close() { document.removeEventListener('keydown', onKey, true); if (shade.parentNode) shade.parentNode.removeChild(shade); }
        function onKey(e) { if (e.key === 'Escape') close(); }
        var shade = h('div', { class: 'dshade', onmousedown: function (e) { if (e.target === shade) close(); } },
            h('div', { class: 'dlg', role: 'dialog', 'aria-modal': 'true', 'aria-label': title }, [
                h('div', { class: 'dh' }, [h('h3', { text: title }), h('button', { class: 'x', type: 'button', 'aria-label': 'Close', onclick: close }, '\u00d7')]), body]));
        document.addEventListener('keydown', onKey, true);
        accountView.root.appendChild(shade);
        build(body, close);
        var first = body.querySelector('input, select'); if (first) setTimeout(function () { try { first.focus(); } catch (e) {} }, 60);
    }
    function field(label, attrs) { var input = h('input', attrs); return { el: h('label', { class: 'f' }, [label, input]), input: input }; }
    // Runs an account call; an expired login sends the shopper back to the login popup.
    function call(path, body, btn, err, busyText) {
        var s = session();
        if (!s || !s.t) { renderAccount(); return Promise.resolve(null); }
        var text = btn ? btn.textContent : '';
        if (btn) { btn.disabled = true; if (busyText) btn.textContent = busyText; }
        if (err) err.textContent = '';
        body = body || {}; body.token = s.t;
        return api(path, body).then(function (r) {
            if (btn) { btn.disabled = false; btn.textContent = text; }
            if (r.status === 401 || r.data.code === 'session') { clearSession(); renderAccount(); return null; }
            if (!r.data.success) { if (err) err.textContent = r.data.error || 'Something went wrong. Please try again.'; else toast(r.data.error || 'Something went wrong.'); return null; }
            return r.data;
        });
    }

    function money(amount, currency) {
        try { return new Intl.NumberFormat(undefined, { style: 'currency', currency: currency || 'INR', maximumFractionDigits: 2 }).format(Number(amount) || 0); }
        catch (e) { return (currency || '') + ' ' + amount; }
    }
    function day(iso) { try { return new Date(iso).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' }); } catch (e) { return ''; } }
    function orderStatus(o) {
        if (o.cancelled) return ['Cancelled', 'bad'];
        if (o.payment === 'REFUNDED') return ['Refunded', 'warn'];
        if (o.fulfillment === 'FULFILLED') return ['Shipped', 'good'];
        if (o.fulfillment === 'PARTIALLY_FULFILLED') return ['Partly shipped', 'info'];
        if (o.fulfillment === 'RESTOCKED') return ['Returned', 'warn'];
        if (o.fulfillment === 'ON_HOLD') return ['On hold', 'warn'];
        return ['Processing', 'info'];
    }

    function editName(state) {
        dialog('Your name', function (body, close) {
            var first = field('First name', { type: 'text', autocomplete: 'given-name', maxlength: '80', value: state.profile.first_name || '' });
            var last = field('Last name', { type: 'text', autocomplete: 'family-name', maxlength: '80', value: state.profile.last_name || '' });
            var err = h('div', { class: 'err', role: 'alert' }), btn = h('button', { class: 'btn', type: 'submit', text: 'Save' });
            body.appendChild(h('form', { novalidate: true, onsubmit: function (e) {
                e.preventDefault();
                if (!first.input.value.trim()) { err.textContent = 'Enter your first name.'; return; }
                call('name', { first_name: first.input.value.trim(), last_name: last.input.value.trim() }, btn, err, 'Saving\u2026').then(function (d) {
                    if (!d) return;
                    var s = session(); if (s) { s.n = d.profile.first_name; write(TOKEN_KEY, s); } rememberName(d.profile.first_name);
                    close(); toast('Name saved'); loadAccount();
                });
            } }, [h('div', { class: 'two' }, [first.el, last.el]), err, h('div', { class: 'dact' }, btn)]));
        });
    }

    function editEmail(state) {
        dialog(state.profile.email ? 'Verify your email' : 'Add your email', function (body, close) {
            function askEmail(value) {
                body.textContent = '';
                var email = field('Email address', { type: 'email', autocomplete: 'email', inputmode: 'email', maxlength: '200', value: value || '' });
                var err = h('div', { class: 'err', role: 'alert' }), btn = h('button', { class: 'btn', type: 'submit', text: 'Send code' });
                body.appendChild(h('form', { novalidate: true, onsubmit: function (e) {
                    e.preventDefault();
                    var v = email.input.value.trim();
                    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(v)) { err.textContent = 'Enter a valid email address.'; return; }
                    call('email/send', { email: v }, btn, err, 'Sending\u2026').then(function (d) { if (d) askCode(v, d); });
                } }, [h('p', { class: 'muted', text: 'We will email you a 6-digit code to confirm it is yours.' }), email.el, err, h('div', { class: 'dact' }, btn)]));
                setTimeout(function () { try { email.input.focus(); } catch (e) {} }, 60);
            }
            function askCode(email, sent) {
                body.textContent = '';
                var code = field('6-digit code', { type: 'text', inputmode: 'numeric', autocomplete: 'one-time-code', maxlength: '6' });
                var err = h('div', { class: 'err', role: 'alert' }), btn = h('button', { class: 'btn', type: 'submit', text: 'Verify' });
                body.appendChild(h('form', { novalidate: true, onsubmit: function (e) {
                    e.preventDefault();
                    var v = code.input.value.replace(/\D/g, '');
                    if (v.length !== 6) { err.textContent = 'Enter the 6-digit code.'; return; }
                    call('email/verify', { email: email, code: v }, btn, err, 'Checking\u2026').then(function (d) { if (!d) return; close(); toast('Email verified'); loadAccount(); });
                } }, [h('p', { class: 'muted', text: 'Enter the code we sent to ' + (sent.to || email) + '.' }), code.el, err,
                    h('div', { class: 'dact' }, [h('button', { class: 'btn ghost', type: 'button', text: 'Change email', onclick: function () { askEmail(email); } }), btn])]));
                setTimeout(function () { try { code.input.focus(); } catch (e) {} }, 60);
            }
            askEmail(state.profile.email);
        });
    }

    function editAddress(state, a) {
        var p = state.profile, cur = a || {};
        dialog(a ? 'Edit address' : 'Add address', function (body, close) {
            var first = field('First name', { type: 'text', autocomplete: 'given-name', maxlength: '60', value: cur.first_name || p.first_name || '' });
            var last = field('Last name', { type: 'text', autocomplete: 'family-name', maxlength: '60', value: cur.last_name || p.last_name || '' });
            var phone = field('Phone', { type: 'tel', autocomplete: 'tel', maxlength: '20', value: cur.phone || p.phone || '' });
            var a1 = field('House / flat, street', { type: 'text', autocomplete: 'address-line1', maxlength: '120', value: cur.address1 || '' });
            var a2 = field('Area, landmark (optional)', { type: 'text', autocomplete: 'address-line2', maxlength: '120', value: cur.address2 || '' });
            var city = field('City', { type: 'text', autocomplete: 'address-level2', maxlength: '60', value: cur.city || '' });
            var zip = field('PIN / ZIP code', { type: 'text', autocomplete: 'postal-code', maxlength: '12', value: cur.zip || '' });
            var cc = cur.country_code || (cfg && cfg.country) || 'IN';
            var known = COUNTRIES.some(function (c) { return c[0] === cc; });
            var country = h('select', { autocomplete: 'country' }, COUNTRIES.map(function (c) { return h('option', { value: c[0], selected: c[0] === cc, text: c[2] }); })
                .concat(known ? [] : [h('option', { value: cc, selected: true, text: cur.country || cc })]));
            var stateBox = h('div');
            var stateInput = null;
            function drawState() {
                stateBox.textContent = '';
                if (country.value === 'IN') {
                    stateInput = h('select', { autocomplete: 'address-level1' }, [h('option', { value: '', text: 'Select state' })].concat(IN_STATES.map(function (s) { return h('option', { value: s[0], selected: s[0] === cur.province_code, text: s[1] }); })));
                    stateBox.appendChild(h('label', { class: 'f' }, ['State', stateInput]));
                } else {
                    stateInput = h('input', { type: 'text', autocomplete: 'address-level1', maxlength: '6', placeholder: 'For example CA', value: country.value === cur.country_code ? cur.province_code || '' : '' });
                    stateBox.appendChild(h('label', { class: 'f' }, ['State / province code (optional)', stateInput]));
                }
            }
            country.addEventListener('change', drawState); drawState();
            var def = h('input', { type: 'checkbox', checked: a ? !!a.is_default : !state.addresses.length });
            var err = h('div', { class: 'err', role: 'alert' }), btn = h('button', { class: 'btn', type: 'submit', text: 'Save address' });
            body.appendChild(h('form', { novalidate: true, onsubmit: function (e) {
                e.preventDefault();
                if (!first.input.value.trim() || !a1.input.value.trim() || !city.input.value.trim() || !zip.input.value.trim()) { err.textContent = 'Please fill in the name, address, city and PIN / ZIP code.'; return; }
                if (country.value === 'IN' && !/^\d{6}$/.test(zip.input.value.trim())) { err.textContent = 'Enter a 6-digit PIN code.'; return; }
                if (country.value === 'IN' && !stateInput.value) { err.textContent = 'Select your state.'; return; }
                call('address/save', { id: a ? a.id : undefined, make_default: def.checked, address: { first_name: first.input.value, last_name: last.input.value, phone: phone.input.value, address1: a1.input.value,
                    address2: a2.input.value, city: city.input.value, zip: zip.input.value, country_code: country.value, province_code: stateInput.value } }, btn, err, 'Saving\u2026')
                    .then(function (d) { if (!d) return; close(); toast('Address saved'); loadAccount(); });
            } }, [h('div', { class: 'two' }, [first.el, last.el]), phone.el, a1.el, a2.el, h('div', { class: 'two' }, [city.el, zip.el]),
                h('div', { class: 'two' }, [h('label', { class: 'f' }, ['Country', country]), stateBox]),
                h('label', { class: 'chk' }, [def, 'Use as my default address']), err, h('div', { class: 'dact' }, btn)]));
        });
    }

    function removeAddress(a) {
        dialog('Remove this address?', function (body, close) {
            var err = h('div', { class: 'err', role: 'alert' });
            var btn = h('button', { class: 'btn', type: 'button', text: 'Remove', onclick: function () {
                call('address/delete', { id: a.id }, btn, err, 'Removing\u2026').then(function (d) { if (!d) return; close(); toast('Address removed'); loadAccount(); });
            } });
            body.appendChild(h('div', {}, [h('p', { class: 'muted', text: [a.address1, a.city, a.zip].filter(Boolean).join(', ') }), err,
                h('div', { class: 'dact' }, [h('button', { class: 'btn ghost', type: 'button', text: 'Keep it', onclick: close }), btn])]));
        });
    }

    function addressCard(state, a) {
        return h('div', { class: 'addr' }, [
            h('p', { class: 'nm' }, [[a.first_name, a.last_name].filter(Boolean).join(' ') || 'Address', a.is_default ? h('span', { class: 'pill good', text: 'Default' }) : null]),
            h('p', { text: [a.address1, a.address2].filter(Boolean).join(', ') }),
            h('p', { text: [a.city, a.province, a.zip].filter(Boolean).join(', ') + (a.country ? ', ' + a.country : '') }),
            a.phone ? h('p', { class: 'muted', text: a.phone }) : null,
            // a.found: saved with this number on another customer record of the store (a guest checkout). It is
            // shown so the shopper has it; "Save" makes a copy on their own account, the other record is not touched.
            a.found ? h('div', { class: 'acts' }, h('button', { class: 'link', type: 'button', text: 'Save to my addresses', onclick: function (e) {
                call('address/save', { address: a, make_default: !state.addresses.length }, e.target, null, 'Saving\u2026').then(function (d) { if (d) { toast('Address saved'); loadAccount(); } });
            } })) : h('div', { class: 'acts' }, [
                h('button', { class: 'link', type: 'button', text: 'Edit', onclick: function () { editAddress(state, a); } }),
                a.is_default ? null : h('button', { class: 'link', type: 'button', text: 'Make default', onclick: function (e) { call('address/default', { id: a.id }, e.target).then(function (d) { if (d) { toast('Default address updated'); loadAccount(); } }); } }),
                h('button', { class: 'link danger', type: 'button', text: 'Remove', onclick: function () { removeAddress(a); } })])]);
    }

    function orderCard(o) {
        var st = orderStatus(o), first = o.items[0] || {}, more = Math.max(0, o.item_count - (first.quantity || 1));
        var again = o.items.filter(function (i) { return i.variant_id && i.available; }).map(function (i) { return i.variant_id + ':' + i.quantity; });
        var okUrl = function (u) { return u && /^https?:\/\//i.test(String(u)) ? String(u) : null; };
        var trackUrl = okUrl(o.tracking && o.tracking.url);
        var track = trackUrl || okUrl(o.status_url);
        return h('div', { class: 'order' }, [
            h('div', { class: 'oh' }, [h('div', {}, [h('div', { class: 'on', text: 'Order ' + o.name }), h('div', { class: 'od', text: day(o.at) })]), h('span', { class: 'pill ' + st[1], text: st[0] })]),
            h('div', { class: 'items' }, [
                first.image ? h('img', { class: 'thumb', src: first.image, alt: '', loading: 'lazy', width: '56', height: '56' }) : h('div', { class: 'thumb ph', text: 'Item' }),
                h('div', { class: 'ititle', text: (first.title || 'Your items') + (first.quantity > 1 ? ' \u00d7 ' + first.quantity : '') + (more > 0 ? ' and ' + more + ' more' : '') })]),
            h('div', { class: 'of' }, [h('div', { class: 'total', text: money(o.total, o.currency) }),
                h('div', { class: 'oa' }, [
                    again.length ? h('a', { class: 'btn ghost small', href: '/cart/' + again.join(',') + '?storefront=true', text: 'Buy again' }) : null,
                    track ? h('a', { class: 'btn small', href: track, target: '_blank', rel: 'noopener', text: trackUrl ? 'Track order' : 'View order' }) : null])])]);
    }

    function avatarEl(initials) {
        var avatar = h('div', { class: 'avatar', text: initials });
        if (!initials) {   // no name yet: a plain person shape
            var ns = 'http://www.w3.org/2000/svg', pic = document.createElementNS(ns, 'svg'), shape = document.createElementNS(ns, 'path');
            pic.setAttribute('viewBox', '0 0 24 24'); pic.setAttribute('width', '26'); pic.setAttribute('height', '26'); pic.setAttribute('aria-hidden', 'true');
            shape.setAttribute('d', 'M12 12a4.5 4.5 0 1 0 0-9 4.5 4.5 0 0 0 0 9zm0 2c-4.4 0-8 2.2-8 5v2h16v-2c0-2.8-3.6-5-8-5z'); shape.setAttribute('fill', 'currentColor');
            pic.appendChild(shape); avatar.appendChild(pic);
        }
        return avatar;
    }

    // Logged in with the number alone (login codes are off). The same page, filled only with what this shopper
    // typed on this device: the number was not checked, so nothing of a saved contact (orders, addresses, name) is read.
    function quickName() { var s = session(), k = known(); return String((s && s.n) || (k && k.n) || '').slice(0, 40); }
    function editQuickName() {
        dialog('Your name', function (body, close) {
            var first = field('First name', { type: 'text', autocomplete: 'given-name', maxlength: '40', value: quickName() });
            var err = h('div', { class: 'err', role: 'alert' }), btn = h('button', { class: 'btn', type: 'submit', text: 'Save' });
            body.appendChild(h('form', { novalidate: true, onsubmit: function (e) {
                e.preventDefault();
                var name = first.input.value.trim().slice(0, 40);
                if (!name) { err.textContent = 'Enter your first name.'; return; }
                var s = session(); if (s) { s.n = name; write(TOKEN_KEY, s); } rememberName(name);
                close(); toast('Name saved'); drawQuickAccount();
            } }, [first.el, err, h('div', { class: 'dact' }, btn)]));
        });
    }
    function drawQuickAccount() {
        var k = known(), name = quickName(), wrap = accountView.wrap, number = k ? masked(k) : '';
        wrap.textContent = '';
        wrap.appendChild(h('div', { class: 'top' }, [avatarEl(name.charAt(0).toUpperCase()),
            h('div', { class: 'grow' }, [h('h1', { text: name ? 'Welcome, ' + name : 'Welcome' }), number ? h('p', { text: number }) : null]),
            h('button', { class: 'btn ghost small', type: 'button', text: 'Log out', onclick: logout })]));
        var left = h('div', { class: 'col' }), right = h('div', { class: 'col' });
        left.appendChild(h('div', { class: 'card' }, [h('div', { class: 'head' }, h('h2', { text: 'Profile' })),
            h('div', { class: 'rowi' }, [h('div', {}, [h('div', { class: 'k', text: 'Name' }), h('div', { class: 'v', text: name || 'Not added yet' })]), h('button', { class: 'link', type: 'button', text: name ? 'Edit' : 'Add', onclick: editQuickName })]),
            number ? h('div', { class: 'rowi' }, [h('div', {}, [h('div', { class: 'k', text: 'Mobile' }), h('div', { class: 'v', text: number })])]) : null]));
        right.appendChild(h('div', { class: 'card' }, h('div', { class: 'empty' }, [h('p', { text: 'You are logged in. Keep shopping.' }), h('a', { class: 'btn', href: '/collections/all', text: 'Continue shopping' })])));
        wrap.appendChild(h('div', { class: 'grid' }, [left, right]));
    }

    function drawAccount(state) {
        var p = state.profile, access = state.access || {}, addresses = state.addresses || [], orders = state.orders || [];
        var wrap = accountView.wrap;
        wrap.textContent = '';
        var avatar = avatarEl(((p.first_name || '').charAt(0) + (p.last_name || '').charAt(0)).toUpperCase());
        wrap.appendChild(h('div', { class: 'top' }, [avatar,
            h('div', { class: 'grow' }, [h('h1', { text: p.first_name ? 'Welcome, ' + p.first_name : 'Welcome' }), h('p', { text: p.phone })]),
            h('button', { class: 'btn ghost small', type: 'button', text: 'Log out', onclick: logout })]));

        var todo = [];
        if (!p.first_name) todo.push(['Add your name', function () { editName(state); }]);
        // cfg.email_code === false: the Retner team has no email sender connected, so a code cannot be emailed. Nothing is offered then.
        var canEmail = !cfg || cfg.email_code !== false;
        if (!p.email_verified && canEmail) todo.push([p.email ? 'Verify your email' : 'Add your email', function () { editEmail(state); }]);
        if (access.customers && !addresses.length) todo.push(['Add a delivery address', function () { editAddress(state, null); }]);
        var steps = access.customers ? 3 : 2, done = steps - todo.length;
        var left = h('div', { class: 'col' }), right = h('div', { class: 'col' });
        if (todo.length) {
            left.appendChild(h('div', { class: 'card' }, [h('h2', { text: 'Complete your profile' }),
                h('div', { class: 'bar' }, h('i', { style: 'width:' + Math.round((done / steps) * 100) + '%' })), h('div', { class: 'muted', text: done + ' of ' + steps + ' done' })]
                .concat(todo.map(function (t) { return h('button', { class: 'todo', type: 'button', onclick: t[1] }, [h('span', { text: t[0] }), h('b', { text: '\u203a' })]); }))));
        }
        left.appendChild(h('div', { class: 'card' }, [h('div', { class: 'head' }, h('h2', { text: 'Profile' })),
            h('div', { class: 'rowi' }, [h('div', {}, [h('div', { class: 'k', text: 'Name' }), h('div', { class: 'v', text: p.name || 'Not added yet' })]), h('button', { class: 'link', type: 'button', text: p.name ? 'Edit' : 'Add', onclick: function () { editName(state); } })]),
            h('div', { class: 'rowi' }, [h('div', {}, [h('div', { class: 'k', text: 'Mobile' }), h('div', { class: 'v', text: p.phone })]), h('span', { class: 'pill good', text: '\u2713 Verified' })]),
            h('div', { class: 'rowi' }, [h('div', {}, [h('div', { class: 'k', text: 'Email' }), h('div', { class: 'v', text: p.email || 'Not added yet' })]),
                p.email_verified ? h('span', { class: 'pill good', text: '\u2713 Verified' }) : canEmail ? h('button', { class: 'link', type: 'button', text: p.email ? 'Verify' : 'Add', onclick: function () { editEmail(state); } }) : null])]));

        if (access.customers) {
            var every = addresses.concat(state.found_addresses || []);
            var shown = every.slice(0, 1), rest = every.slice(1);
            var list = h('div', {}, shown.map(function (a) { return addressCard(state, a); }));
            var more = rest.length ? h('button', { class: 'link', type: 'button', text: 'View all (' + every.length + ')', onclick: function () { rest.forEach(function (a) { list.appendChild(addressCard(state, a)); }); more.parentNode.removeChild(more); } }) : null;
            right.appendChild(h('div', { class: 'card' }, [h('div', { class: 'head' }, [h('h2', { text: 'Addresses' }), h('button', { class: 'btn ghost small', type: 'button', text: '+ Add address', onclick: function () { editAddress(state, null); } })]),
                every.length ? list : h('div', { class: 'empty' }, h('p', { text: 'No saved address yet. Add one to check out faster next time.' })), more]));
        }
        if (access.orders) {
            // The server lists every order of this shopper (newest first): ten in full, the rest as ids read ten at a time.
            // access.all_orders === false: Shopify gives this store's app only the last 60 days, so the page says so.
            var recentOnly = access.all_orders === false;
            var olist = h('div', {}, orders.map(orderCard));
            var rest = (state.more_order_ids || []).slice();
            var moreBtn = h('button', { class: 'btn ghost wide', type: 'button', text: 'Show more orders' });
            var moreRow = rest.length ? h('div', { class: 'omore' }, moreBtn) : null;
            moreBtn.onclick = function () {
                var ids = rest.slice(0, 10);
                call('orders', { ids: ids }, moreBtn, null, 'Loading\u2026').then(function (d) {
                    if (!d) return;
                    rest = rest.slice(ids.length);
                    state.more_order_ids = rest;
                    (d.orders || []).forEach(function (o) { orders.push(o); olist.appendChild(orderCard(o)); });
                    if (!rest.length && moreRow.parentNode) moreRow.parentNode.removeChild(moreRow);
                });
            };
            right.appendChild(h('div', { class: 'card' }, [h('div', { class: 'head' }, h('h2', { text: recentOnly ? 'Recent orders' : 'Your orders' })),
                orders.length ? olist : h('div', { class: 'empty' }, [h('p', { text: recentOnly ? 'No orders in the last 60 days.' : 'You have not placed an order yet.' }), h('a', { class: 'btn', href: '/collections/all', text: 'Start shopping' })]),
                orders.length ? moreRow : null,
                orders.length && recentOnly ? h('p', { class: 'muted onote', text: 'Orders from the last 60 days are shown here.' }) : null]));
        }
        if (!access.customers && !access.orders) {
            right.appendChild(h('div', { class: 'card' }, h('div', { class: 'empty' }, [h('p', { text: 'You are logged in. Keep shopping and check out faster with your saved details.' }), h('a', { class: 'btn', href: '/collections/all', text: 'Continue shopping' })])));
        }
        wrap.appendChild(h('div', { class: 'grid' }, [left, right]));
    }

    function logout() {
        var s = session();
        clearSession();
        var leave = function () { location.href = '/'; };
        // With "Welcome back" on, the login stays on this device for a one-tap return (see keep). Otherwise it ends here.
        if (s && s.t && cfg && cfg.welcome && keep(s)) { leave(); return; }
        if (s && s.t) api('logout', { token: s.t }).then(leave); else leave();
    }

    function loadAccount() {
        var s = session();
        if (!s || !s.t || !accountView) { renderAccount(); return; }
        if (!accountView.state) { accountView.wrap.textContent = ''; accountView.wrap.appendChild(h('div', { class: 'col' }, [h('div', { class: 'skel' }), h('div', { class: 'skel' })])); }
        api('me', { token: s.t }).then(function (r) {
            if (!accountView) return;
            if (r.status === 401 || r.data.code === 'session') { clearSession(); accountView.state = null; renderAccount(); return; }
            if (!r.data.success) {
                if (accountView.state) { toast(r.data.error || 'Could not refresh your account.'); return; }
                accountView.wrap.textContent = '';
                accountView.wrap.appendChild(h('div', { class: 'card' }, h('div', { class: 'empty' }, [h('p', { text: r.data.error || 'We could not load your account.' }), h('button', { class: 'btn', type: 'button', text: 'Try again', onclick: loadAccount })])));
                return;
            }
            accountView.state = r.data;
            drawAccount(r.data);
        });
    }

    function renderAccount() {
        var mount = accountEl();
        if (!mount) return;
        if (!accountView) {
            mount.textContent = '';
            var host = document.createElement('div');
            keepShown(host);
            var root = host.attachShadow ? host.attachShadow({ mode: 'open' }) : host;
            root.appendChild(h('style', { text: ACCOUNT_CSS }));
            var wrap = h('div', { class: 'wrap' });
            root.appendChild(wrap);
            mount.appendChild(host);
            accountView = { host: host, root: root, wrap: wrap, state: null };
            try { document.title = 'My account'; } catch (e) {}
        }
        accountView.host.style.setProperty('--a', accent());
        accountView.host.style.setProperty('--on', onAccent(accent()));
        accountView.host.style.setProperty('--bf', cfg && (cfg.backdrop === 'dim' || cfg.backdrop === 'clear') ? 'none' : 'blur(10px)');
        var wrapEl = accountView.wrap;
        if (!cfg || !cfg.enabled) {
            wrapEl.textContent = '';
            wrapEl.appendChild(h('div', { class: 'card' }, h('div', { class: 'empty' }, [h('p', { text: 'Login is not available on this store right now.' }), h('a', { class: 'btn', href: '/', text: 'Back to the store' })])));
            return;
        }
        if (!session()) {
            accountView.state = null;
            wrapEl.textContent = '';
            wrapEl.appendChild(h('div', { class: 'card' }, h('div', { class: 'empty' }, [h('p', { text: 'Log in with your mobile number to see your orders and addresses.' }), h('button', { class: 'btn', type: 'button', text: 'Log in', onclick: openLogin })])));
            openLogin();
            return;
        }
        if (!session().t) {
            // Logged in with the number alone: the account page with what this device knows, nothing of a saved contact.
            accountView.state = null;
            drawQuickAccount();
            return;
        }
        loadAccount();
    }

    // ------------------------------------------------------------ opening by itself
    // Other Retner popups (push permission, lead popup) come first: the login waits for them to go.
    function otherPopupOpen() {
        var list = document.querySelectorAll('#retnerPushPopup, #retnerLeadPopup'), i;
        for (i = 0; i < list.length; i++) if (shown(list[i])) return true;
        return false;
    }
    var autoTimer = null, autoDone = false;
    // A visit ends after 30 minutes without a page; its start time names it.
    function visit() {
        var v = seen(), now = Date.now(), start = v.vs && now - (v.vp || 0) < 1800000 ? v.vs : now;
        v.vs = start; v.vp = now; write(SEEN_KEY, v);
        return start;
    }
    function autoOpen() {
        if (autoDone || autoTimer || !cfg || !cfg.enabled || modal || accountEl()) return;
        var k = cfg.welcome ? known() : null, s = session(), now = visit(), v = seen(), wait, key, tries = 0;
        // "Welcome back": on every visit while the login has ended, once a day as a greeting while it is still on.
        if (k) { if (s ? v.greet === today() : v.gv === now) return; wait = 1500; key = 'greet'; }
        else if (cfg.auto && !s) { if (v.auto && Date.now() - v.auto < (cfg.auto.days || 1) * 86400000) return; wait = (cfg.auto.delay || 0) * 1000; key = 'auto'; }
        else return;
        var attempt = function () {
            autoTimer = null;
            if (autoDone || !cfg || !cfg.enabled || modal || accountEl()) return;
            if (key === 'auto' && session()) return;
            if (otherPopupOpen() || document.hidden) { if (++tries < 20) autoTimer = setTimeout(attempt, 3000); return; }
            autoDone = true;
            if (key === 'greet') { mark('greet', today()); mark('gv', now); } else mark('auto', Date.now());
            openLogin('auto');
        };
        autoTimer = setTimeout(attempt, Math.max(600, wait));
    }
    // A shopper who logged in here before opened the store again on a later day.
    function cameBack() { if (cfg && cfg.enabled && (session() || known())) count('return'); }

    // ------------------------------------------------------------ start
    // The store's own name and logo, for a popup whose merchant typed none. In order: what Shopify gives the
    // theme (Settings > Brand), what the app saved from Shopify, then the logo picture in the theme's header.
    function httpsUrl(u) { u = String(u || ''); if (u.indexOf('//') === 0) u = 'https:' + u; return /^https:\/\/[^\s"'<>]+$/i.test(u) && u.length < 600 ? u : ''; }
    function headerLogo() {
        var list = document.querySelectorAll('header img, [class*="header"] img, [id*="header"] img, [class*="Header"] img'), i, img, near, src;
        for (i = 0; i < list.length && i < 40; i++) {
            img = list[i];
            near = img.closest('[class*="logo"], [class*="Logo"], [id*="logo"], [id*="Logo"]');
            if (!near && !/logo/i.test(img.getAttribute('class') || '')) continue;
            if (img.closest('footer, [class*="footer"], [class*="Footer"], [data-retner-pass-modal]') || !shown(img)) continue;
            src = httpsUrl(img.currentSrc || img.src);
            if (src) return src;
        }
        return '';
    }
    function withShop(c) {
        if (!c) return c;
        var shop = window.__retnerShop || {}, conf = window.__retnerConfig || {};
        if (!c.brand_name) c.brand_name = String(shop.name || conf.store_name || '').slice(0, 40);
        if (!c.logo && c.shop_logo !== false) firstThatLoads(c, [httpsUrl(shop.logo), httpsUrl(conf.store_logo), headerLogo()].filter(Boolean));
        return c;
    }
    // A logo found by itself is used only once the picture has really loaded, so a dead link never shows as a broken image.
    var logoOk = {};
    function firstThatLoads(c, urls) {
        if (!urls.length) return;
        var u = urls[0];
        if (logoOk[u]) { c.logo = u; return; }
        try {
            var im = new Image();
            im.onload = function () { if (im.naturalWidth > 8) { logoOk[u] = true; if (!c.logo) c.logo = u; } else firstThatLoads(c, urls.slice(1)); };
            im.onerror = function () { firstThatLoads(c, urls.slice(1)); };
            im.src = u;
        } catch (e) {}
    }

    function configure(pass) {
        var next = pass && pass.enabled ? pass : null;
        write(CFG_KEY, next || { enabled: false });
        var drawn = cfg ? cfg.icon : null;
        cfg = withShop(next);
        if (drawn !== (cfg ? cfg.icon : null)) restoreIcons();   // another icon was picked: the ones already in the header are drawn again
        var kept = read(TOKEN_KEY);
        if (cfg && !cfg.no_code && kept && kept.q) clearSession();   // codes are on now: the number has to be proven
        if (cfg && cfg.replace_icon) { swapIcons(); watch(); } else { unwatch(); restoreIcons(); }
        if (!cfg && modal) closeLogin('done');
        if (accountEl()) renderAccount();
        if (cfg) { cameBack(); autoOpen(); }
    }

    window.RetnerPass = {
        open: function () { try { return cfg && cfg.enabled ? go('') : false; } catch (e) { dropLogin(); return false; } },
        logout: logout,
        isLoggedIn: function () { return !!session(); },
        configure: configure,
        accountUrl: ACCOUNT_URL
    };

    function start() {
        var fresh = window.__retnerConfig, cached = read(CFG_KEY), settled = !!fresh;
        if (fresh) configure(fresh.pass);
        else if (cached && cached.enabled) { cfg = withShop(cached); if (cfg.replace_icon) { swapIcons(); watch(); } if (accountEl()) renderAccount(); }   // nothing opens by itself from a remembered setting
        window.addEventListener('retner:config', function (e) { settled = true; configure(e.detail && e.detail.pass); });
        // The account page must not wait for the popup script: ask for the settings ourselves if nothing arrives.
        setTimeout(function () {
            if (settled) return;
            fetch('/apps/push/config').then(function (r) { return r.json(); }).then(function (c) { if (!settled) { if (c && !window.__retnerConfig) window.__retnerConfig = c; configure(c && c.pass); } }).catch(function () { if (!cfg && accountEl()) renderAccount(); });
        }, accountEl() && !cfg ? 0 : 4000);
    }
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start); else start();
})();
