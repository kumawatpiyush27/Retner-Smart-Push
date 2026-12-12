// Retner SmartPush — storefront helper (theme app extension asset).
// Talks to the Shopify app through the app proxy (/apps/push/*), which
// Shopify signs, so no backend URL or secret lives in the theme.
(function () {
    'use strict';

    var VAPID_PUBLIC_KEY = 'BN2u6-t6iC6o0CKza2ifWfNy_OSovucgNlZwgeWoMbAYME6b5qdgdDD6WIX6c_SOAF-R15ZepMt0N4eTdFZlU04';
    var PROXY = '/apps/push';
    var SW_SCOPE = PROXY + '/';
    var VISIT_EVERY_MS = 6 * 60 * 60 * 1000;
    var nativeFetch = window.fetch ? window.fetch.bind(window) : null;

    // ------------------------------------------------------------ helpers
    function store(key, value) {
        try {
            if (value === undefined) return window.localStorage.getItem(key);
            if (value === null) window.localStorage.removeItem(key);
            else window.localStorage.setItem(key, value);
        } catch (e) { return null; }
        return null;
    }

    function root() {
        try { return (window.Shopify && window.Shopify.routes && window.Shopify.routes.root) || '/'; } catch (e) { return '/'; }
    }

    function shopHandle() {
        if (window.Shopify && window.Shopify.shop) return window.Shopify.shop.split('.')[0];
        return window.location.hostname.replace('www.', '').split('.')[0];
    }

    function readCustomerId() {
        try {
            var m = window.ShopifyAnalytics && window.ShopifyAnalytics.meta;
            if (m && m.page && m.page.customerId) return String(m.page.customerId);
            if (window.__st && window.__st.cid) return String(window.__st.cid);
        } catch (e) {}
        return null;
    }

    function readCartCookie() {
        try {
            var match = document.cookie.match(/(?:^|;\s*)cart=([^;]+)/);
            return match ? decodeURIComponent(match[1]) : null;
        } catch (e) { return null; }
    }

    function post(path, body) {
        if (!nativeFetch) return Promise.resolve(null);
        return nativeFetch(PROXY + path, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(body),
            credentials: 'same-origin',
            keepalive: true
        }).catch(function () { return null; });
    }

    // Endpoint of this browser's push subscription (also for people who
    // subscribed before this script version stored it).
    var endpointPromise = null;
    function getEndpoint() {
        var cached = store('retnerEndpoint');
        if (cached) return Promise.resolve(cached);
        if (endpointPromise) return endpointPromise;
        if (typeof Notification === 'undefined' || Notification.permission !== 'granted' || !('serviceWorker' in navigator)) {
            return Promise.resolve(null);
        }
        endpointPromise = navigator.serviceWorker.getRegistration(SW_SCOPE).then(function (reg) {
            return reg && reg.pushManager ? reg.pushManager.getSubscription() : null;
        }).then(function (sub) {
            var ep = sub && sub.endpoint ? sub.endpoint : null;
            if (ep) { store('retnerEndpoint', ep); store('pushNotificationSubscribed', 'true'); }
            return ep;
        }).catch(function () { return null; });
        return endpointPromise;
    }

    // ---------------------------------------------------------- tracking
    function cartPayload(cart) {
        var items = (cart.items || []).slice(0, 20).map(function (i) {
            return {
                variant_id: i.variant_id || i.id,
                product_id: i.product_id,
                quantity: i.quantity,
                title: i.title,
                product_title: i.product_title,
                image: i.image || (i.featured_image && i.featured_image.url) || '',
                url: i.url,
                price: i.final_price != null ? i.final_price : i.price
            };
        });
        return {
            token: cart.token || readCartCookie(),
            item_count: cart.item_count,
            total_price: cart.total_price,
            currency: cart.currency,
            items: items
        };
    }

    function cartSignature(c) {
        return [String(c.token || '').split('?')[0], c.item_count, c.total_price].concat(
            c.items.map(function (i) { return i.variant_id + ':' + i.quantity; })
        ).join('|');
    }

    var syncing = false;
    var syncAgain = false;
    function syncCart(force) {
        if (syncing) { syncAgain = true; return Promise.resolve(); }
        syncing = true;
        return getEndpoint().then(function (endpoint) {
            if (!endpoint || !nativeFetch) return;
            return nativeFetch(root() + 'cart.js', { credentials: 'same-origin' })
                .then(function (r) { return r.ok ? r.json() : null; })
                .then(function (cart) {
                    if (!cart) return;
                    var payload = cartPayload(cart);
                    if (!payload.token) return;
                    var sig = cartSignature(payload);
                    if (!force && sig === store('retnerCartSig')) return;
                    return post('/track', {
                        event: 'cart',
                        endpoint: endpoint,
                        storeDomain: window.location.hostname,
                        cart: payload
                    }).then(function (res) {
                        if (res && res.ok) store('retnerCartSig', sig);
                    });
                });
        }).catch(function () {}).then(function () {
            syncing = false;
            if (syncAgain) { syncAgain = false; syncCart(false); }
        });
    }

    var cartTimer = null;
    function scheduleCartSync() {
        clearTimeout(cartTimer);
        cartTimer = setTimeout(function () { syncCart(false); }, 800);
    }

    function productHandle() {
        var m = window.location.pathname.match(/\/products\/([^\/?#]+)/);
        return m ? decodeURIComponent(m[1]) : null;
    }

    function trackProductView() {
        var handle = productHandle();
        if (!handle) return;
        var key = 'retnerPV:' + handle;
        try { if (window.sessionStorage.getItem(key)) return; } catch (e) {}
        getEndpoint().then(function (endpoint) {
            if (!endpoint || !nativeFetch) return;
            return nativeFetch(root() + 'products/' + encodeURIComponent(handle) + '.js', { credentials: 'same-origin' })
                .then(function (r) { return r.ok ? r.json() : null; })
                .then(function (p) {
                    if (!p || !p.id) return;
                    var image = p.featured_image || (p.images && p.images[0]) || '';
                    return post('/track', {
                        event: 'product_view',
                        endpoint: endpoint,
                        storeDomain: window.location.hostname,
                        product: {
                            id: p.id,
                            title: p.title,
                            url: p.url || ('/products/' + handle),
                            image: image,
                            price: p.price,
                            variant_id: p.variants && p.variants[0] ? p.variants[0].id : null
                        }
                    }).then(function (res) {
                        if (res && res.ok) { try { window.sessionStorage.setItem(key, '1'); } catch (e) {} }
                    });
                });
        }).catch(function () {});
    }

    function trackVisit() {
        var last = Number(store('retnerLastVisit') || 0);
        if (Date.now() - last < VISIT_EVERY_MS) return;
        getEndpoint().then(function (endpoint) {
            if (!endpoint) return;
            return post('/track', { event: 'visit', endpoint: endpoint, storeDomain: window.location.hostname }).then(function (res) {
                if (res && res.ok) store('retnerLastVisit', String(Date.now()));
            });
        }).catch(function () {});
    }

    // ------------------------------------------------- GoKwik purchases
    // GoKwik checkout runs in an iframe on this page and posts
    // { type: "orderSuccess", response } to us when an order is placed. It does
    // not empty the Shopify cart, so we must tell Retner about the purchase or
    // the buyer would get "you left something in your cart" reminders.
    function reportGokwikPurchase(r) {
        if (!r || typeof r !== 'object') return;
        var orderId = r.moid || r.orderName;
        if (!orderId) return;
        var key = 'retnerPurchase:' + orderId;
        try { if (window.sessionStorage.getItem(key)) return; } catch (e) {}
        var cart = r.cart || {};
        var total = Number(r.finalPayablePrice);
        if (!isFinite(total) || total <= 0) total = Number(cart.original_total_price) / 100;
        getEndpoint().then(function (endpoint) {
            if (!endpoint) return;
            return post('/track', {
                event: 'purchase',
                provider: 'gokwik',
                endpoint: endpoint,
                storeDomain: window.location.hostname,
                cartToken: cart.token || readCartCookie(),
                order: {
                    id: String(orderId),
                    total: isFinite(total) ? total : 0,
                    currency: 'INR',
                    items: (cart.items || []).slice(0, 50).map(function (i) {
                        return { product_id: i.product_id, variant_id: i.variant_id || i.id, quantity: i.quantity, title: i.product_title || i.title };
                    })
                }
            }).then(function (res) {
                if (res && res.ok) {
                    try { window.sessionStorage.setItem(key, '1'); } catch (e) {}
                    store('retnerCartSig', null);
                }
            });
        }).catch(function () {});
    }

    function installCheckoutListeners() {
        if (typeof window.addEventListener !== 'function') return;
        window.addEventListener('message', function (e) {
            try {
                var host = new URL(e.origin).hostname;
                if (!/(^|\.)gokwik\.co$/i.test(host)) return;
                var d = e.data;
                if (d && d.type === 'orderSuccess' && d.response) reportGokwikPurchase(d.response);
            } catch (err) {}
        });
    }

    // Only requests that change the cart (not reads like /cart.js).
    var CART_WRITE = /\/cart\/(add|change|update|clear)(\.js)?(\?|$)/i;

    function installCartListeners() {
        ['cart:update', 'cart:refresh', 'cart:change', 'cart:added', 'cart:updated'].forEach(function (ev) {
            document.addEventListener(ev, scheduleCartSync);
        });

        if (window.fetch && !window.fetch.__retnerPatched) {
            var orig = window.fetch;
            var patched = function (input, init) {
                var p = orig.apply(this, arguments);
                try {
                    var url = typeof input === 'string' ? input : (input && input.url) || '';
                    if (CART_WRITE.test(url)) p.then(scheduleCartSync, function () {});
                } catch (e) {}
                return p;
            };
            patched.__retnerPatched = true;
            window.fetch = patched;
        }

        if (window.XMLHttpRequest && !window.XMLHttpRequest.prototype.__retnerPatched) {
            var open = window.XMLHttpRequest.prototype.open;
            window.XMLHttpRequest.prototype.open = function (method, url) {
                try {
                    if (CART_WRITE.test(String(url || ''))) this.addEventListener('loadend', scheduleCartSync);
                } catch (e) {}
                return open.apply(this, arguments);
            };
            window.XMLHttpRequest.prototype.__retnerPatched = true;
        }
    }

    // ---------------------------------------------------------- subscribe
    async function subscribeToPushNotifications() {
        try {
            if (typeof Notification === 'undefined' || !('serviceWorker' in navigator)) {
                return { success: false, message: 'Notifications not supported' };
            }
            track('push_prompted', {});
            var permission = await Notification.requestPermission();
            if (permission !== 'granted') { track('push_prompted', { result: permission }); throw new Error('Permission blocked by user'); }

            var registration = await navigator.serviceWorker.register(PROXY + '/sw.js', { scope: SW_SCOPE });
            var worker = registration.installing || registration.waiting || registration.active;
            if (worker && worker.state !== 'activated') {
                await new Promise(function (resolve) {
                    worker.addEventListener('statechange', function listener() {
                        if (worker.state === 'activated') {
                            worker.removeEventListener('statechange', listener);
                            resolve();
                        }
                    });
                });
            }

            var subscription = await registration.pushManager.subscribe({
                userVisibleOnly: true,
                applicationServerKey: VAPID_PUBLIC_KEY
            });
            var json = subscription.toJSON();
            var cart = null;
            try {
                var r = await nativeFetch(root() + 'cart.js', { credentials: 'same-origin' });
                cart = r.ok ? await r.json() : null;
            } catch (e) {}

            var response = await nativeFetch(PROXY + '/subscribe', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    endpoint: json.endpoint,
                    expirationTime: json.expirationTime,
                    keys: json.keys,
                    storeId: shopHandle(),
                    storeName: document.title || shopHandle(),
                    storeDomain: window.location.hostname,
                    cartToken: (cart && cart.token) || readCartCookie(),
                    customerId: readCustomerId()
                })
            });
            if (!response.ok) throw new Error('Server Error ' + response.status);

            store('retnerEndpoint', json.endpoint);
            store('retnerStoreId', shopHandle());
            store('pushNotificationSubscribed', 'true');
            track('push_subscribed', {});
            store('retnerCartSig', null);
            var vid = visitorId();
            if (vid) post('/identify', { endpoint: json.endpoint, vid: vid, customerId: readCustomerId() || undefined });
            syncCart(true);
            trackProductView();
            return { success: true };
        } catch (error) {
            var denied = typeof Notification !== 'undefined' && Notification.permission === 'denied';
            if (denied || /blocked|denied/i.test(error.message)) {
                return { success: false, message: 'Permission denied', denied: true };
            }
            console.error('[Retner] Subscription failed:', error.message);
            return { success: false, message: error.message };
        }
    }

    function isSubscribed() {
        return Promise.resolve(store('pushNotificationSubscribed') === 'true');
    }

    // ------------------------------------------------------------- start
    function start() {
        installCartListeners();
        installCheckoutListeners();
        getEndpoint().then(function (endpoint) {
            if (!endpoint) return;
            trackVisit();
            syncCart(false);
            trackProductView();
        });
    }

    // Visitor id from retner-events.js (null until the shopper allows analytics).
    function visitorId() {
        try { return (window.RetnerEvents && window.RetnerEvents.vid()) || null; } catch (e) { return null; }
    }
    // Push steps on the visitor timeline (retner-events.js drops them without analytics consent).
    function track(type, props) {
        try { if (window.RetnerEvents) window.RetnerEvents.track(type, props || {}); } catch (e) {}
    }

    // Once a day: a logged-in shopper (Shopify signs who it is through the app
    // proxy) joins this device and its browsing to their contact; a push
    // subscriber's browser joins its browsing to the subscriber.
    function identifyCustomer() {
        var cid = readCustomerId(), vid = visitorId();
        if (!cid && !vid) return;
        var key = 'retnerIdentified:' + (cid || '') + ':' + (vid || ''), today = new Date().toISOString().slice(0, 10);
        try { if (localStorage.getItem(key) === today) return; } catch (e) {}
        getEndpoint().then(function (endpoint) {
            if (!(cid && (endpoint || vid)) && !(endpoint && vid)) return;
            return post('/identify', { endpoint: endpoint || undefined, customerId: cid || undefined, vid: vid || undefined })
                .then(function (r) { if (r && r.ok) try { localStorage.setItem(key, today); } catch (e) {} });
        });
    }

    // retner-events.js learns about consent a moment after the page loads.
    function startAll() { start(); setTimeout(identifyCustomer, 3000); }
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', startAll);
    else startAll();

    window.PushNotifications = {
        subscribe: subscribeToPushNotifications,
        isSubscribed: isSubscribed,
        endpoint: getEndpoint,
        linkCart: function () { return syncCart(true); }
    };
})();
