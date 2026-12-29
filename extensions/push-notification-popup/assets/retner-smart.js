/* Retner Smart popups: one small popup for what holds this shopper back, shown the
 * moment their behaviour points to it. Loaded by popup.liquid only on stores that
 * switched it on (config.popup.smart, built by smart-popups.js on the backend).
 *
 * It listens to the events retner-events.js already sends (document event
 * "retner:event"), keeps a score per concern for the visit, and opens that
 * concern's popup when the score is high enough:
 *   pincode checked        -> delivery        coupon tried / failed -> discount
 *   reviews read           -> trust           sold out seen         -> stock
 *   leaving with a cart    -> cart_exit       … (POINTS below)
 * and to what the visit adds up to: what was searched, which store pages were opened,
 * products gone back to, how long a part of the product page was read, what went in and
 * out of the cart (the same behaviour personas.js reads on the server).
 * Leaving without a cart opens the popup of the strongest concern seen so far.
 *
 * Rules that keep it quiet: nothing without analytics consent, never in checkout,
 * never over another Retner popup, one per page, `max_per_visit` per visit, and a
 * closed popup stays away for `later_days`. A shopper whose number is already
 * known gets the answer without the number field.
 *
 * The number goes to /apps/push/lead with `smart: <concern>`; what message follows
 * is decided by the platform that receives the lead (Retner), not here.
 */
(function () {
    'use strict';
    if (window.__retnerSmartLoaded) return;
    window.__retnerSmartLoaded = true;

    var THRESHOLD = 3;                    // points before a concern's popup opens
    var SHOW_DELAY = 1200;                // let the shopper's own click finish first
    var RETURN_DELAY = 4000;              // a returning visitor's popup, after the page settled
    var MEMORY_DAYS = 30;
    var S_KEY = 'retnerSmartVisit', L_KEY = 'retnerSmartMem';
    var ORDER = ['cart_exit', 'stock', 'discount', 'delivery', 'trust', 'returns', 'size', 'option', 'payment', 'not_found', 'info', 'help', 'compare', 'bulk'];
    // Popups that only ask for a number: no use once the number is known.
    var ASK_ONLY = { discount: 1, stock: 1, cart_exit: 1, size: 1, option: 1, help: 1, not_found: 1, bulk: 1, info: 1 };
    var POINTS = {
        coupon_tried: [['discount', 3]], coupon_failed: [['discount', 4]], offers_opened: [['discount', 2]], cart_emptied: [['discount', 2]],
        pincode_checked: [['delivery', 3]], pincode_unserviceable: [['delivery', 4]], shipping_info_opened: [['delivery', 3]],
        reviews_read: [['trust', 3]], review_interaction: [['trust', 1]], social_checked: [['trust', 2]],
        returns_info_opened: [['returns', 3]], size_chart_opened: [['size', 3]], payment_info_opened: [['payment', 3]],
        sold_out_seen: [['stock', 3]], notify_me_clicked: [['stock', 4]],
        search_no_results: [['not_found', 3]], compare_used: [['compare', 3]], quantity_raised: [['bulk', 3]],
        rage_click: [['help', 2]], dead_click: [['help', 2]]
    };
    // The rest follows personas.js on the server, which reads the same behaviour afterwards, so a visitor the
    // Personas page calls "worried about delivery" has also been offered the delivery popup. The lists are a
    // little narrower here: a popup in front of the shopper needs a clearer sign than a label in a report.
    // What a store search is about.
    var WORDS = [
        ['discount', /\b(coupons?|promo|discounts?|offers?|sale|deals?|code|voucher|cashback|cheap(est)?|sasta|clearance|bogo|free gift|lowest price)\b/],
        ['delivery', /\b(shipping|deliver(y|ed|s)?|pin ?code|courier|dispatch(ed)?|shipment|how many days|kab tak|kitne din)\b/],
        ['returns', /\b(returns?|refunds?|exchange|replace(ment)?|cancel(lation)?|warranty|guarantee|money ?back)\b/],
        ['trust', /\b(original|genuine|fake|authentic(ity)?|legit|certified|certificates?|certification|fssai|lab (report|test|tested)|reviews?|testimonials?|asli|nakli)\b/],
        ['payment', /\b(cod|cash on delivery|emi|pay ?later|upi|payment|net ?banking)\b/],
        ['size', /\b(size ?(chart|guide)|sizing|fit guide|measurements?)\b/],
        ['help', /\b(customer care|contact|helpline|support|complaint|whatsapp number|phone number)\b/],
        ['stock', /\b(restock(ed|ing)?|back in stock|out of stock|in stock|sold out|notify me)\b/],
        ['bulk', /\b(bulk|wholesale|b2b|distributor|dealer(ship)?|franchise|corporate)\b/],
        ['compare', /\b(vs|versus|compare|comparison|difference)\b/]
    ];
    var QUESTION = /\b(how|what|which|why|when|kya|kaise|kaun|kitna|is it|does it|can i|side effects?|benefits?|uses?|dosage|ingredients?|safe)\b/;
    // What a store page (/pages/…, /policies/…) is about, by its address: [concern, words, points].
    var PAGES = [
        ['delivery', /(shipping|delivery|dispatch)/, 3], ['returns', /(refund|return|exchange|cancell|warranty|guarantee)/, 3],
        ['payment', /(payment|cash-on-delivery|(^|-)(cod|emi)(-|$))/, 3], ['size', /(size-?chart|size-?guide|sizing|fit-?guide|measurement)/, 3],
        ['help', /(contact|support|help|customer-care|complaint)/, 3], ['bulk', /(bulk|wholesale|b2b|distributor|dealer|franchise|corporate)/, 3],
        ['discount', /(offer|coupon|discount|cashback|(^|-)(deals?|sales?)(-|$))/, 3], ['info', /(faq|frequently|questions|how-to|how-it-works)/, 2],
        ['trust', /(about|our-story|who-we-are|why-|certif|lab-?report|authentic|genuine|testimonial|review|founder)/, 2]
    ];
    var OFFER_LIST = /(offer|coupon|discount|cashback|clearance|bogo|(^|-)(deals?|sales?|under|below|combo)(-|$))/;
    var BULK_LIST = /(bulk|wholesale|b2b)/;
    var DEAL_SOURCE = /(coupon|deal|cashback|grabon|cashkaro|desidime|couponzguru|freekaamaal|pricee|smartprix|mysmartprice)/;
    // Parts of a product page that are product information (retner-events.js times them).
    var INFO_PARTS = ['ingredients', 'how_to_use', 'specs', 'description', 'faq', 'benefits', 'materials', 'nutrition', 'compatibility', 'dimensions'];
    var LEAVING = { exit_intent: 1, scrolled_up_fast: 1, went_idle: 1, checkout_returned: 1 };
    var CC = { IN: '+91', US: '+1', GB: '+44', AE: '+971', SA: '+966', SG: '+65', AU: '+61', CA: '+1', DE: '+49', FR: '+33', NP: '+977', BD: '+880', LK: '+94', MY: '+60' };

    var cfg = null, host = null, root = null, open = null, shownThisPage = false, pending = null, tabReturns = 0;

    // ------------------------------------------------------------ storage
    function read(store, key) { try { return JSON.parse(store.getItem(key) || 'null'); } catch (e) { return null; } }
    function write(store, key, v) { try { store.setItem(key, JSON.stringify(v)); } catch (e) {} }
    function visit() { var v = null; try { v = read(sessionStorage, S_KEY); } catch (e) {} return v && typeof v === 'object' ? v : null; }
    function mem() { var m = null; try { m = read(localStorage, L_KEY); } catch (e) {} return m && typeof m === 'object' ? m : {}; }
    function saveVisit(v) { try { write(sessionStorage, S_KEY, v); } catch (e) {} }
    function saveMem(m) { try { write(localStorage, L_KEY, m); } catch (e) {} }
    function ls(key) { try { return localStorage.getItem(key); } catch (e) { return null; } }

    // ------------------------------------------------------------ gates
    function events() { return window.RetnerEvents || null; }
    function vid() { try { return events() ? events().vid() : null; } catch (e) { return null; } }
    function cartCount() { try { var c = events() && events().cart && events().cart(); return c ? Number(c.item_count) || 0 : 0; } catch (e) { return 0; } }
    function numberKnown() { return !!(ls('retnerLeadCaptured') || ls('retner_pass')); }
    function blockedPage() {
        var p = location.pathname;
        if (/\/(checkouts?|password|challenge)(\/|$)/.test(p)) return true;
        try { if (window.Shopify && window.Shopify.designMode) return true; } catch (e) {}
        return false;
    }
    function otherPopupOpen() {
        try {
            if (document.querySelector('#retnerPushPopup.active, #retnerLeadPopup.active, #retnerGlass.active, [data-retner-pass-modal]')) return true;
        } catch (e) {}
        return false;
    }
    function closedRecently(concern) {
        var at = (mem().closed || {})[concern];
        return !!(at && cfg.later_days > 0 && (Date.now() - at) / 86400000 < cfg.later_days);
    }
    function mayShow(concern) {
        var rule = cfg && cfg.rules && cfg.rules[concern];
        if (!rule || open || shownThisPage || blockedPage() || !vid() || otherPopupOpen()) return false;
        var v = visit() || {};
        if ((v.shown || []).length >= (cfg.max_per_visit || 2)) return false;
        if ((v.shown || []).indexOf(concern) !== -1 || closedRecently(concern)) return false;
        // With the number known the popup is only its answer: skip it when there is none.
        if (numberKnown() && (ASK_ONLY[concern] || (rule.ask && !(rule.a.lines && rule.a.lines.length)))) return false;
        return true;
    }

    // ------------------------------------------------------------ scoring
    function state() { var v = visit() || {}; v.scores = v.scores || {}; v.shown = v.shown || []; return v; }
    // Behaviour that counts a set number of times in a visit, however often it repeats.
    function upTo(key, n) { var v = state(); v.once = v.once || {}; if ((v.once[key] || 0) >= n) return false; v.once[key] = (v.once[key] || 0) + 1; saveVisit(v); return true; }
    function once(key) { return upTo(key, 1); }
    function inCart(id) { var it = id ? (state().items || {})[String(id)] : null; return !!(it && it.v && it.v.length); }
    function add(concern, pts, trigger) {
        if (!cfg || !cfg.rules || !cfg.rules[concern] || !(pts > 0)) return;
        var v = state();
        v.scores[concern] = Math.min(12, (v.scores[concern] || 0) + pts);
        saveVisit(v);
        var m = mem(); m.scores = v.scores; m.at = Date.now(); saveMem(m);
        if (v.scores[concern] >= THRESHOLD) plan(concern, trigger, SHOW_DELAY);
    }
    function top(min) {
        var v = visit() || {}, scores = v.scores || {}, best = null;
        ORDER.forEach(function (c) { if ((scores[c] || 0) >= min && (!best || scores[c] > scores[best]) && mayShow(c)) best = c; });
        return best;
    }
    // One popup is planned at a time; a stronger moment (leaving) replaces a waiting one.
    function plan(concern, trigger, delay) {
        if (!mayShow(concern)) return;
        if (pending) { if (delay > 0) return; clearTimeout(pending.t); pending = null; }
        if (!delay) return show(concern, trigger);
        pending = { c: concern, t: setTimeout(function () { pending = null; if (mayShow(concern)) show(concern, trigger); }, delay) };
    }
    function onLeaving(kind) {
        if (cartCount() > 0 && mayShow('cart_exit')) return plan('cart_exit', kind, 0);
        var c = top(2);
        if (c) plan(c, kind, 0);
    }
    function onSignal(p) {
        var kind = String(p.kind || '');
        if (LEAVING[kind]) return onLeaving(kind);
        // Product information counts only while the product is not in the cart: after that they have decided.
        var undecided = !inCart(p.product_id);
        if (kind === 'text_copied') {
            if (p.what === 'code') add('discount', 2, kind);
            else if (p.what === 'price') { add('compare', 2, kind); add('discount', 1, kind); }
            else if (p.what === 'title') add('compare', 2, kind);
            else if (undecided) add('info', 1, kind);
            return;
        }
        if (kind === 'info_opened') { if (p.topic === 'certification') add('trust', 3, kind); else if (undecided) add('info', 1, kind); return; }
        if (kind === 'gallery_browsed' || kind === 'video_played') { if (undecided) add('info', 1, kind); return; }
        if (kind === 'variant_switched') {
            var n = Number(p.count) || 0, size = /size|fit|waist|length/i.test(String(p.option || ''));
            if (size && n >= 3) add('size', 3, kind); else if (!size && n >= 5) add('option', 3, kind);
            return;
        }
        if (kind === 'contact_tapped') { if (p.via === 'phone' || p.via === 'email') add('help', 3, kind); return; }
        (POINTS[kind] || []).forEach(function (x) { add(x[0], x[1], kind); });
    }
    // A store search: what it was about, and a second search with no product opened in between.
    function onSearch(p) {
        var q = String(p.query || '').toLowerCase().replace(/[-_+/]+/g, ' ').replace(/\s+/g, ' ').trim();
        if (!q) return;
        var v = state(), again = v.sq !== q;
        if (again) { v.srch = (v.srch || 0) + 1; v.sq = q.slice(0, 60); saveVisit(v); }
        if (!again) return;
        WORDS.forEach(function (w) { if (w[1].test(q)) add(w[0], 3, 'searched'); });
        if (QUESTION.test(q)) add('info', 3, 'searched');
        if (v.srch === 2) add('not_found', 3, 'searched_again');
    }
    // Products in the order they were opened: going back to an earlier one, or opening many, is comparing.
    function onProduct(p) {
        var id = String(p.product_id || '');
        if (!id) return;
        var v = state(), seq = v.seq || [], n = seq.length;
        v.srch = 0; v.sq = '';
        if (seq[n - 1] === id) return saveVisit(v);   // a reload or another option of the same product
        var back = seq.slice(Math.max(0, n - 6), Math.max(0, n - 1)).indexOf(id) !== -1;
        seq.push(id); if (seq.length > 8) seq.shift();
        var seen = v.seen || [], bf = v.bf || [], isNew = seen.indexOf(id) === -1, firstBack = back && bf.indexOf(id) === -1 && bf.length < 4;
        if (isNew && seen.length < 12) seen.push(id);
        if (firstBack) bf.push(id);
        v.seq = seq; v.seen = seen; v.bf = bf;
        saveVisit(v);
        if (firstBack) add('compare', bf.length === 1 ? 3 : bf.length === 2 ? 1 : 0, 'back_and_forth');
        if (isNew && seen.length === 4) add('compare', 2, 'many_products');
        if (isNew && seen.length === 7) add('compare', 1, 'many_products');
        // A third look at the same product, still not in the cart.
        if (seq.filter(function (x) { return x === id; }).length >= 3 && !inCart(id) && once('again:' + id)) add('info', 2, 'viewed_again');
    }
    function readSort() {
        var q = location.search || '', did = false;
        if (/sort_by=price-ascending/.test(q) && once('sort')) { add('discount', 3, 'sorted_by_price'); did = true; }
        if (/filter\.v\.price/.test(q) && once('filter')) { add('discount', 2, 'filtered_by_price'); did = true; }
        if (did && once('pricelist')) add('compare', 1, 'sorted_by_price');
    }
    function onCollection(p) {
        var hdl = String(p.handle || '').toLowerCase();
        if (OFFER_LIST.test(hdl) && upTo('offerlist', 2)) add('discount', 2, 'offer_collection');
        if (BULK_LIST.test(hdl) && once('bulklist')) add('bulk', 2, 'bulk_collection');
    }
    // The cart as this visit built it: [product] -> { v: options in the cart, q: quantity per option, r: was removed }.
    function onCartAdd(p) {
        var id = String(p.product_id || ''), vr = String(p.variant_id || id), q = Math.max(1, Number(p.quantity) || 1);
        var v = state(), items = v.items || {}, it = items[id], second = false, readd = false, line = q;
        if (id) {
            if (!it && Object.keys(items).length < 12) it = items[id] = { v: [], q: {}, r: 0 };
            if (it) {
                if (it.v.indexOf(vr) === -1) { it.v.push(vr); second = it.v.length === 2; }
                it.q[vr] = line = (it.q[vr] || 0) + q;
                readd = !!it.r; it.r = 0;
            }
            v.items = items; saveVisit(v);
        }
        if (line >= 4 && once('qty')) add('bulk', 3, 'large_quantity');
        if (Number(p.item_count) >= 6 && once('items')) add('bulk', 3, 'large_cart');
        if (second && once('two:' + id)) add('option', 2, 'two_options_in_cart');
        if (readd && once('readd:' + id)) add('option', 2, 'added_again');
    }
    function onCartRemove(p) {
        var id = String(p.product_id || ''), vr = String(p.variant_id || id), v = state(), it = (v.items || {})[id];
        if (it) {
            it.q[vr] = Math.max(0, (it.q[vr] || 0) - Math.max(1, Number(p.quantity) || 1));
            if (!it.q[vr]) { it.v = it.v.filter(function (x) { return x !== vr; }); it.r = 1; }
            saveVisit(v);
        }
        // Took something out and kept the rest: bringing the total down.
        if (Number(p.item_count) > 0 && once('trim')) add('discount', 2, 'cart_trimmed');
    }
    // A checkout that opens over the store's page (GoKwik, Shopflo, …) was closed: at which step says why.
    function onCheckoutClosed(p) {
        if (p.step === 'payment') add('payment', 3, 'checkout_closed');
        else if (p.step === 'address') add('delivery', 3, 'checkout_closed');
        if (!pending && !open) onLeaving('checkout_closed');
    }
    function onEvent(e) {
        var d = e && e.detail;
        if (!d || !cfg) return;
        var p = d.props || {};
        if (d.type === 'signal') return onSignal(p);
        if (d.type === 'searched') return onSearch(p);
        if (d.type === 'product_viewed') return onProduct(p);
        if (d.type === 'collection_viewed') return onCollection(p);
        if (d.type === 'added_to_cart') return onCartAdd(p);
        if (d.type === 'removed_from_cart') return onCartRemove(p);
        if (d.type === 'checkout_closed') return onCheckoutClosed(p);
        if (d.type === 'cart_viewed') {
            var v = state();
            v.carts = (v.carts || 0) + 1; saveVisit(v);
            if (v.carts === 3) add('discount', 3, 'cart_viewed');
        }
    }
    // What the address alone says: a page that does not exist, a policy, the contact page, the FAQs.
    // A page counts once in a visit.
    function readPage() {
        var p = location.pathname.toLowerCase().replace(/^\/[a-z]{2}(-[a-z]{2})?(?=\/)/, ''), type = '';
        try { type = String((window.ShopifyAnalytics.meta.page || {}).pageType || '').toLowerCase(); } catch (e) {}
        if (type === '404' || /\b404\b/.test(document.title)) return add('not_found', 3, 'page');
        readSort();
        var m = /^\/(?:pages|policies)\/([^/?#]+)/.exec(p);
        if (!m) return;
        var v = state(), pg = v.pg || [];
        if (pg.indexOf(m[1]) !== -1) return;
        if (pg.length < 12) pg.push(m[1]);
        v.pg = pg; saveVisit(v);
        PAGES.forEach(function (x) {
            if (!x[1].test(m[1])) return;
            if (x[0] === 'trust') { if (upTo('trustpage', 2)) add('trust', 2, 'page'); } else add(x[0], x[2], 'page');
        });
    }
    // Where the visit came from: a coupon or deals site.
    function readSource() {
        var t = String(document.referrer || '').replace(/^https?:\/\//, '').split('/')[0];
        if (t === location.hostname) t = '';
        try { var q = new URLSearchParams(location.search); t += ' ' + [q.get('utm_source'), q.get('utm_medium'), q.get('utm_campaign')].join(' '); } catch (e) {}
        if (DEAL_SOURCE.test(t.toLowerCase())) add('discount', 3, 'deal_site');
    }
    // How long the parts of a product page were read (retner-events.js keeps the time). Each counts once a page.
    function watchReading() {
        var E = events(), done = {};
        if (!E || typeof E.engaged !== 'function') return;
        var give = function (key, concern, pts, trigger) { if (done[key]) return; done[key] = 1; add(concern, pts, trigger); };
        setInterval(function () {
            if (document.hidden || open) return;
            var g = null;
            try { g = E.engaged(); } catch (e) {}
            if (!g || g.page_type !== 'product') return;
            var s = g.sections || {};
            if (s.shipping >= 4000) give('ship', 'delivery', 2, 'read_delivery');
            if (s.returns >= 4000) give('ret', 'returns', 2, 'read_returns');
            if (s.size >= 4000) give('size', 'size', 2, 'read_size');
            if (s.offers >= 4000) give('off', 'discount', 2, 'read_offers');
            if (inCart(g.product_id)) return;
            INFO_PARTS.forEach(function (k) { if (s[k] >= 15000) give('a' + k, 'info', 1, 'read_details'); if (s[k] >= 45000) give('b' + k, 'info', 1, 'read_details'); });
            if (g.active_ms >= 90000) give('long', 'info', 2, 'long_look');
        }, 5000);
    }
    // A visitor who showed a concern last time and never saw its popup gets it on the first page now.
    function welcomeBack() {
        if (visit()) return;
        saveVisit({ scores: {}, shown: [], carts: 0 });
        var m = mem();
        if (!m.scores || !m.at || (Date.now() - m.at) / 86400000 > MEMORY_DAYS) return;
        var best = null;
        ORDER.forEach(function (c) {
            var seen = (m.seen || {})[c];
            if (c === 'cart_exit' || (m.scores[c] || 0) < THRESHOLD || (seen && (Date.now() - seen) / 86400000 < Math.max(1, cfg.later_days))) return;
            if (!best || m.scores[c] > m.scores[best]) best = c;
        });
        if (best) plan(best, 'returning', RETURN_DELAY);
    }

    // ------------------------------------------------------------ the popup
    var CSS = ':host{all:initial}*{box-sizing:border-box}' +
        '.card{position:fixed;z-index:2147482000;right:20px;bottom:20px;width:360px;max-width:calc(100vw - 24px);background:#fff;color:#111827;border-radius:20px;padding:22px 20px 14px;--t:#f3f4f6;--px:20px;max-height:calc(100vh - 32px);overflow-y:auto;overscroll-behavior:contain;' +
        'box-shadow:0 18px 48px rgba(0,0,0,.22),0 0 0 1px rgba(17,24,39,.06);font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,Helvetica,Arial,sans-serif;font-size:14px;line-height:1.45;text-align:left;animation:in .28s cubic-bezier(.2,.9,.3,1.05)}' +
        '@supports (background:color-mix(in srgb,red 10%,white)){.card{--t:color-mix(in srgb,var(--a) 11%,#fff)}}' +
        '.store .card{font-family:inherit}.grab{display:none}' +
        '@keyframes in{from{transform:translateY(16px);opacity:0}to{transform:none;opacity:1}}@media (prefers-reduced-motion:reduce){.card{animation:none}}' +
        '@media (max-width:640px){.card{left:0;right:0;bottom:0;width:auto;max-width:none;border-radius:20px 20px 0 0;--px:18px;max-height:88vh;padding:22px 18px calc(14px + env(safe-area-inset-bottom,0px))}' +
        '.grab{display:block;position:absolute;top:8px;left:50%;width:36px;height:4px;margin-left:-18px;border-radius:2px;background:#e5e7eb}}' +
        '.pics{position:relative;margin:-22px calc(-1 * var(--px)) 16px;border-radius:20px 20px 0 0;overflow:hidden;background:#f3f4f6}' +
        '.strip{display:flex;overflow-x:auto;scroll-snap-type:x mandatory;scrollbar-width:none;-webkit-overflow-scrolling:touch}.strip::-webkit-scrollbar{display:none}' +
        '.strip img{flex:0 0 100%;width:100%;height:180px;object-fit:cover;scroll-snap-align:center;display:block;-webkit-user-drag:none}@supports (aspect-ratio:1){.strip img{height:auto;aspect-ratio:16/9}}.pics.fit img{object-fit:contain}' +
        '.dots{position:absolute;left:0;right:0;bottom:8px;display:flex;justify-content:center;gap:5px;pointer-events:none}.dots i{width:6px;height:6px;border-radius:3px;background:rgba(255,255,255,.65);box-shadow:0 0 0 1px rgba(0,0,0,.1);transition:width .2s}.dots i.on{width:14px;background:#fff}' +
        '.nav{position:absolute;top:50%;margin-top:-15px;width:30px;height:30px;border:0;border-radius:50%;background:rgba(255,255,255,.94);color:#111827;box-shadow:0 1px 4px rgba(0,0,0,.22);cursor:pointer;display:none;align-items:center;justify-content:center;font-size:18px;line-height:1;padding:0}.nav.p{left:8px}.nav.n{right:8px}' +
        '@media (hover:hover){.pics:hover .nav{display:flex}}.nav:focus-visible{display:flex;outline:2px solid var(--a);outline-offset:2px}' +
        '.haspic .x{background:rgba(255,255,255,.94);box-shadow:0 1px 4px rgba(0,0,0,.22);z-index:1}.haspic .x:hover{background:#fff}.haspic .grab{background:rgba(255,255,255,.9);z-index:1}.haspic .hd{margin-right:0}' +
        '.hd{display:flex;gap:12px;align-items:center;margin:0 36px 12px 0}.ic{width:40px;height:40px;border-radius:12px;display:flex;align-items:center;justify-content:center;flex:none;background:var(--t);color:var(--a)}.ic svg{display:block}' +
        'h3{margin:0;min-width:0;font-size:18px;line-height:1.22;font-weight:700;letter-spacing:-.01em;color:inherit;overflow-wrap:anywhere}' +
        'ul{list-style:none;margin:0 0 4px;padding:0;display:grid;gap:7px;color:#374151}li{position:relative;padding-left:26px;overflow-wrap:anywhere}' +
        'li::before{content:"";position:absolute;left:0;top:2px;width:17px;height:17px;border-radius:50%;background:var(--t)}' +
        'li::after{content:"";position:absolute;left:5px;top:7px;width:7px;height:4px;border-left:1.8px solid var(--a);border-bottom:1.8px solid var(--a);transform:rotate(-45deg)}' +
        'li.plain{padding:9px 12px;border-left:3px solid var(--a);border-radius:0 10px 10px 0;background:#f9fafb;font-style:italic}li.plain::before,li.plain::after{display:none}' +
        '.x{position:absolute;top:14px;right:12px;width:32px;height:32px;border:0;border-radius:50%;background:#f3f4f6;color:#374151;font-size:20px;line-height:1;cursor:pointer;display:flex;align-items:center;justify-content:center;padding:0}.x:hover{background:#e5e7eb}' +
        '.fl{display:block;margin:14px 0 6px;font-size:12.5px;font-weight:600;color:#374151}' +
        '.row{display:flex;margin-top:14px;border:1.5px solid #d1d5db;border-radius:12px;overflow:hidden;background:#fff}.fl+.row{margin-top:0}.row.bad{border-color:#b91c1c}' +
        '.cc{display:flex;align-items:center;padding:0 11px;background:#f9fafb;border-right:1px solid #e5e7eb;color:#111827;font-weight:600;font-size:14px}' +
        'input[type=tel]{flex:1;min-width:0;border:0;outline:0;padding:11px 12px;font:inherit;font-size:16px;color:#111827;background:#fff}' +
        '.row:focus-within{border-color:var(--a);box-shadow:0 0 0 3px rgba(17,24,39,.08)}' +
        '.ok{display:flex;gap:8px;align-items:flex-start;margin-top:10px;font-size:12.5px;line-height:1.4;color:#4b5563;cursor:pointer}.ok input{margin:2px 0 0;width:16px;height:16px;flex:none;accent-color:var(--a)}' +
        '.err{margin:8px 0 0;font-size:12.5px;color:#b91c1c;display:none}.err.on{display:block}' +
        '.go{display:block;width:100%;margin-top:14px;border:0;border-radius:12px;padding:13px 14px;background:var(--a);color:var(--on);font:inherit;font-size:15px;font-weight:700;cursor:pointer}.go:disabled{opacity:.6;cursor:default}' +
        '.no{display:block;width:100%;margin-top:4px;border:0;background:none;color:#6b7280;font:inherit;font-size:13px;padding:9px 8px 5px;cursor:pointer}' +
        '.x:focus-visible,.go:focus-visible,.no:focus-visible{outline:2px solid var(--a);outline-offset:2px}' +
        '.code{margin:10px 0 0;padding:11px;border:1.5px dashed #9ca3af;border-radius:12px;background:#f9fafb;text-align:center;font-weight:700;font-size:17px;letter-spacing:.06em}' +
        '.by{display:flex;gap:5px;align-items:center;justify-content:center;margin:6px 0 0;font-size:11px;color:#9ca3af}p{margin:0 0 4px;color:#374151}' +
        // on phones the picture is a little shorter, so the sheet stays low
        '@media (max-width:640px){.strip img{height:170px}}@supports (aspect-ratio:1){@media (max-width:640px){.strip img{height:auto;aspect-ratio:2/1}}}';

    // One icon per concern, drawn as SVG nodes (no HTML strings). The dashboard preview draws the same ones.
    var P = function (d) { return ['path', { d: d }]; }, O = function (x, y, r) { return ['circle', { cx: x, cy: y, r: r }]; };
    var ICONS = {
        discount: [P('M20.6 13.4l-7.2 7.2a2 2 0 0 1-2.8 0L3 13V3h10l7.6 7.6a2 2 0 0 1 0 2.8z'), O(7.5, 7.5, 1.3)],
        delivery: [P('M1.5 5h12v11h-12z'), P('M13.5 9h4.2l3.8 3.6V16h-8z'), O(6, 18, 2), O(17.5, 18, 2)],
        trust: [P('M12 2.5l8 3v6c0 5-3.4 8.6-8 10-4.6-1.4-8-5-8-10v-6z'), P('M8.8 12l2.2 2.2 4.2-4.4')],
        stock: [P('M18 8.5a6 6 0 0 0-12 0c0 6.5-2.5 8.5-2.5 8.5h17S18 15 18 8.5z'), P('M10.3 20.5a2 2 0 0 0 3.4 0')],
        cart_exit: [P('M6 2.5L3 6.5v13a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-13l-3-4z'), P('M3 6.5h18'), P('M16 10.5a4 4 0 0 1-8 0')],
        returns: [P('M3.5 12a8.5 8.5 0 1 0 2.6-6.1L3.5 8.5'), P('M3.5 3.5v5h5')],
        size: [P('M2.5 16L16 2.5l5.5 5.5L8 21.5z'), P('M7.5 11l2 2M10.5 8l2 2M13.5 5l2 2')],
        option: [P('M12 2.5l9.5 5-9.5 5-9.5-5z'), P('M2.5 12l9.5 5 9.5-5'), P('M2.5 16.5l9.5 5 9.5-5')],
        payment: [['rect', { x: 2, y: 5, width: 20, height: 14, rx: 2.5 }], P('M2 10h20M6 15h4')],
        help: [P('M21 11.5a8.4 8.4 0 0 1-12.6 7.3L3 21l2.2-5.2A8.5 8.5 0 1 1 21 11.5z')],
        not_found: [O(11, 11, 7), P('M21 21l-4.5-4.5')],
        compare: [P('M12 2.5l2.9 6 6.6.9-4.8 4.6 1.2 6.5L12 17.4l-5.9 3.1 1.2-6.5L2.5 9.4l6.6-.9z')],
        bulk: [P('M21 8v8a2 2 0 0 1-1 1.7l-7 4a2 2 0 0 1-2 0l-7-4A2 2 0 0 1 3 16V8a2 2 0 0 1 1-1.7l7-4a2 2 0 0 1 2 0l7 4A2 2 0 0 1 21 8z'), P('M3.3 7L12 12l8.7-5M12 22V12')],
        info: [O(12, 12, 9.5), P('M12 11v6'), P('M12 7.4v.2')],
        lock: [['rect', { x: 5, y: 11, width: 14, height: 9, rx: 2 }], P('M8 11V8a4 4 0 0 1 8 0v3')],
        done: [P('M4.5 12.5l5 5 10-11')],
    };
    function icon(name, size) {
        var NS = 'http://www.w3.org/2000/svg', svg = document.createElementNS(NS, 'svg'), k;
        var set = { width: size, height: size, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', 'stroke-width': name === 'done' ? 2.2 : 1.8, 'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'aria-hidden': 'true' };
        for (k in set) svg.setAttribute(k, set[k]);
        (ICONS[name] || ICONS.help).forEach(function (part) {
            var el = document.createElementNS(NS, part[0]), a;
            for (a in part[1]) el.setAttribute(a, part[1][a]);
            svg.appendChild(el);
        });
        return svg;
    }
    // The pictures of a popup: one is a picture, several slide (swipe, arrows, and on their own every few seconds).
    // A picture that fails to load is dropped; with none left the strip goes away.
    var picTimer = null;
    function pictures(card, list, fit) {
        var strip = h('div', { cls: 'strip' }), dots = h('div', { cls: 'dots' }), box = h('div', { cls: 'pics' + (fit === 'contain' ? ' fit' : '') }, [strip, dots]);
        var at = 0, held = false, prev = h('button', { cls: 'nav p', type: 'button', 'aria-label': 'Previous picture', text: '‹' }), next = h('button', { cls: 'nav n', type: 'button', 'aria-label': 'Next picture', text: '›' });
        function count() { return strip.children.length; }
        function mark() { var i, d = dots.children; for (i = 0; i < d.length; i++) d[i].className = i === at ? 'on' : ''; }
        function build() {
            var n = count(), i;
            if (!n) { if (picTimer) { clearInterval(picTimer); picTimer = null; } if (box.parentNode) box.parentNode.removeChild(box); card.className = card.className.replace(' haspic', ''); return; }
            while (dots.firstChild) dots.removeChild(dots.firstChild);
            if (n > 1) for (i = 0; i < n; i++) dots.appendChild(h('i'));
            prev.style.visibility = next.style.visibility = n > 1 ? '' : 'hidden';
            if (at >= n) at = 0;
            mark();
        }
        function go(i) {
            var n = count(); if (n < 2) return;
            at = (i + n) % n;
            try { strip.scrollTo({ left: at * strip.clientWidth, behavior: 'smooth' }); } catch (e) { strip.scrollLeft = at * strip.clientWidth; }
            mark();
        }
        list.filter(function (src) { return /^https:\/\//i.test(String(src || '')); }).slice(0, 5).forEach(function (src, i) {
            var img = h('img', { alt: '', decoding: 'async', draggable: 'false' });
            if (i) img.setAttribute('loading', 'lazy');
            img.onerror = function () { if (img.parentNode) img.parentNode.removeChild(img); build(); };
            img.src = src;
            strip.appendChild(img);
        });
        strip.addEventListener('scroll', function () { if (!strip.clientWidth) return; var i = Math.round(strip.scrollLeft / strip.clientWidth); if (i !== at && i < count()) { at = i; mark(); } });
        prev.onclick = function () { held = true; go(at - 1); };
        next.onclick = function () { held = true; go(at + 1); };
        ['touchstart', 'pointerdown', 'mouseenter', 'focusin'].forEach(function (ev) { box.addEventListener(ev, function () { held = true; }, { passive: true }); });
        box.appendChild(prev); box.appendChild(next);
        build();
        var still = false;
        try { still = window.matchMedia('(prefers-reduced-motion: reduce)').matches; } catch (e) {}
        if (picTimer) clearInterval(picTimer);
        // It moves on its own until the shopper touches it.
        picTimer = count() > 1 && !still ? setInterval(function () { if (!held && !document.hidden) go(at + 1); }, 3500) : null;
        return box;
    }
    function head(name, title) { return h('div', { cls: 'hd' }, [h('span', { cls: 'ic' }, [icon(name, 21)]), h('h3', { text: title })]); }
    function brandLine() { return h('p', { cls: 'by' }, [icon('lock', 11), h('span', { text: 'Secured by Retner' })]); }

    function onAccent(hex) {
        var m = /^#?([0-9a-f]{6})$/i.exec(String(hex || ''));
        if (!m) return '#ffffff';
        var n = parseInt(m[1], 16), r = n >> 16, g = (n >> 8) & 255, b = n & 255;
        return (r * 299 + g * 587 + b * 114) / 1000 > 150 ? '#111111' : '#ffffff';
    }
    function h(tag, attrs, kids) {
        var el = document.createElement(tag), k;
        for (k in (attrs || {})) { if (k === 'text') el.textContent = attrs[k]; else if (k === 'cls') el.className = attrs[k]; else el.setAttribute(k, attrs[k]); }
        (kids || []).forEach(function (c) { if (c) el.appendChild(c); });
        return el;
    }
    function track(type, props) { try { if (events()) events().track(type, props); } catch (e) {} }
    function variantOf(rule) {
        if (!rule.b) return 'a';
        var s = String(vid() || ''), n = 0, i;
        for (i = 0; i < s.length; i++) n = (n * 31 + s.charCodeAt(i)) >>> 0;
        return n % 2 ? 'b' : 'a';
    }

    function show(concern, trigger) {
        var rule = cfg.rules[concern];
        if (!rule || open) return;
        var which = variantOf(rule), t = rule[which] || rule.a, ask = !!rule.ask && !numberKnown();
        shownThisPage = true;
        var v = visit() || { scores: {}, shown: [] };
        v.shown = (v.shown || []).concat(concern); saveVisit(v);
        var m = mem(); m.seen = m.seen || {}; m.seen[concern] = Date.now(); saveMem(m);
        open = { concern: concern, variant: which, ask: ask, done: false };
        window.__retnerSmartOpen = true;

        host = document.createElement('div');
        host.id = 'retnerSmartHost'; host.className = 'retner-smart';
        root = host.attachShadow ? host.attachShadow({ mode: 'open' }) : host;
        root.appendChild(h('style', { text: CSS }));
        var accent = /^#[0-9a-f]{6}$/i.test(cfg.accent || '') ? cfg.accent : '#111111';
        var card = h('div', { cls: 'card', role: 'dialog', 'aria-label': t.title, style: '--a:' + accent + ';--on:' + onAccent(accent) });
        var wrap = h('div', { cls: cfg.font === 'store' ? 'store' : '' }, [card]);
        var x = h('button', { cls: 'x', type: 'button', 'aria-label': 'Close', text: '×' });
        x.onclick = function () { close('x'); };
        if (rule.images && rule.images.length) { card.className += ' haspic'; card.appendChild(pictures(card, rule.images, rule.fit)); }
        card.appendChild(h('span', { cls: 'grab' }));
        card.appendChild(x);
        card.appendChild(head(concern, t.title));
        if (t.lines && t.lines.length) card.appendChild(h('ul', null, t.lines.map(function (l) { return h('li', { cls: /^[“"]/.test(l) ? 'plain' : '', text: l }); })));

        var input = null, box = null, err = null, row = null, go = h('button', { cls: 'go', type: 'button', text: (ask || !rule.ask ? t.button : '') || 'Got it' });
        if (ask) {
            if (t.field_label) card.appendChild(h('label', { cls: 'fl', for: 'rsmPhone', text: t.field_label }));
            input = h('input', { type: 'tel', id: 'rsmPhone', inputmode: 'numeric', autocomplete: 'tel-national', placeholder: 'Mobile number', 'aria-label': 'Mobile number', maxlength: '18' });
            row = h('div', { cls: 'row' }, [h('span', { cls: 'cc', text: CC[cfg.country] || '+91' }), input]);
            card.appendChild(row);
            if (cfg.consent_text) {
                box = h('input', { type: 'checkbox', id: 'rsmOk' });
                card.appendChild(h('label', { cls: 'ok', for: 'rsmOk' }, [box, h('span', { text: cfg.consent_text })]));
            }
            err = h('p', { cls: 'err', role: 'alert' });
            card.appendChild(err);
            input.addEventListener('keydown', function (e) { if (e.key === 'Enter') go.click(); });
        }
        card.appendChild(go);
        if (ask) { var no = h('button', { cls: 'no', type: 'button', text: 'Not now' }); no.onclick = function () { close('later'); }; card.appendChild(no); }
        if (cfg.show_brand !== false) card.appendChild(brandLine());
        root.appendChild(wrap);
        document.body.appendChild(host);
        track('popup_shown', { popup: 'smart', concern: concern, variant: which, trigger: String(trigger || '').slice(0, 30), ask: ask });

        go.onclick = function () {
            if (!ask) return close('ok');
            var raw = String(input.value || '').trim(), digits = raw.replace(/\D/g, '');
            var fail = function (msg) { err.textContent = msg; err.className = 'err on'; };
            row.className = 'row'; err.className = 'err';
            if (digits.length < 8 || digits.length > 15) { row.className = 'row bad'; fail('Please enter a valid phone number.'); input.focus(); return; }
            // The popup promises a message; without the tick we may not send one.
            if (box && !box.checked) { fail('Please tick the box so we can message you.'); box.focus(); return; }
            go.disabled = true;
            var body = { phone: raw, consent: !!(box && box.checked), country: cfg.country || 'IN', page: location.pathname.slice(0, 200), smart: concern, variant: which };
            try { var id = vid(); if (id) body.vid = id; } catch (e) {}
            try { var meta = window.ShopifyAnalytics && window.ShopifyAnalytics.meta; if (meta && meta.page && meta.page.customerId) body.customer_id = String(meta.page.customerId); } catch (e) {}
            var send = function () {
                return fetch('/apps/push/lead', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), credentials: 'same-origin' })
                    .then(function (r) { return r.json(); });
            };
            var withEndpoint = window.PushNotifications && window.PushNotifications.endpoint
                ? Promise.resolve().then(function () { return window.PushNotifications.endpoint(); }).then(function (ep) { if (ep) body.endpoint = ep; }).catch(function () {})
                : Promise.resolve();
            withEndpoint.then(send).then(function (j) {
                go.disabled = false;
                if (!j || !j.success) return fail((j && j.error) || 'Could not save. Please try again.');
                try { localStorage.setItem('retnerLeadCaptured', String(Date.now())); } catch (e) {}
                open.done = true;
                track('popup_submitted', { popup: 'smart', concern: concern, variant: which, field: 'phone', consent: body.consent, reward: !!(j.reward && j.reward.code) });
                thanks(card, j.reward && j.reward.code ? j.reward.code : null, body.consent);
            }).catch(function () { go.disabled = false; fail('Could not save. Please try again.'); });
        };
        // The field is never focused for the shopper: they may be typing somewhere else on the page.
    }
    function thanks(card, code, consented) {
        if (picTimer) { clearInterval(picTimer); picTimer = null; }
        card.className = card.className.replace(' haspic', '');
        while (card.firstChild) card.removeChild(card.firstChild);
        var x = h('button', { cls: 'x', type: 'button', 'aria-label': 'Close', text: '×' });
        x.onclick = function () { close('x'); };
        var ok = h('button', { cls: 'go', type: 'button', text: 'Continue' });
        ok.onclick = function () { close('ok'); };
        card.appendChild(h('span', { cls: 'grab' }));
        card.appendChild(x);
        card.appendChild(head('done', 'Thank you'));
        card.appendChild(h('p', { text: code ? 'Here is your code. Use it at checkout.' : (consented ? 'You will hear from us on WhatsApp.' : 'We have saved your number.') }));
        if (code) card.appendChild(h('div', { cls: 'code', text: code }));
        card.appendChild(ok);
    }
    function close(via) {
        if (!open) return;
        if (!open.done) {
            track('popup_closed', { popup: 'smart', concern: open.concern, variant: open.variant, via: via });
            // "Got it" on an answer is not a no; the cross and "Not now" are.
            if (via !== 'ok') { var m = mem(); m.closed = m.closed || {}; m.closed[open.concern] = Date.now(); saveMem(m); }
        }
        if (picTimer) { clearInterval(picTimer); picTimer = null; }
        if (host && host.parentNode) host.parentNode.removeChild(host);
        host = null; root = null; open = null;
        window.__retnerSmartOpen = false;
    }
    document.addEventListener('keydown', function (e) { if (e.key === 'Escape' && open) close('x'); });

    // ------------------------------------------------------------ start
    function start(config) {
        var s = config && config.popup && config.popup.smart;
        if (cfg || !s || !s.enabled || !s.rules) return;
        cfg = s;
        if (blockedPage()) return;
        document.addEventListener('retner:event', onEvent);
        // Three trips to another tab while on a product: comparing somewhere else.
        document.addEventListener('visibilitychange', function () {
            if (document.visibilityState === 'visible' && /\/products\//.test(location.pathname) && ++tabReturns === 3) add('compare', 3, 'tab_switching');
        });
        var fresh = !visit();
        welcomeBack();
        if (fresh) readSource();
        readPage();
        watchReading();
        // What happened on this page before this script arrived.
        try { ((events() && events().recent && events().recent()) || []).forEach(function (d) { onEvent({ detail: d }); }); } catch (e) {}
    }
    if (window.__retnerConfig) start(window.__retnerConfig);
    window.addEventListener('retner:config', function (e) { start(e && e.detail); });
    // For tests and the theme: RetnerSmart.show('delivery') opens a popup at once (same rules apply).
    window.RetnerSmart = { show: function (c) { if (cfg && mayShow(c)) show(c, 'api'); }, close: function () { close('x'); } };
})();
