  // ------------------------------------------------------------------ core
  // Headless counterpart of extensions/push-notification-popup/assets/retner-push.js.
  // Talks to the Retner app on its own domain with the store's storefront key
  // (set in the app under Settings → Hydrogen / headless). Cart, product and
  // customer come from the host app through window.RetnerPush.* because a
  // headless site has no /cart.js, /products/x.js or window.Shopify.
  var cfg = window.RetnerSmartPushConfig || {};
  var cs = document.currentScript || null;
  var ds = (cs && cs.dataset) || {};
  var KEY = ds.key || cfg.key || '';
  var BASE = (ds.base || cfg.base || (cs && cs.src ? new URL(cs.src).origin : 'https://retner-smart-push.vercel.app')).replace(/\/$/, '');
  var SW_PATH = ds.sw || cfg.swPath || '/retner-sw.js';
  var SW_SCOPE = ds.swScope || cfg.swScope || '/';
  var VAPID_PUBLIC_KEY = 'BN2u6-t6iC6o0CKza2ifWfNy_OSovucgNlZwgeWoMbAYME6b5qdgdDD6WIX6c_SOAF-R15ZepMt0N4eTdFZlU04';
  var VISIT_EVERY_MS = 6 * 60 * 60 * 1000;
  var nativeFetch = window.fetch ? window.fetch.bind(window) : null;
  if (!KEY) { console.warn('[Retner] storefront key missing: add data-key to the script tag'); return; }

  function store(key, value) {
    try {
      if (value === undefined) return window.localStorage.getItem(key);
      if (value === null) window.localStorage.removeItem(key);
      else window.localStorage.setItem(key, value);
    } catch (e) { return null; }
    return null;
  }
  function escH(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function numericId(v) { var m = String(v == null ? '' : v).match(/(\d+)(?:\?.*)?$/); return m ? Number(m[1]) : null; }
  function cents(amount) { var n = Number(amount); return isFinite(n) ? Math.round(n * 100) : 0; }
  function cartToken(id) { var s = String(id || ''); return s.split('?')[0].split('/').pop() || null; }

  // Storefront API cart (Hydrogen's useCart / root loader) -> the shape /cart.js gives on themes.
  function fromStorefrontCart(c) {
    if (!c || typeof c !== 'object') return null;
    if (!c.id && c.token) return c; // already cart.js-like
    var lines = (c.lines && (c.lines.nodes || (c.lines.edges || []).map(function (e) { return e.node; }))) || [];
    var items = lines.slice(0, 20).map(function (l) {
      var m = l.merchandise || {};
      var p = m.product || {};
      return {
        variant_id: numericId(m.id), product_id: numericId(p.id), quantity: l.quantity || 1,
        title: m.title && m.title !== 'Default Title' ? (p.title ? p.title + ' - ' + m.title : m.title) : (p.title || ''),
        product_title: p.title || '', image: (m.image && m.image.url) || '',
        url: p.handle ? '/products/' + p.handle : '', price: cents(m.price && m.price.amount)
      };
    });
    var total = c.cost && (c.cost.totalAmount || c.cost.subtotalAmount);
    return {
      token: cartToken(c.id), item_count: c.totalQuantity != null ? c.totalQuantity : items.reduce(function (n, i) { return n + i.quantity; }, 0),
      total_price: total ? cents(total.amount) : 0, currency: (total && total.currencyCode) || '', items: items
    };
  }

  // Storefront API product (Hydrogen product route) -> the shape /products/x.js gives on themes.
  function fromStorefrontProduct(p) {
    if (!p || typeof p !== 'object') return null;
    if (typeof p.id === 'number') return p;
    var variants = (p.variants && (p.variants.nodes || (p.variants.edges || []).map(function (e) { return e.node; }))) || [];
    var v0 = p.selectedVariant || p.selectedOrFirstAvailableVariant || variants[0] || null;
    var price = (v0 && v0.price && v0.price.amount) || (p.priceRange && p.priceRange.minVariantPrice && p.priceRange.minVariantPrice.amount);
    return {
      id: numericId(p.id), title: p.title || '', handle: p.handle || '', url: p.handle ? '/products/' + p.handle : '',
      featured_image: (p.featuredImage && p.featuredImage.url) || (p.images && p.images.nodes && p.images.nodes[0] && p.images.nodes[0].url) || '',
      price: cents(price), variants: v0 ? [{ id: numericId(v0.id) }] : []
    };
  }

  var RP = {
    base: BASE, key: KEY, swPath: SW_PATH,
    url: function (p) { return BASE + p + (p.indexOf('?') >= 0 ? '&' : '?') + 'key=' + encodeURIComponent(KEY); },
    // text/plain keeps the browser from sending a CORS preflight before every call.
    postInit: function (body) { return { method: 'POST', headers: { 'Content-Type': 'text/plain;charset=UTF-8' }, body: JSON.stringify(body), credentials: 'omit', keepalive: true }; },
    _storeName: '', _customerId: null, _cart: null, _product: null,
    setStoreName: function (n) { RP._storeName = String(n || ''); var els = document.querySelectorAll('#retnerPushRoot .rp-store'); for (var i = 0; i < els.length; i++) els[i].textContent = RP._storeName; },
    storeName: function () { return RP._storeName || document.title || window.location.hostname; },
    customerId: function () { return RP._customerId ? String(RP._customerId) : null; },
    getCart: function () { return RP._cart; },
    getProduct: function (handle) { var p = RP._product; return p && (!handle || !p.handle || p.handle === handle) ? p : null; },
    cartToken: function () { return RP._cart ? RP._cart.token : null; }
  };

  function post(path, body) {
    if (!nativeFetch) return Promise.resolve(null);
    return nativeFetch(RP.url(path), RP.postInit(body)).catch(function () { return null; });
  }

  var endpointPromise = null;
  function getEndpoint() {
    var cached = store('retnerEndpoint');
    if (cached) return Promise.resolve(cached);
    if (endpointPromise) return endpointPromise;
    if (typeof Notification === 'undefined' || Notification.permission !== 'granted' || !('serviceWorker' in navigator)) return Promise.resolve(null);
    endpointPromise = navigator.serviceWorker.getRegistration(SW_SCOPE).then(function (reg) {
      return reg && reg.pushManager ? reg.pushManager.getSubscription() : null;
    }).then(function (sub) {
      var ep = sub && sub.endpoint ? sub.endpoint : null;
      if (ep) { store('retnerEndpoint', ep); store('pushNotificationSubscribed', 'true'); }
      return ep;
    }).catch(function () { return null; });
    return endpointPromise;
  }

  // ------------------------------------------------------------ tracking
  function cartSignature(c) {
    return [String(c.token || '').split('?')[0], c.item_count, c.total_price].concat(c.items.map(function (i) { return i.variant_id + ':' + i.quantity; })).join('|');
  }
  var syncing = false, syncAgain = false;
  function syncCart(force) {
    if (syncing) { syncAgain = true; return Promise.resolve(); }
    syncing = true;
    return getEndpoint().then(function (endpoint) {
      var cart = RP.getCart();
      if (!endpoint || !cart || !cart.token) return;
      var sig = cartSignature(cart);
      if (!force && sig === store('retnerCartSig')) return;
      return post('/track', { event: 'cart', endpoint: endpoint, storeDomain: window.location.hostname, cart: cart }).then(function (res) {
        if (res && res.ok) store('retnerCartSig', sig);
      });
    }).catch(function () {}).then(function () {
      syncing = false;
      if (syncAgain) { syncAgain = false; syncCart(false); }
    });
  }
  var cartTimer = null;
  function scheduleCartSync() { clearTimeout(cartTimer); cartTimer = setTimeout(function () { syncCart(false); }, 800); }

  function productHandle() { var m = window.location.pathname.match(/\/products\/([^\/?#]+)/); return m ? decodeURIComponent(m[1]) : null; }
  function trackProductView() {
    var p = RP.getProduct(productHandle());
    if (!p || !p.id) return;
    var key = 'retnerPV:' + (p.handle || p.id);
    try { if (window.sessionStorage.getItem(key)) return; } catch (e) {}
    getEndpoint().then(function (endpoint) {
      if (!endpoint) return;
      return post('/track', {
        event: 'product_view', endpoint: endpoint, storeDomain: window.location.hostname,
        product: { id: p.id, title: p.title, url: p.url || (p.handle ? '/products/' + p.handle : ''), image: p.featured_image || '', price: p.price, variant_id: p.variants && p.variants[0] ? p.variants[0].id : null }
      }).then(function (res) { if (res && res.ok) { try { window.sessionStorage.setItem(key, '1'); } catch (e) {} } });
    }).catch(function () {});
  }
  function trackVisit() {
    var last = Number(store('retnerLastVisit') || 0);
    if (Date.now() - last < VISIT_EVERY_MS) return;
    getEndpoint().then(function (endpoint) {
      if (!endpoint) return;
      return post('/track', { event: 'visit', endpoint: endpoint, storeDomain: window.location.hostname }).then(function (res) { if (res && res.ok) store('retnerLastVisit', String(Date.now())); });
    }).catch(function () {});
  }
  function identifyCustomer() {
    var cid = RP.customerId();
    if (!cid) return;
    var key = 'retnerIdentified:' + cid, today = new Date().toISOString().slice(0, 10);
    try { if (localStorage.getItem(key) === today) return; } catch (e) {}
    getEndpoint().then(function (endpoint) {
      if (!endpoint) return;
      return post('/identify', { endpoint: endpoint, customerId: cid }).then(function () { try { localStorage.setItem(key, today); } catch (e) {} });
    });
  }

  // ----------------------------------------------------------- subscribe
  async function subscribeToPushNotifications() {
    try {
      if (typeof Notification === 'undefined' || !('serviceWorker' in navigator)) return { success: false, message: 'Notifications not supported' };
      var permission = await Notification.requestPermission();
      if (permission !== 'granted') throw new Error('Permission blocked by user');
      var registration = await navigator.serviceWorker.register(SW_PATH, { scope: SW_SCOPE });
      var worker = registration.installing || registration.waiting || registration.active;
      if (worker && worker.state !== 'activated') {
        await new Promise(function (resolve) {
          worker.addEventListener('statechange', function listener() { if (worker.state === 'activated') { worker.removeEventListener('statechange', listener); resolve(); } });
        });
      }
      var subscription = await registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: VAPID_PUBLIC_KEY });
      var json = subscription.toJSON();
      var response = await nativeFetch(RP.url('/subscribe'), RP.postInit({
        endpoint: json.endpoint, expirationTime: json.expirationTime, keys: json.keys,
        storeId: window.location.hostname.split('.')[0], storeName: RP.storeName(), storeDomain: window.location.hostname,
        cartToken: RP.cartToken(), customerId: RP.customerId()
      }));
      if (!response.ok) throw new Error('Server Error ' + response.status);
      store('retnerEndpoint', json.endpoint);
      store('pushNotificationSubscribed', 'true');
      store('retnerCartSig', null);
      syncCart(true);
      trackProductView();
      identifyCustomer();
      return { success: true };
    } catch (error) {
      var denied = typeof Notification !== 'undefined' && Notification.permission === 'denied';
      if (denied || /blocked|denied/i.test(error.message)) return { success: false, message: 'Permission denied', denied: true };
      console.error('[Retner] Subscription failed:', error.message);
      return { success: false, message: error.message };
    }
  }
  function isSubscribed() { return Promise.resolve(store('pushNotificationSubscribed') === 'true'); }

  window.PushNotifications = { subscribe: subscribeToPushNotifications, isSubscribed: isSubscribed, endpoint: getEndpoint, linkCart: function () { return syncCart(true); } };

  // ------------------------------------------------------------- public API
  var lastPath = window.location.pathname;
  window.RetnerPush = {
    __loaded: true,
    version: '__RETNER_EMBED_VERSION__',
    // Hydrogen: pass the Storefront API cart object (or a /cart.js-shaped one) whenever it changes.
    setCart: function (cart) { RP._cart = fromStorefrontCart(cart); scheduleCartSync(); },
    // Hydrogen: pass the Storefront API product on product pages (null elsewhere).
    setProduct: function (product) { RP._product = fromStorefrontProduct(product); if (RP._product) trackProductView(); },
    // Logged-in customer id ("gid://shopify/Customer/123" or "123").
    identify: function (customerId) { var id = customerId == null ? null : numericId(customerId) || String(customerId); RP._customerId = id; if (id) identifyCustomer(); },
    // Call on every client-side navigation.
    page: function () {
      if (window.location.pathname === lastPath) return;
      lastPath = window.location.pathname;
      trackProductView();
      if (window.__retnerOnPage) window.__retnerOnPage();
    },
    subscribe: subscribeToPushNotifications,
    isSubscribed: isSubscribed,
    endpoint: getEndpoint,
    linkCart: function () { return syncCart(true); }
  };

  // ---------------------------------------------------------------- mount
  // Click handlers live here instead of onclick="…" attributes: Hydrogen's
  // Content-Security-Policy (script nonce) blocks inline handlers.
  var CLICKS = {
    'handleRetnerAllow()': function () { window.handleRetnerAllow(); },
    'handleRetnerClose()': function () { window.handleRetnerClose(); },
    'handleRetnerLeadClose()': function () { window.handleRetnerLeadClose(); },
    'handleRetnerLeadSubmit()': function () { window.handleRetnerLeadSubmit(); },
    'window.__retnerHideLead && window.__retnerHideLead()': function () { if (window.__retnerHideLead) window.__retnerHideLead(); },
    'window.__retnerHidePopup && window.__retnerHidePopup()': function () { if (window.__retnerHidePopup) window.__retnerHidePopup(); }
  };
  function onRootClick(e) {
    var t = e.target;
    while (t && t.getAttribute && !t.getAttribute('data-rp-click')) t = t.parentNode;
    if (!t || !t.getAttribute) return;
    var fn = CLICKS[t.getAttribute('data-rp-click')];
    if (fn) { e.preventDefault(); fn(); }
  }
  function mount() {
    if (document.getElementById('retnerPushRoot') || !document.body) return;
    var st = document.createElement('style'); st.id = 'retnerPushStyle'; st.textContent = CSS; document.head.appendChild(st);
    var box = document.createElement('div'); box.innerHTML = MARKUP;
    while (box.firstChild) document.body.appendChild(box.firstChild);
    var root = document.getElementById('retnerPushRoot');
    if (root) root.addEventListener('click', onRootClick);
    var imgs = document.querySelectorAll('#retnerPushRoot img[data-rp-fallback]');
    for (var i = 0; i < imgs.length; i++) (function (img) { img.addEventListener('error', function () { var f = img.getAttribute('data-rp-fallback'); if (f && img.src !== f) img.src = f; }); })(imgs[i]);
    RP.setStoreName(RP._storeName);
  }
  function start() {
    mount();
    getEndpoint().then(function (endpoint) {
      if (!endpoint) return;
      trackVisit(); syncCart(false); trackProductView(); identifyCustomer();
    });
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start);
  else start();
