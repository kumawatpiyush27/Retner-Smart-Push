// Retner — storefront visitor events (theme app extension asset).
// Gives each browser a visitor id (_rtnr_vid) and sends what the shopper does:
// page, product, collection, search, cart and checkout events, to /apps/push/e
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
        'popup_shown', 'popup_closed', 'popup_submitted', 'push_prompted', 'push_subscribed', 'push_clicked', 'customer_logged_in'];
    function eventName(type) {
        var t = String(type || '').toLowerCase().replace(/[^a-z0-9_]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 40);
        if (!t) return 'custom_event';
        return STANDARD.indexOf(t) !== -1 || t.indexOf('custom_') === 0 ? t : 'custom_' + t;
    }

    // ------------------------------------------------------------ sending
    function track(type, props) {
        if (consent === false || dropped) return;
        queue.push({ id: uuid(), type: type, ts: Date.now(), url: location.href.slice(0, 500), props: props || {} });
        if (queue.length > 100) queue.shift();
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

    // ------------------------------------------------------------ start
    function start() {
        waitForConsent();
        pageEvents();
        watchCart();
        watchCheckout();
        watchCheckoutProviders();
        if (cookie('cart')) checkCart();
        document.addEventListener('visibilitychange', function () { if (document.visibilityState === 'hidden') flush(true); });
        window.addEventListener('pagehide', function () { flush(true); });
    }

    window.RetnerEvents = {
        // The visitor id, or null before consent. Sent with leads, logins and push subscriptions.
        vid: function () { return consent ? vid(true) : null; },
        // Events from the theme or our popups: RetnerEvents.track('popup_shown', {...}).
        // A name outside the standard set is sent as "custom_<name>".
        track: function (type, props) { track(eventName(type), props && typeof props === 'object' ? props : {}); }
    };

    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start); else start();
})();
