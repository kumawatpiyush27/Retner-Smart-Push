// Retner — storefront visitor events (theme app extension asset).
// Gives each browser a visitor id (_rtnr_vid) and sends what the shopper does:
// page, product, collection, search, cart and checkout events, plus how they
// read the page (time, scroll, reviews, size chart, …), to /apps/push/e
// (the Shopify app proxy, which Shopify signs). Works for every visitor, not only
// push subscribers. Runs only while the shopper allows analytics (Shopify's
// customer privacy API); without consent nothing is stored or sent.
// The visitor id is also written on the cart as `_rtnr_vid`, so Shopify's
// checkout and order webhooks tell the backend who the visitor was.
(function () {
    'use strict';
    if (window.RetnerEvents) return;

    var ENDPOINT = '/apps/push/e';
    var VID_KEY = '_rtnr_vid', SID_KEY = '_rtnr_sid', CART_KEY = '_rtnr_cart', CID_KEY = '_rtnr_cid';
    var IDLE_MS = 30 * 60 * 1000, FLUSH_MS = 4000, MAX_BATCH = 20;
    var RE_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
    var nativeFetch = window.fetch ? window.fetch.bind(window) : null;

    var queue = [];          // events waiting to be sent (kept in memory until consent is known)
    var consent = null;      // null = not known yet, true = allowed, false = denied
    var timer = null, dropped = false;

    // ------------------------------------------------------------ helpers
    // Nothing is written to the browser until the shopper has allowed analytics.
    function ls(key, value) {
        try {
            if (value === undefined) return window.localStorage.getItem(key);
            if (value === null) window.localStorage.removeItem(key);
            else if (consent === true) window.localStorage.setItem(key, value);
        } catch (e) { /* storage blocked */ }
        return null;
    }
    function cookie(name) {
        try { var m = document.cookie.match(new RegExp('(?:^|;\\s*)' + name + '=([^;]+)')); return m ? decodeURIComponent(m[1]) : null; } catch (e) { return null; }
    }
    function setCookie(name, value, days) {
        if (consent !== true && days > 0) return;
        try { document.cookie = name + '=' + encodeURIComponent(value) + '; path=/; max-age=' + (days * 86400) + '; SameSite=Lax' + (location.protocol === 'https:' ? '; Secure' : ''); } catch (e) {}
    }
    function uuid() {
        if (window.crypto && typeof window.crypto.randomUUID === 'function') return window.crypto.randomUUID();
        var b = new Uint8Array(16);
        if (window.crypto && window.crypto.getRandomValues) window.crypto.getRandomValues(b); else for (var i = 0; i < 16; i++) b[i] = Math.floor(Math.random() * 256);
        b[6] = (b[6] & 15) | 64; b[8] = (b[8] & 63) | 128;
        var h = Array.prototype.map.call(b, function (x) { return (x + 256).toString(16).slice(1); }).join('');
        return h.slice(0, 8) + '-' + h.slice(8, 12) + '-' + h.slice(12, 16) + '-' + h.slice(16, 20) + '-' + h.slice(20);
    }
    function root() {
        try { return (window.Shopify && window.Shopify.routes && window.Shopify.routes.root) || '/'; } catch (e) { return '/'; }
    }
    function currency() {
        try { return (window.Shopify && window.Shopify.currency && window.Shopify.currency.active) || null; } catch (e) { return null; }
    }
    function str(v, max) { return v === undefined || v === null ? null : String(v).slice(0, max || 150); }
    // Cart tokens sometimes come as "<token>?key=<key>"; only the token identifies the cart.
    function cartToken(t) { return t === undefined || t === null || t === '' ? null : str(String(t).split('?')[0], 100); }

    // ------------------------------------------------------------ identity
    // localStorage and a first-party cookie hold the same id; either one restores the other.
    function vid(create) {
        var v = ls(VID_KEY);
        if (!v || !RE_UUID.test(v)) v = cookie(VID_KEY);
        if (!v || !RE_UUID.test(v)) {
            if (!create) return null;
            v = uuid();
        }
        ls(VID_KEY, v);
        setCookie(VID_KEY, v, 365);
        return v;
    }
    // A session ends after 30 minutes without events.
    function session() {
        var now = Date.now(), s = null;
        try { s = JSON.parse(ls(SID_KEY) || 'null'); } catch (e) { s = null; }
        if (!s || !s.id || now - (s.t || 0) > IDLE_MS) s = { id: uuid(), t: now };
        s.t = now;
        ls(SID_KEY, JSON.stringify(s));
        return s.id;
    }
    function context() {
        var q = {};
        try { new URLSearchParams(location.search).forEach(function (v, k) { q[k] = v; }); } catch (e) {}
        return {
            landing: (location.pathname + location.search).slice(0, 300), referrer: str(document.referrer, 300),
            utm_source: str(q.utm_source, 100), utm_medium: str(q.utm_medium, 100), utm_campaign: str(q.utm_campaign, 100),
            utm_content: str(q.utm_content, 100), utm_term: str(q.utm_term, 100)
        };
    }

    // Shopify's browser id. The _shopify_y cookie is gone since 2026; the Retner
    // pixel copies its event.clientId into localStorage (_rtnr_cid) instead.
    function clientId() { return str(ls(CID_KEY), 100) || cookie('_shopify_y'); }

    var STANDARD = ['page_viewed', 'product_viewed', 'collection_viewed', 'searched', 'added_to_cart', 'removed_from_cart', 'cart_viewed',
        'checkout_started', 'contact_entered', 'address_entered', 'payment_selected', 'order_placed', 'checkout_closed',
        'popup_shown', 'popup_closed', 'popup_submitted', 'push_prompted', 'push_subscribed', 'push_clicked', 'customer_logged_in', 'page_engaged', 'signal'];
    function eventName(type) {
        var t = String(type || '').toLowerCase().replace(/[^a-z0-9_]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 40);
        if (!t) return 'custom_event';
        return STANDARD.indexOf(t) !== -1 || t.indexOf('custom_') === 0 ? t : 'custom_' + t;
    }

    // ------------------------------------------------------------ sending
    var recent = [];                      // this page's events, for a script that loads later
    function track(type, props) {
        if (consent === false || dropped) return;
        queue.push({ id: uuid(), type: type, ts: Date.now(), url: location.href.slice(0, 500), props: props || {} });
        if (queue.length > 100) queue.shift();
        // The same event for scripts on this page (retner-smart.js picks its popup from it). Nothing leaves the browser here.
        recent.push({ type: type, props: props || {} });
        if (recent.length > 40) recent.shift();
        try { document.dispatchEvent(new CustomEvent('retner:event', { detail: { type: type, props: props || {} } })); } catch (e) {}
        if (consent) schedule();
    }
    function schedule() {
        if (queue.length >= MAX_BATCH) return flush(false);
        if (!timer) timer = setTimeout(function () { timer = null; flush(false); }, FLUSH_MS);
    }
    function flush(leaving) {
        if (timer) { clearTimeout(timer); timer = null; }
        if (!consent || !queue.length || dropped) return;
        var v = vid(true);
        while (queue.length) {
            var batch = queue.splice(0, MAX_BATCH);
            var body = JSON.stringify({ vid: v, sid: session(), cid: clientId(), ua: navigator.userAgent, context: context(), events: batch });
            if (leaving && navigator.sendBeacon) {
                try { if (navigator.sendBeacon(ENDPOINT, new Blob([body], { type: 'text/plain' }))) continue; } catch (e) {}
            }
            if (!nativeFetch) return;
            nativeFetch(ENDPOINT, { method: 'POST', headers: { 'Content-Type': 'text/plain' }, body: body, keepalive: true, credentials: 'same-origin' })
                .then(function (r) { if (r.status === 401 || r.status === 404) dropped = true; })   // app proxy not set up: stop trying on this page
                .catch(function () {});
            // 429 (too many events) drops that batch; nothing is retried.
        }
    }

    // ------------------------------------------------------------ consent
    function allowedNow() {
        try {
            var cp = window.Shopify && window.Shopify.customerPrivacy;
            if (cp && typeof cp.analyticsProcessingAllowed === 'function') return !!cp.analyticsProcessingAllowed();
        } catch (e) {}
        return null;
    }
    // The consent API gave no answer: allow only when Shopify says this visitor
    // needs no banner (the region or the store asks for none).
    function noAnswer() {
        try {
            var cp = window.Shopify && window.Shopify.customerPrivacy;
            if (cp && typeof cp.shouldShowBanner === 'function' && cp.shouldShowBanner()) return false;
        } catch (e) {}
        return true;
    }
    function setConsent(ok) {
        var was = consent;
        consent = !!ok;
        if (consent) { vid(true); tagCart(); flush(false); return; }
        queue = [];
        if (timer) { clearTimeout(timer); timer = null; }
        forget(was === true);
    }
    // Denied or withdrawn: remove every id this script stored and take the
    // visitor id off the cart.
    function forget(hadConsent) {
        var had = hadConsent || !!ls(VID_KEY) || !!cookie(VID_KEY) || !!(lastCart && lastCart.attr);
        [VID_KEY, SID_KEY, CART_KEY, CID_KEY].forEach(function (k) { ls(k, null); });
        try { document.cookie = VID_KEY + '=; path=/; max-age=0; SameSite=Lax' + (location.protocol === 'https:' ? '; Secure' : ''); } catch (e) {}
        if (lastCart) lastCart.attr = null;
        if (had && nativeFetch) {
            var attrs = {}; attrs[VID_KEY] = '';
            nativeFetch(root() + 'cart/update.js', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ attributes: attrs }), credentials: 'same-origin' }).catch(function () {});
        }
    }
    function waitForConsent() {
        var now = allowedNow();
        if (now !== null) return setConsent(now);
        if (window.Shopify && typeof window.Shopify.loadFeatures === 'function') {
            window.Shopify.loadFeatures([{ name: 'consent-tracking-api', version: '0.1' }], function (err) {
                var r = err ? null : allowedNow();
                setConsent(r === null ? noAnswer() : r);
            });
        } else setConsent(noAnswer());
    }
    document.addEventListener('visitorConsentCollected', function (e) {
        var d = (e && e.detail) || {};
        if (d.analyticsAllowed !== undefined) setConsent(d.analyticsAllowed);
    });

    // ------------------------------------------------------------ page events
    function pageType(path) {
        var t = '';
        try { t = String((window.ShopifyAnalytics.meta.page || {}).pageType || '').toLowerCase(); } catch (e) {}
        if (t) return t;
        if (path === '/' || path === '') return 'home';
        if (/^\/products\//.test(path)) return 'product';
        if (/^\/collections\/[^/]+\/?$/.test(path)) return 'collection';
        if (/^\/search/.test(path)) return 'searchresults';
        if (/^\/cart\/?$/.test(path)) return 'cart';
        return 'other';
    }
    function pageEvents() {
        var path = location.pathname.replace(/^\/[a-z]{2}(-[a-z]{2})?(?=\/|$)/i, '') || '/';   // drop a locale prefix like /en-in
        var type = pageType(path);
        var meta = (window.ShopifyAnalytics && window.ShopifyAnalytics.meta) || {};
        track('page_viewed', { page_type: type, path: path.slice(0, 200), title: str(document.title) });
        if (type === 'product' && meta.product) {
            var p = meta.product, v = (p.variants || [])[0] || {};
            var og = document.querySelector('meta[property="og:image"]');
            var ot = document.querySelector('meta[property="og:title"]');
            track('product_viewed', {
                product_id: str(p.id, 40), variant_id: str(v.id, 40), title: str((ot && ot.content) || v.name || document.title),
                vendor: str(p.vendor, 100), product_type: str(p.type, 100),
                price: typeof v.price === 'number' ? v.price / 100 : null, currency: currency(), image: og ? str(og.content, 500) : null
            });
        } else if (type === 'collection') {
            var h = path.match(/^\/collections\/([^/?#]+)/);
            var pg = meta.page || {};
            track('collection_viewed', { handle: h ? str(decodeURIComponent(h[1]), 100) : null, collection_id: pg.resourceId ? String(pg.resourceId) : null, title: str(document.title) });
        } else if (type === 'searchresults') {
            var q = null;
            try { q = new URLSearchParams(location.search).get('q'); } catch (e) {}
            if (q) track('searched', { query: str(q, 100) });
        } else if (type === 'cart') {
            track('cart_viewed', {});
        }
    }

    // ------------------------------------------------------------ cart
    // Compares the cart with the last copy seen: increases are added_to_cart,
    // decreases removed_from_cart. This catches AJAX carts and plain form posts alike.
    var lastCart = null, cartBusy = false, cartAgain = false;
    function lines(cart) {
        var m = {};
        (cart.items || []).forEach(function (i) { m[i.variant_id] = { q: i.quantity, product_id: i.product_id, title: i.product_title || i.title, price: i.final_price }; });
        return m;
    }
    function cartProps(cart) {
        return { cart_token: cartToken(cart.token), cart_value: (cart.total_price || 0) / 100, currency: cart.currency || currency(), item_count: cart.item_count || 0 };
    }
    function readCart() {
        if (!nativeFetch) return Promise.resolve(null);
        return nativeFetch(root() + 'cart.js', { credentials: 'same-origin' }).then(function (r) { return r.ok ? r.json() : null; }).catch(function () { return null; });
    }
    function checkCart() {
        if (consent === false) return;
        if (cartBusy) { cartAgain = true; return; }
        cartBusy = true;
        readCart().then(function (cart) {
            if (!cart) return;
            var prev = null;
            try { prev = lastCart || JSON.parse(ls(CART_KEY) || 'null'); } catch (e) { prev = null; }
            var now = lines(cart);
            if (prev && cartToken(prev.token) === cartToken(cart.token)) {
                Object.keys(now).forEach(function (k) {
                    var before = prev.lines[k] ? prev.lines[k].q : 0, l = now[k];
                    if (l.q > before) track('added_to_cart', Object.assign({ product_id: str(l.product_id, 40), variant_id: str(k, 40), title: str(l.title), price: (l.price || 0) / 100, quantity: l.q - before }, cartProps(cart)));
                });
                Object.keys(prev.lines).forEach(function (k) {
                    var after = now[k] ? now[k].q : 0, l = prev.lines[k];
                    if (after < l.q) track('removed_from_cart', Object.assign({ product_id: str(l.product_id, 40), variant_id: str(k, 40), title: str(l.title), quantity: l.q - after }, cartProps(cart)));
                });
                if (Object.keys(prev.lines).length && !cart.item_count) { try { signal('cart_emptied'); } catch (e) {} }
            } else if (prev && cart.item_count > 0) {
                // New cart (the old one was checked out or expired): everything in it was just added.
                Object.keys(now).forEach(function (k) {
                    var l = now[k];
                    track('added_to_cart', Object.assign({ product_id: str(l.product_id, 40), variant_id: str(k, 40), title: str(l.title), price: (l.price || 0) / 100, quantity: l.q }, cartProps(cart)));
                });
            }
            lastCart = { token: cartToken(cart.token), lines: now, props: cartProps(cart), attr: (cart.attributes || {})[VID_KEY] || null };
            ls(CART_KEY, JSON.stringify({ token: lastCart.token, lines: now }));
            tagCart();
        }).then(function () {
            cartBusy = false;
            if (cartAgain) { cartAgain = false; checkCart(); }
        });
    }
    // Puts the visitor id on a cart that has items, once per cart.
    function tagCart() {
        if (!consent || !lastCart || !lastCart.props.item_count || !nativeFetch) return;
        var v = vid(true);
        if (lastCart.attr === v) return;
        lastCart.attr = v;
        var attrs = {}; attrs[VID_KEY] = v;
        nativeFetch(root() + 'cart/update.js', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ attributes: attrs }), credentials: 'same-origin' }).catch(function () {});
    }

    var CART_WRITE = /\/cart\/(add|change|update|clear)(\.js)?(\?|$)/i, cartTimer = null;
    function cartChanged() {
        if (cartTimer) clearTimeout(cartTimer);
        cartTimer = setTimeout(checkCart, 600);
    }
    function isOwnTag(init) {
        try { return typeof init.body === 'string' && init.body.indexOf(VID_KEY) !== -1 && init.body.indexOf('"items"') === -1; } catch (e) { return false; }
    }
    function watchCart() {
        ['cart:update', 'cart:refresh', 'cart:change', 'cart:added', 'cart:updated'].forEach(function (ev) { document.addEventListener(ev, cartChanged); });
        if (window.fetch) {
            var orig = window.fetch;
            window.fetch = function (input, init) {
                var p = orig.apply(this, arguments);
                try {
                    var url = typeof input === 'string' ? input : (input && input.url) || '';
                    if (CART_WRITE.test(url) && !(init && isOwnTag(init))) p.then(cartChanged, function () {});
                } catch (e) {}
                return p;
            };
        }
        if (window.XMLHttpRequest) {
            var open = window.XMLHttpRequest.prototype.open;
            window.XMLHttpRequest.prototype.open = function (method, url) {
                try { if (CART_WRITE.test(String(url || ''))) this.addEventListener('loadend', cartChanged); } catch (e) {}
                return open.apply(this, arguments);
            };
        }
    }

    // ------------------------------------------------------------ checkout
    // Checkout buttons of Shopify themes and of third-party checkouts (GoKwik,
    // Shopflo, FlexyPe, Shiprocket, Breeze) all live on the store's pages.
    // Matched against the clicked button or link itself, not its containers.
    var CHECKOUT_SEL = '[name="checkout"], a[href*="/checkout"], form[action*="/checkout"] [type="submit"], ' +
        '[id*="checkout" i], [class*="checkout" i], [class*="gokwik" i], [class*="shopflo" i], [class*="flexype" i], [class*="fastrr" i], [class*="breeze" i]';
    var lastCheckout = 0;
    function isCheckoutButton(target) {
        try {
            var b = target && target.closest ? target.closest('button, a, input[type="submit"], [role="button"]') : null;
            return !!(b && b.matches(CHECKOUT_SEL));
        } catch (e) { return false; }   // very old browsers without the `i` selector flag
    }
    function watchCheckout() {
        document.addEventListener('click', function (e) {
            if (!isCheckoutButton(e.target)) return;
            var now = Date.now();
            if (now - lastCheckout < 10000) return;
            lastCheckout = now;
            track('checkout_started', Object.assign({ via: 'storefront' }, lastCart ? lastCart.props : {}));
            try { sessionStorage.setItem(CO_KEY, String(Date.now())); } catch (e) {}
            flush(true);
        }, true);
    }

    // ------------------------------------------------------------ third-party checkouts (data layer)
    // GoKwik, Shopflo, FlexyPe, Shiprocket and Breeze open their checkout over the
    // store's page and announce each step there (window.postMessage or
    // Shopify.analytics.publish). We listen and send the steps with `provider`,
    // so a drop-off is known in minutes even when the provider sends no webhook.
    // A phone seen here is only a hint: the backend never identifies a visitor
    // from it (browser data can be faked); it keeps a hash to match a trusted
    // webhook later. Formats checked against the providers' live scripts (Dec 2026).
    var STEP_EVENT = { started: 'checkout_started', contact: 'contact_entered', address: 'address_entered', payment: 'payment_selected', order: 'order_placed', closed: 'checkout_closed' };
    var dl = {};   // provider -> { step, last, at }
    function phoneOf(v) {
        if (v === undefined || v === null) return null;
        var p = String(v).replace(/[^\d+]/g, '');
        return p.replace(/\D/g, '').length >= 10 ? p.slice(0, 16) : null;
    }
    function num(v) { var n = Number(v); return v !== null && v !== undefined && v !== '' && isFinite(n) ? n : null; }
    // Step names differ per provider; most read like "Mobile_Added_GK" or "PaymentCompleted".
    function stepOf(name) {
        var n = String(name || '').toLowerCase().replace(/[^a-z]/g, '');
        if (!n || /(coupon|discount|newsletter)/.test(n)) return null;
        if (/(orderplaced|ordersuccess|paymentcomplete|purchase|checkoutcomplete|charged|success)/.test(n)) return 'order';
        if (/(close|exit|abort|dismiss)/.test(n)) return 'closed';
        if (/(payment|paymethod)/.test(n)) return 'payment';
        if (/(address|pincode|shipping)/.test(n)) return 'address';
        if (/(mobile|phone|otp|login|contact|email)/.test(n)) return 'contact';
        if (/(started|initiate|begin|checkoutopen|opened)/.test(n)) return 'started';
        return null;
    }
    function checkoutStep(provider, step, info) {
        if (!step || !STEP_EVENT[step]) return;
        info = info || {};
        var s = dl[provider] || (dl[provider] = {});
        if (step === 'closed' && (!s.step || s.step === 'order')) return;   // nothing open
        var phone = phoneOf(info.phone);
        var key = step + (phone ? ':p' : '');
        var now = Date.now();
        if (s.last === key && now - s.at < 3000) return;   // providers repeat events
        s.last = key; s.at = now;
        var props = Object.assign({ provider: provider }, lastCart ? lastCart.props : {});
        if (cartToken(info.cart_token)) props.cart_token = cartToken(info.cart_token);
        if (num(info.total) !== null) props.cart_value = num(info.total);
        if (phone && step !== 'closed') props.phone = phone;
        if (step === 'closed') props.step = s.step;
        if (step === 'order' && info.order_id) props.order_id = str(info.order_id, 60);
        if (step !== 'closed') s.step = step;
        track(STEP_EVENT[step], props);
        if (step === 'closed' || step === 'order') flush(false);
    }
    function parse(v) { if (typeof v !== 'string') return v; try { return JSON.parse(v); } catch (e) { return null; } }
    // A frame's origin must be https on the provider's own domain (or a subdomain of it).
    function from(origin, domains) {
        var host = '';
        try { var u = new URL(String(origin || '')); if (u.protocol !== 'https:') return false; host = u.hostname.toLowerCase(); } catch (e) { return false; }
        return domains.some(function (d) { return host === d || host.slice(-(d.length + 1)) === '.' + d; });
    }
    var FLEXYPE = ['flexype.in', 'flexype.io', 'snapmint.in'], SHOPFLO = ['shopflo.co'], FASTRR = ['pickrr.com', 'fastrr.com', 'shiprocket.in'], BREEZE = ['breeze.in'];
    function onCheckoutMessage(e) {
        var d = e && e.data;
        if (!d) return;
        try {
            // FlexyPe: "flexy-checkout-<event>|-|-|<arg>|-|-|<arg>".
            if (typeof d === 'string' && d.indexOf('flexy-checkout-') === 0) {
                if (!from(e.origin, FLEXYPE)) return;
                var parts = d.split('|-|-|'), kind = parts[0].slice(15);
                if (kind === 'close') return checkoutStep('flexype', 'closed');
                if (kind === 'success') return checkoutStep('flexype', 'order');
                if (kind === 'custom-event') {
                    var o = parse(parts[2]) || {}, u = o.userData || {}, pr = o.pricing || {};
                    return checkoutStep('flexype', stepOf(parts[1]) || (u.phone || u.mobile ? 'contact' : null), { phone: u.phone || u.mobile, total: pr.total_payable });
                }
                return;
            }
            d = parse(d);
            if (!d || typeof d !== 'object') return;
            // GoKwik posts its analytics to the page itself: {type: 'gokwik_events', data: {eventname, ...}}.
            // Only the page itself may send these (GoKwik's script runs on the page).
            if (d.type === 'gokwik_events' && d.data) {
                if (e.origin !== location.origin) return;
                var g = d.data;
                return checkoutStep('gokwik', stepOf(g.eventname), { phone: g['Mobile Number'] || g.Phone, cart_token: g.cart_token, total: g.total_price !== undefined ? g.total_price : g['Cart Total Price'] });
            }
            // Shopflo's checkout frame.
            if (from(e.origin, SHOPFLO)) {
                if (d.type === 'CLOSE_IFRAME') return checkoutStep('shopflo', 'closed');
                var p = d.payload || {};
                if (/analytics/i.test(String(d.type || ''))) return checkoutStep('shopflo', stepOf(p.name || p.event), { phone: p.phone || (p.customer || {}).phone, total: p.orderTotal });
                return;
            }
            // Shiprocket checkout (Fastrr, frame on fastrr-boost-ui.pickrr.com): {actions: [{action, data}]}.
            // Provider id `fastrr` is the one the backend's Shiprocket integration uses.
            if (Array.isArray(d.actions) && from(e.origin, FASTRR)) {
                d.actions.forEach(function (a) {
                    var x = (a && a.data) || {};
                    if (a.action === 'ucNotifyHandler') checkoutStep('fastrr', 'contact', { phone: x.phone });
                    else if (a.action === 'ucEventHandler') checkoutStep('fastrr', stepOf(x.eventName), { total: (x.payload || {}).value });
                    else if (a.action === 'notifyParentAboutExit') checkoutStep('fastrr', 'closed');
                });
                return;
            }
            // Breeze frame: JSON string {source: 'breeze', message: '<kind>', payload: '<json>'}.
            if (d.source === 'breeze' && typeof d.message === 'string' && from(e.origin, BREEZE)) {
                if (d.message === 'checkout-complete') return checkoutStep('breeze', 'order');
                if (d.message === 'close-app') return checkoutStep('breeze', 'closed');
                if (d.message === 'breeze-event-stream') {
                    var b = parse(d.payload) || {}, ud = b.userDetails || {};
                    return checkoutStep('breeze', stepOf(b.event) || (ud.phone ? 'contact' : null), { phone: ud.phone, total: b.totalPrice !== undefined ? b.totalPrice : b.value });
                }
            }
        } catch (err) { /* never break the checkout */ }
    }
    // Shopflo (BeginCheckoutSF, PurchaseSF) and GoKwik (gokwik_purchase_event)
    // also publish custom events through Shopify.analytics on this page.
    function onPublish(name, data) {
        var x = data || {};
        if (name === 'BeginCheckoutSF') checkoutStep('shopflo', 'started', { total: x.order_total });
        else if (name === 'PurchaseSF') {
            var c = x.customer || {};
            if (c.phone) checkoutStep('shopflo', 'contact', { phone: c.phone });
            checkoutStep('shopflo', 'order', { total: x.order_total, order_id: x.order_id });
        } else if (name === 'gokwik_purchase_event') {
            checkoutStep('gokwik', 'order', { cart_token: (x.cart || {}).token, order_id: x.moid || x.orderName, total: x.finalPayablePrice });
        }
    }
    function wrapPublish() {
        var a = window.Shopify && window.Shopify.analytics;
        if (!a || typeof a.publish !== 'function' || a.publish.__retner) return !!(a && a.publish && a.publish.__retner);
        var orig = a.publish;
        a.publish = function (name, data) {
            try { onPublish(name, data); } catch (e) {}
            return orig.apply(this, arguments);
        };
        a.publish.__retner = true;
        return true;
    }
    function watchCheckoutProviders() {
        window.addEventListener('message', onCheckoutMessage, false);
        var tries = 0;
        (function retry() { if (!wrapPublish() && ++tries < 20) setTimeout(retry, 500); })();
    }

    // ------------------------------------------------------------ micro-behaviour
    // What the shopper does on the page beyond opening it: the backend reads it as
    // a persona (price-sensitive, worried about delivery, needs proof to trust, …).
    //   page_engaged   one report per page view when the page is left: active time,
    //                  scroll depth and the time spent in parts of a product page
    //                  (reviews, description, delivery, returns, size, …)
    //   signal         single moments: { kind: 'size_chart_opened' | 'pincode_checked' | … }
    //                  including the moments people leave on: went_idle, scrolled_up_fast, coupon_failed,
    //                  pincode_unserviceable, dead_click, slow_page, cart_emptied, checkout_returned
    // Only what was done is sent, never what was typed (no pincode, no coupon code).
    var PV = uuid().slice(0, 8);          // this page view
    var ACTIVE_GAP = 30000;               // no input for this long = not reading any more
    var eng = { active: 0, total: 0, scroll: 0, returns: 0, sections: {}, lastInput: Date.now(), sent: -1, started: Date.now() };
    var page = { type: 'other', path: '/', productId: null, title: null };
    var said = {};                        // signals already sent on this page
    var sections = [];                    // [{ el, topic }] parts of the product page that are timed
    var reviewsEl = null, variantChanges = 0, variantAt = 0, lastVariant = null, galleryMoves = 0, clicks = [];

    var TOPIC = [
        ['reviews', /(review|rating|testimonial)/],
        ['size', /(size ?(chart|guide)|sizing|fit guide|measurement|size (&|and) fit|find (my|your) size)/],
        ['shipping', /(shipping|delivery|deliver|dispatch|pin ?code)/],
        ['returns', /(return|refund|exchange|replacement|warranty|guarantee)/],
        ['payment', /(payment|\bcod\b|cash on delivery|\bemi\b|pay ?later)/],
        ['offers', /(offer|coupon|discount|\bdeals?\b)/],
        ['certification', /(certif|lab (report|test)|fssai|authentic)/],
        ['ingredients', /(ingredient|composition|what'?s inside|key actives)/],
        ['how_to_use', /(how to (use|apply|take|wear)|usage|directions|dosage|instructions)/],
        ['nutrition', /(nutrition|supplement facts)/],
        ['faq', /(faq|frequently asked|questions)/],
        ['benefits', /(benefit|why you|what it does)/],
        ['materials', /(material|fabric|care|wash)/],
        ['compatibility', /(compatib|works with)/],
        ['dimensions', /(dimension|weight)/],
        ['specs', /(specification|specs|technical|features|product (details|info)|details)/],
        ['description', /(description|about (this|the) (product|item)|overview)/]
    ];
    var INFO_SIGNAL = { shipping: 'shipping_info_opened', returns: 'returns_info_opened', payment: 'payment_info_opened', offers: 'offers_opened', size: 'size_chart_opened' };
    var REVIEWS_SEL = '#judgeme_product_reviews, .jdgm-review-widget, .jdgm-rev-widg, #looxReviews, .loox-reviews, .yotpo-main-widget, .yotpo-reviews-main-widget, #stamped-main-widget, .stamped-main-widget, ' +
        '#shopify-product-reviews, .spr-container, .okeReviews-reviewsWidget, [data-oke-reviews-widget], .R-ReviewsList, .junip-product-review, #reviews-importer, .rivyo-review, .air-reviews, ' +
        '[class*="product-reviews"], [class*="reviews-section"], [class*="review-widget"], [id*="product-reviews"], section[id*="review"], #reviews, .reviews';
    var DESC_SEL = '.product__description, [class*="product__description"], [class*="product-description"], .product-single__description, [itemprop="description"]';
    var CHAT_SEL = '[class*="chat" i], [id*="chat" i], [class*="whatsapp" i], [id*="whatsapp" i], [id*="wa-widget" i], [class*="wati" i], [class*="tidio" i], [id*="gorgias" i], [class*="intercom" i], [id*="tawk" i], [id*="crisp" i], [class*="zendesk" i]';
    var GALLERY_SEL = 'media-gallery, [class*="product__media" i], [class*="product-media" i], [class*="product-gallery" i], [class*="product__gallery" i], [class*="product-single__photo" i], [class*="thumbnail" i]';
    var ATC_SEL = 'form[action*="/cart/add"] [type="submit"], button[name="add"]';
    var CO_KEY = '_rtnr_co';              // when this browser last went to checkout (this tab)
    var OWN_SEL = '[id^="retner" i], [class*="retner" i], [id^="rtnr" i], [class*="rtnr" i], [id^="rsp-" i], [class*="rsp-" i]';

    function topicOf(text) {
        var t = String(text || '').toLowerCase().replace(/\s+/g, ' ').slice(0, 80);
        if (!t) return null;
        for (var i = 0; i < TOPIC.length; i++) if (TOPIC[i][1].test(t)) return TOPIC[i][0];
        return null;
    }
    function textOf(el) {
        try { return String(el.getAttribute('aria-label') || el.innerText || el.textContent || el.value || '').replace(/\s+/g, ' ').trim().slice(0, 80); } catch (e) { return ''; }
    }
    function nameOf(el) {
        try { return [el.getAttribute('name'), el.id, el.getAttribute('placeholder'), el.getAttribute('aria-label'), typeof el.className === 'string' ? el.className : ''].join(' ').toLowerCase(); } catch (e) { return ''; }
    }
    function q(sel, root) { try { return (root || document).querySelector(sel); } catch (e) { return null; } }
    function qa(sel, root) { try { return Array.prototype.slice.call((root || document).querySelectorAll(sel)); } catch (e) { return []; } }
    function inside(el, sel) { try { return !!(el && el.closest && el.closest(sel)); } catch (e) { return false; } }

    // key: what makes this signal "the same" on this page (sent once per key).
    function signal(kind, extra, key) {
        var k = kind + ':' + (key || '');
        if (said[k]) return;
        said[k] = 1;
        var props = { kind: kind, pv: PV, page_type: page.type };
        if (page.productId) { props.product_id = page.productId; if (page.title) props.title = page.title; }
        if (extra) for (var x in extra) if (Object.prototype.hasOwnProperty.call(extra, x) && extra[x] !== null && extra[x] !== undefined) props[x] = extra[x];
        track('signal', props);
    }

    // ---- time and scroll
    function findSections() {
        sections = []; reviewsEl = null;
        if (page.type !== 'product') return;
        var seen = [];
        var push = function (el, topic) { if (el && topic && seen.indexOf(el) === -1 && sections.length < 14) { seen.push(el); sections.push({ el: el, topic: topic }); } };
        // The reviews widget: the tallest match (themes nest several "review" classes).
        var best = null, bestH = 0;
        qa(REVIEWS_SEL).slice(0, 20).forEach(function (el) { var h = el.offsetHeight || 0; if (h > bestH && h >= 120) { best = el; bestH = h; } });
        if (best) { reviewsEl = best; push(best, 'reviews'); }
        var d = q(DESC_SEL);
        if (d && (d.offsetHeight || 0) >= 40) push(d, 'description');
        // Accordions and tabs, named by their heading.
        qa('details').slice(0, 30).forEach(function (el) {
            var s = q('summary', el), topic = s ? topicOf(textOf(s)) : null;
            if (topic && topic !== 'reviews') push(el, topic);
        });
        qa('[role="tabpanel"]').slice(0, 12).forEach(function (el) {
            var id = el.getAttribute('aria-labelledby'), tab = id ? document.getElementById(id) : null;
            var topic = tab ? topicOf(textOf(tab)) : null;
            if (topic && topic !== 'reviews') push(el, topic);
        });
    }
    function showing(s) {
        var el = s.el;
        if (el.tagName === 'DETAILS' && !el.open) return false;
        var r = el.getBoundingClientRect(), vh = window.innerHeight || 0;
        if (!r.height || !vh) return false;
        var seen = Math.min(r.bottom, vh) - Math.max(r.top, 0);
        return seen >= Math.min(vh * 0.35, r.height * 0.6);
    }
    function tick() {
        if (document.visibilityState !== 'visible') return;
        eng.total += 1000;
        if (Date.now() - eng.lastInput > ACTIVE_GAP) {
            // Page open and in front, but nothing touched for 30 seconds: they are stuck or about to go.
            if (eng.active >= 5000 && (page.type === 'product' || page.type === 'cart')) signal('went_idle');
            return;
        }
        eng.active += 1000;
        var doc = document.documentElement, full = Math.max(doc.scrollHeight, document.body ? document.body.scrollHeight : 0) || 1;
        var depth = Math.min(100, Math.round(((window.pageYOffset || doc.scrollTop || 0) + (window.innerHeight || 0)) / full * 100));
        if (depth > eng.scroll) eng.scroll = depth;
        for (var i = 0; i < sections.length; i++) {
            var s = sections[i];
            if (!showing(s)) continue;
            eng.sections[s.topic] = (eng.sections[s.topic] || 0) + 1000;
            if (s.topic === 'reviews') {
                if (eng.sections.reviews === 8000) signal('reviews_read', { seconds: 8 }, '8');
                else if (eng.sections.reviews === 25000) signal('reviews_read', { seconds: 25 }, '25');
            }
        }
        // Themes change ?variant= without a form event we can rely on.
        var v = null;
        try { v = new URLSearchParams(location.search).get('variant'); } catch (e) {}
        if (v && lastVariant && v !== lastVariant && Date.now() - variantAt > 1500) variantChanged(null);
        if (v) lastVariant = v;
    }
    // Cumulative for this page view; the backend keeps the last report.
    function reportEngagement() {
        if (eng.active < 1000 || eng.active === eng.sent) return;
        eng.sent = eng.active;
        var props = { pv: PV, page_type: page.type, path: page.path, active_ms: eng.active, total_ms: eng.total, scroll_pct: eng.scroll, hides: eng.returns };
        if (page.productId) { props.product_id = page.productId; if (page.title) props.title = page.title; }
        var sec = {}, any = false;
        for (var k in eng.sections) if (eng.sections[k] >= 2000) { sec[k] = eng.sections[k]; any = true; }
        if (any) props.sections = sec;
        track('page_engaged', props);
    }

    // ---- product options and stock
    function optionName(el) {
        try {
            var f = el.closest('fieldset'), l = f ? q('legend', f) : null;
            if (!l && el.id) l = q('label[for="' + el.id + '"]');
            var name = l && el.tagName === 'SELECT' ? textOf(l) : f && q('legend', f) ? textOf(q('legend', f)) : (el.getAttribute('name') || '');
            return String(name).replace(/options\[|\]|:.*$/g, '').trim().slice(0, 30) || null;
        } catch (e) { return null; }
    }
    function variantChanged(el) {
        variantAt = Date.now();
        variantChanges++;
        if (variantChanges === 3 || variantChanges === 5 || variantChanges === 8) signal('variant_switched', { count: variantChanges, option: el ? optionName(el) : null }, String(variantChanges));
        setTimeout(checkStock, 700);
    }
    function checkStock() {
        if (page.type !== 'product') return;
        var b = q(ATC_SEL);
        if (!b) return;
        var t = textOf(b).toLowerCase();
        if (!(b.disabled && /(sold ?out|out of stock|unavailable)/.test(t)) && !/(sold ?out|out of stock|notify me)/.test(t)) return;
        var v = null;
        try { v = new URLSearchParams(location.search).get('variant'); } catch (e) {}
        signal('sold_out_seen', { variant_id: str(v, 40) }, v || 'page');
    }

    // ---- clicks
    function onSignalClick(e) {
        var t = e.target;
        if (!t || !t.closest || inside(t, OWN_SEL)) return;   // not our own popups
        var now = Date.now();
        // The same spot, four times in a second and a half: something did not respond.
        clicks.push({ x: e.clientX, y: e.clientY, t: now });
        if (clicks.length > 4) clicks.shift();
        if (clicks.length === 4 && now - clicks[0].t < 1500 && !inside(t, 'input, select, textarea, [class*="quantity" i], [class*="qty" i], [class*="slider" i], [class*="carousel" i], [class*="swiper" i], [class*="slick" i], [class*="pagination" i], ' + GALLERY_SEL) &&
            clicks.every(function (c) { return Math.abs(c.x - clicks[0].x) < 30 && Math.abs(c.y - clicks[0].y) < 30; })) signal('rage_click');

        watchDeadClick(t);
        var a = t.closest('a[href]');
        if (a) {
            var href = String(a.getAttribute('href') || '');
            if (/^tel:/i.test(href)) return signal('contact_tapped', { via: 'phone' }, 'phone');
            if (/^mailto:/i.test(href)) return signal('contact_tapped', { via: 'email' }, 'email');
            if (/(wa\.me|api\.whatsapp\.com|web\.whatsapp\.com)/i.test(href)) return signal('contact_tapped', { via: 'whatsapp' }, 'whatsapp');
            var soc = href.match(/^https?:\/\/(?:www\.)?(instagram|facebook|youtube|twitter|x|linkedin)\.com\//i);
            if (soc && !/(sharer|share|intent\/)/i.test(href)) return signal('social_checked', { network: soc[1].toLowerCase() }, soc[1].toLowerCase());
        }
        if (inside(t, CHAT_SEL) && !inside(t, 'form')) signal('chat_opened');
        if (reviewsEl && reviewsEl.contains(t) && t.closest('a, button, [role="button"], select, img, label')) signal('review_interaction');
        if (page.type === 'product' && inside(t, GALLERY_SEL)) { galleryMoves++; if (galleryMoves === 4) signal('gallery_browsed'); }

        var el = t.closest('summary, button, a, [role="tab"], [role="button"], label, [aria-expanded]');
        if (!el) return;
        var text = textOf(el).toLowerCase(), cls = nameOf(el);
        if (!text && !cls) return;
        if (/(size ?(chart|guide)|sizing guide|fit guide|find (my|your) size)/.test(text + ' ' + cls)) return signal('size_chart_opened');
        if (/(notify me|back in stock|email me when|restock)/.test(text)) return signal('notify_me_clicked');
        if (/(wishlist|save for later|add to favou?rites)/.test(text + ' ' + cls) && !inside(el, 'header, nav, footer')) return signal('wishlist_added');
        if (/^buy (it )?now$/.test(text) || inside(el, '.shopify-payment-button') || /(buy[-_]?now)/.test(cls)) return signal('buy_now_clicked');
        if (/compare/.test(text + ' ' + cls) && !/compare[-_ ]?at/.test(cls) && text.length < 40) return signal('compare_used');
        if (/(view|see|more|all|available) (all )?(offers|coupons)/.test(text)) return signal('offers_opened');
        if (/(snapmint|simpl|lazypay|zest|bnpl)/.test(cls)) return signal('payment_info_opened');
        // "Check delivery", "Estimate shipping": asked about delivery without a field we could read.
        if (text.length < 40 && /(check|estimate|calculate) (delivery|shipping|pin ?code|serviceability)/.test(text) && !said['pincode_checked:']) return signal('shipping_info_opened');
        // An accordion row, a tab, or a button that opens the information in a pop-up or a drawer.
        var toggle = el.tagName === 'SUMMARY' || el.getAttribute('role') === 'tab' || el.hasAttribute('aria-expanded') || el.hasAttribute('aria-haspopup') || el.hasAttribute('aria-controls') ||
            /(accordion|collaps|tab|modal|popup|drawer|toggle)/.test(cls);
        if (!toggle || text.length > 60) return;
        var topic = topicOf(text);
        if (!topic || topic === 'reviews') return;
        if (INFO_SIGNAL[topic]) signal(INFO_SIGNAL[topic]);
        else signal('info_opened', { topic: topic }, topic);
        setTimeout(findSections, 400);   // a panel that just opened can now be timed
    }
    // A delivery check box: named pincode, pin, zip or postal by its name, placeholder or label.
    // The address forms of the customer account are not a delivery check.
    var PIN_NAME = /(pin ?code|zip ?code|\bzip\b|postal|post ?code|\bpin\b|area code|delivery (check|pin|location)|check (delivery|availability)|serviceab)/;
    function labelOf(el) {
        var t = '';
        try { if (el.labels && el.labels[0]) t = textOf(el.labels[0]); } catch (e) {}
        try { t += ' ' + (el.getAttribute('title') || '') + ' ' + (el.getAttribute('data-name') || ''); } catch (e) {}
        return t.toLowerCase();
    }
    function isPinField(el) {
        if (!el || el.tagName !== 'INPUT' || /^(password|email|checkbox|radio|hidden|file|submit|button)$/i.test(el.type || '')) return false;
        if (/^\/account/.test(page.path) || inside(el, 'form[action*="/account"]')) return false;
        var n = (nameOf(el) + ' ' + labelOf(el)).replace(/[-_\[\]]+/g, ' ');
        // "PIN" is also what a one-time code or a card PIN is called.
        if (/(otp|one time|verif|passcode|password|security|login|card|cvv|upi|atm)/.test(n) || /one-time-code|cc-/.test(String(el.getAttribute('autocomplete') || ''))) return false;
        return PIN_NAME.test(n);
    }
    function pinChecked(el) {
        if (String(el.value || '').replace(/\D/g, '').length < 5) return false;
        signal('pincode_checked');
        watchAnswer(el, PIN_BAD, 'pincode_unserviceable');
        return true;
    }
    // Some delivery checkers never send a change event (they check as you type, or live in a shadow root).
    var pinTimer = null;
    function onSignalInput(e) {
        var el = null;
        try { el = e.composedPath ? e.composedPath()[0] : e.target; } catch (err) { el = e.target; }
        if (!el || !el.tagName || inside(el, OWN_SEL) || !isPinField(el)) return;
        if (pinTimer) clearTimeout(pinTimer);
        pinTimer = setTimeout(function () { pinTimer = null; pinChecked(el); }, 1200);
    }
    function onSignalChange(e) {
        var el = e.target;
        if (!el || !el.tagName || inside(el, OWN_SEL)) return;
        var n = nameOf(el), tag = el.tagName, val = String(el.value || '');
        if (isPinField(el)) { if (pinTimer) { clearTimeout(pinTimer); pinTimer = null; } pinChecked(el); return; }
        if (tag === 'INPUT' && /(coupon|discount|promo|voucher)/.test(n) && val.trim().length >= 3) { signal('coupon_tried'); return watchAnswer(el, COUPON_BAD, 'coupon_failed'); }
        if (/(gift[-_ ]?(wrap|note|message)|is[-_ ]?gift)/.test(n) && (el.checked || val.trim().length > 0)) return signal('gift_option_used');
        if (/quantity|qty/.test(n) && Number(val) >= 4) return signal('quantity_raised', { quantity: Math.min(999, Math.round(Number(val))) });
        if (page.type === 'product' && (tag === 'SELECT' || (tag === 'INPUT' && el.type === 'radio')) &&
            inside(el, 'form[action*="/cart/add"], variant-selects, variant-radios, variant-picker, [class*="variant" i], [class*="swatch" i], [class*="product-option" i], [class*="product-form" i]')) variantChanged(el);
    }
    // What the store answered next to the field (never what was typed): "not serviceable", "invalid code".
    var PIN_BAD = /(not (available|serviceable|deliverable)|(do(es)? ?n.t|do(es)? not|can ?not|can.t|unable to|not) (deliver|ship)|no (delivery|service)|un ?serviceable|non[- ]?serviceable|out of (our )?delivery)/;
    var COUPON_BAD = /(invalid|not valid|expired|does ?n.t exist|does not exist|not applicable|enter a valid|unable to find|no such|isn.t valid)/;
    function watchAnswer(el, re, kind) {
        var box = null;
        try { box = el.closest('form') || (el.parentNode && el.parentNode.parentNode) || el.parentNode; } catch (e) { box = null; }
        if (!box || !box.nodeType || box.nodeType !== 1) return;
        var look = function () {
            var t = '';
            try { t = String(box.innerText || box.textContent || '').slice(0, 600).toLowerCase(); } catch (e) {}
            if (re.test(t)) signal(kind);
        };
        setTimeout(look, 1500); setTimeout(look, 4000); setTimeout(look, 8000);
    }
    // A click on something that looks clickable (pointer cursor) and nothing on the page changed.
    var deadClicks = 0;
    function watchDeadClick(t) {
        if (deadClicks >= 2 || typeof MutationObserver === 'undefined' || !document.body) return;
        if (inside(t, 'a[href], button, input, select, textarea, label, summary, video, [role="button"], [role="tab"], [role="link"], [onclick], [tabindex]')) return;
        var cur = '';
        try { cur = window.getComputedStyle(t).cursor; } catch (e) {}
        if (cur !== 'pointer') return;
        var changed = false, y = window.pageYOffset, href = location.href;
        var mo = new MutationObserver(function () { changed = true; });
        try { mo.observe(document.body, { childList: true, subtree: true, attributes: true }); } catch (e) { return; }
        setTimeout(function () {
            mo.disconnect();
            if (changed || href !== location.href || Math.abs(window.pageYOffset - y) > 4) return;
            if (++deadClicks === 2) signal('dead_click');
        }, 700);
    }
    // A phone has no pointer leaving the window. The nearest thing: a quick flick back to the top
    // (to reach the address bar or the back arrow) after reading down the page.
    var isTouch = false;
    try { isTouch = 'ontouchstart' in window || (window.matchMedia && window.matchMedia('(pointer: coarse)').matches); } catch (e) {}
    var sc = { y: 0, t: 0, max: 0 };
    function onScrollUp() {
        var y = window.pageYOffset || 0, now = Date.now();
        if (y > sc.max) sc.max = y;
        if (now - sc.t > 500) { sc.y = y; sc.t = now; return; }
        if (sc.max >= 800 && sc.y - y >= 500 && now - eng.started > 5000) signal('scrolled_up_fast', { after_ms: eng.active });
    }
    function onCopy() {
        var s = '';
        try { s = String(window.getSelection ? window.getSelection() : '').trim(); } catch (e) {}
        if (!s || s.length > 300) return;
        var node = null;
        try { node = window.getSelection().anchorNode; node = node && node.nodeType === 3 ? node.parentNode : node; } catch (e) {}
        if (/^[A-Z0-9]{4,16}$/.test(s) && inside(node, '[class*="coupon" i], [class*="code" i], [class*="promo" i], [class*="offer" i]')) return signal('text_copied', { what: 'code' }, 'code');
        if (/^(rs\.?|inr|[₹$€£])?\s?[\d,]+(\.\d+)?\s?(rs\.?|inr|[₹$€£])?$/i.test(s) && /\d/.test(s)) return signal('text_copied', { what: 'price' }, 'price');
        if (page.type !== 'product') return;
        if (page.title && s.length >= 6 && page.title.toLowerCase().indexOf(s.toLowerCase()) !== -1) return signal('text_copied', { what: 'title' }, 'title');
        if (s.length >= 15) signal('text_copied', { what: 'text' }, 'text');
    }
    function watchSignals() {
        var path = location.pathname.replace(/^\/[a-z]{2}(-[a-z]{2})?(?=\/|$)/i, '') || '/';
        var meta = (window.ShopifyAnalytics && window.ShopifyAnalytics.meta) || {};
        page.type = pageType(path); page.path = path.slice(0, 200);
        if (page.type === 'product' && meta.product) {
            var ot = document.querySelector('meta[property="og:title"]');
            page.productId = str(meta.product.id, 40);
            page.title = str((ot && ot.content) || document.title, 80);
        }
        try { lastVariant = new URLSearchParams(location.search).get('variant'); } catch (e) {}
        var input = function () { eng.lastInput = Date.now(); };
        ['scroll', 'mousemove', 'keydown', 'touchstart', 'pointerdown'].forEach(function (ev) { window.addEventListener(ev, input, { passive: true, capture: true }); });
        document.addEventListener('click', onSignalClick, true);
        document.addEventListener('change', onSignalChange, true);
        document.addEventListener('input', onSignalInput, true);
        document.addEventListener('copy', onCopy, true);
        document.addEventListener('play', function (e) { if (e.target && e.target.tagName === 'VIDEO' && page.type === 'product' && !e.target.autoplay && !e.target.muted) signal('video_played'); }, true);
        // The pointer leaves through the top of the window: about to close the tab or go back.
        document.addEventListener('mouseout', function (e) {
            if (e.relatedTarget || e.clientY > 0 || Date.now() - eng.started < 5000) return;
            signal('exit_intent', { after_ms: eng.active });
        });
        document.addEventListener('visibilitychange', function () { if (document.visibilityState === 'visible') { eng.returns++; eng.lastInput = Date.now(); } });
        if (isTouch) window.addEventListener('scroll', onScrollUp, { passive: true });
        // Went to checkout in this tab and is back on the store without an order.
        var backFromCheckout = function () {
            var at = 0;
            try { at = Number(sessionStorage.getItem(CO_KEY)) || 0; } catch (e) {}
            if (!at || Date.now() - at > 30 * 60000 || Date.now() - at < 3000 || /\/(checkouts?|thank[-_]?you|orders)\//.test(location.pathname)) return;
            try { sessionStorage.removeItem(CO_KEY); } catch (e) {}
            signal('checkout_returned');
        };
        backFromCheckout();
        window.addEventListener('pageshow', function (e) { if (e && e.persisted) backFromCheckout(); });
        // The page took long to become usable.
        var slow = function () {
            try {
                var nav = performance.getEntriesByType('navigation')[0];
                var ms = nav ? Math.round(nav.domInteractive || 0) : 0;
                if (ms >= 6000) signal('slow_page', { seconds: Math.min(120, Math.round(ms / 1000)) });
            } catch (e) {}
        };
        if (document.readyState === 'complete') setTimeout(slow, 0); else window.addEventListener('load', function () { setTimeout(slow, 0); });
        setInterval(tick, 1000);
        // Review widgets and accordions are often drawn after the page loads.
        setTimeout(function () { findSections(); checkStock(); }, 1500);
        setTimeout(findSections, 5000);
        if (page.type === 'searchresults') setTimeout(function () {
            var main = q('main, #MainContent, [role="main"]') || document.body;
            var t = main ? String(main.innerText || '').slice(0, 4000).toLowerCase() : '';
            if (!/(no results|0 results|no products found|did not match|nothing found|couldn.t find|no matches)/.test(t)) return;
            var sq = null;
            try { sq = new URLSearchParams(location.search).get('q'); } catch (e) {}
            signal('search_no_results', { query: str(sq, 100) });
        }, 1500);
    }

    // ------------------------------------------------------------ start
    function start() {
        waitForConsent();
        pageEvents();
        watchCart();
        watchCheckout();
        watchCheckoutProviders();
        try { watchSignals(); } catch (e) { /* never break the page */ }
        if (cookie('cart')) checkCart();
        // Leaving (or switching tabs): the page report goes out with whatever is still queued.
        document.addEventListener('visibilitychange', function () { if (document.visibilityState === 'hidden') { reportEngagement(); flush(true); } });
        window.addEventListener('pagehide', function () { reportEngagement(); flush(true); });
    }

    window.RetnerEvents = {
        // The visitor id, or null before consent. Sent with leads, logins and push subscriptions.
        vid: function () { return consent ? vid(true) : null; },
        // The cart as last read: { cart_value, currency, item_count } or null.
        cart: function () { return lastCart ? lastCart.props : null; },
        // This page's events so far: [{ type, props }].
        recent: function () { return recent.slice(); },
        // How this page has been read so far: active time, scroll depth and time per part of a product page.
        engaged: function () { var sec = {}, k; for (k in eng.sections) sec[k] = eng.sections[k]; return { active_ms: eng.active, scroll_pct: eng.scroll, hides: eng.returns, sections: sec, product_id: page.productId, page_type: page.type }; },
        // Events from the theme or our popups: RetnerEvents.track('popup_shown', {...}).
        // A name outside the standard set is sent as "custom_<name>".
        track: function (type, props) { track(eventName(type), props && typeof props === 'object' ? props : {}); },
        // A behaviour the theme knows about and this script cannot see, e.g. a size chart
        // in a custom popup: RetnerEvents.signal('size_chart_opened'). Kinds: see personas.js.
        signal: function (kind, props) { if (/^[a-z_]{3,40}$/.test(String(kind || ''))) signal(String(kind), props && typeof props === 'object' ? props : null, 'api'); }
    };

    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start); else start();
})();
