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
    var ORDER = ['cart_exit', 'stock', 'discount', 'delivery', 'trust', 'returns', 'size', 'option', 'payment', 'not_found', 'help', 'compare', 'bulk'];
    // Popups that only ask for a number: no use once the number is known.
    var ASK_ONLY = { discount: 1, stock: 1, cart_exit: 1, size: 1, option: 1, help: 1, not_found: 1, bulk: 1 };
    var POINTS = {
        coupon_tried: [['discount', 3]], coupon_failed: [['discount', 4]], offers_opened: [['discount', 2]], cart_emptied: [['discount', 2]],
        pincode_checked: [['delivery', 3]], pincode_unserviceable: [['delivery', 4]], shipping_info_opened: [['delivery', 3]],
        reviews_read: [['trust', 3]], review_interaction: [['trust', 1]], social_checked: [['trust', 2]],
        returns_info_opened: [['returns', 3]], size_chart_opened: [['size', 3]], payment_info_opened: [['payment', 3]],
        sold_out_seen: [['stock', 3]], notify_me_clicked: [['stock', 4]],
        search_no_results: [['not_found', 3]], compare_used: [['compare', 3]], quantity_raised: [['bulk', 3]],
        rage_click: [['help', 2]], dead_click: [['help', 2]]
    };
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
    function add(concern, pts, trigger) {
        if (!cfg || !cfg.rules || !cfg.rules[concern]) return;
        var v = visit() || { scores: {}, shown: [], carts: 0 };
        v.scores = v.scores || {};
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
        if (kind === 'text_copied') {
            if (p.what === 'code') add('discount', 2, kind);
            else if (p.what === 'price') { add('compare', 2, kind); add('discount', 1, kind); }
            else if (p.what === 'title') add('compare', 2, kind);
            return;
        }
        if (kind === 'info_opened') { if (p.topic === 'certification') add('trust', 3, kind); return; }
        if (kind === 'variant_switched') {
            var n = Number(p.count) || 0, size = /size|fit|waist|length/i.test(String(p.option || ''));
            if (size && n >= 3) add('size', 3, kind); else if (!size && n >= 5) add('option', 3, kind);
            return;
        }
        if (kind === 'contact_tapped') { if (p.via === 'phone' || p.via === 'email') add('help', 3, kind); return; }
        (POINTS[kind] || []).forEach(function (x) { add(x[0], x[1], kind); });
    }
    function onEvent(e) {
        var d = e && e.detail;
        if (!d || !cfg) return;
        if (d.type === 'signal') return onSignal(d.props || {});
        if (d.type === 'cart_viewed') {
            var v = visit() || { scores: {}, shown: [] };
            v.carts = (v.carts || 0) + 1; saveVisit(v);
            if (v.carts === 3) add('discount', 3, 'cart_viewed');
        }
    }
    // What the address alone says: the contact page, a policy, a page that does not exist.
    function readPage() {
        var p = location.pathname.toLowerCase(), type = '';
        try { type = String((window.ShopifyAnalytics.meta.page || {}).pageType || '').toLowerCase(); } catch (e) {}
        if (type === '404' || /\b404\b/.test(document.title)) return add('not_found', 3, 'page');
        if (/\/(pages|policies)\/[^/]*(contact|support|help)/.test(p)) return add('help', 3, 'page');
        if (/\/(pages|policies)\/[^/]*(shipping|delivery)/.test(p)) return add('delivery', 3, 'page');
        if (/\/(pages|policies)\/[^/]*(return|refund|exchange)/.test(p)) return add('returns', 3, 'page');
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
        '.card{position:fixed;z-index:2147482000;right:20px;bottom:20px;width:360px;max-width:calc(100vw - 24px);background:#fff;color:#111827;border-radius:16px;padding:20px 20px 14px;' +
        'box-shadow:0 18px 48px rgba(0,0,0,.22),0 0 0 1px rgba(17,24,39,.06);font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,Helvetica,Arial,sans-serif;font-size:14px;line-height:1.45;text-align:left;animation:in .28s cubic-bezier(.2,.9,.3,1.05)}' +
        '.store .card{font-family:inherit}' +
        '@keyframes in{from{transform:translateY(16px);opacity:0}to{transform:none;opacity:1}}@media (prefers-reduced-motion:reduce){.card{animation:none}}' +
        '@media (max-width:640px){.card{left:0;right:0;bottom:0;width:auto;max-width:none;border-radius:18px 18px 0 0;padding:20px 18px calc(14px + env(safe-area-inset-bottom,0px))}}' +
        'h3{margin:0 30px 8px 0;font-size:19px;line-height:1.2;font-weight:700;color:inherit;overflow-wrap:anywhere}' +
        'ul{list-style:none;margin:0 0 4px;padding:0;display:grid;gap:5px;color:#374151}li{position:relative;padding-left:22px;overflow-wrap:anywhere}' +
        'li::before{content:"";position:absolute;left:3px;top:5px;width:10px;height:5px;border-left:2px solid var(--a);border-bottom:2px solid var(--a);transform:rotate(-45deg)}' +
        'li.plain{padding-left:0}li.plain::before{display:none}' +
        '.x{position:absolute;top:10px;right:10px;width:32px;height:32px;border:0;border-radius:50%;background:#f3f4f6;color:#374151;font-size:20px;line-height:1;cursor:pointer;display:flex;align-items:center;justify-content:center;padding:0}.x:hover{background:#e5e7eb}' +
        '.fl{display:block;margin:12px 0 6px;font-size:12.5px;color:#4b5563}' +
        '.row{display:flex;margin-top:12px;border:1px solid #d1d5db;border-radius:10px;overflow:hidden;background:#fff}.fl+.row{margin-top:0}.row.bad{border-color:#b91c1c}' +
        '.cc{display:flex;align-items:center;padding:0 10px;background:#f3f4f6;color:#111827;font-weight:600;font-size:14px}' +
        'input[type=tel]{flex:1;min-width:0;border:0;outline:0;padding:11px 12px;font:inherit;font-size:16px;color:#111827;background:#fff}' +
        '.row:focus-within{border-color:var(--a);box-shadow:0 0 0 3px rgba(17,24,39,.08)}' +
        '.ok{display:flex;gap:8px;align-items:flex-start;margin-top:10px;font-size:12.5px;line-height:1.4;color:#4b5563;cursor:pointer}.ok input{margin:2px 0 0;width:16px;height:16px;flex:none;accent-color:var(--a)}' +
        '.err{margin:8px 0 0;font-size:12.5px;color:#b91c1c;display:none}.err.on{display:block}' +
        '.go{display:block;width:100%;margin-top:14px;border:0;border-radius:10px;padding:12px 14px;background:var(--a);color:var(--on);font:inherit;font-size:15px;font-weight:700;cursor:pointer}.go:disabled{opacity:.6;cursor:default}' +
        '.no{display:block;width:100%;margin-top:4px;border:0;background:none;color:#6b7280;font:inherit;font-size:13px;padding:8px;cursor:pointer}' +
        '.x:focus-visible,.go:focus-visible,.no:focus-visible{outline:2px solid var(--a);outline-offset:2px}' +
        '.code{margin:10px 0 0;padding:10px;border:1px dashed #9ca3af;border-radius:10px;text-align:center;font-weight:700;font-size:17px;letter-spacing:.06em}' +
        '.by{margin:8px 0 0;text-align:center;font-size:11px;color:#9ca3af}p{margin:0 0 4px;color:#374151}';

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
        card.appendChild(x);
        card.appendChild(h('h3', { text: t.title }));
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
        if (cfg.show_brand !== false) card.appendChild(h('p', { cls: 'by', text: 'Secured by Retner' }));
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
        while (card.firstChild) card.removeChild(card.firstChild);
        var x = h('button', { cls: 'x', type: 'button', 'aria-label': 'Close', text: '×' });
        x.onclick = function () { close('x'); };
        var ok = h('button', { cls: 'go', type: 'button', text: 'Continue' });
        ok.onclick = function () { close('ok'); };
        card.appendChild(x);
        card.appendChild(h('h3', { text: 'Thank you' }));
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
        welcomeBack();
        readPage();
        // What happened on this page before this script arrived.
        try { ((events() && events().recent && events().recent()) || []).forEach(function (d) { onEvent({ detail: d }); }); } catch (e) {}
    }
    if (window.__retnerConfig) start(window.__retnerConfig);
    window.addEventListener('retner:config', function (e) { start(e && e.detail); });
    // For tests and the theme: RetnerSmart.show('delivery') opens a popup at once (same rules apply).
    window.RetnerSmart = { show: function (c) { if (cfg && mayShow(c)) show(c, 'api'); }, close: function () { close('x'); } };
})();
