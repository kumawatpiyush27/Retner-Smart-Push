// MongoDB implementation of the small `db` interface the app uses
// (`db.query(sql, params)` -> rows, `db.run(sql, params)` -> affected count).
//
// The SQL text stays in the call sites (it is what Postgres runs); here every
// statement is matched by its exact text and executed as a MongoDB command
// through Prisma's `$runCommandRaw` (the app has no MongoDB driver of its own).
// Documents follow the backend's conventions: one collection per former table,
// same column names, `_id` = primary key (serial ids from the `_counters`
// collection, seeded from max(id)), timestamps as Dates, JSON columns as
// objects. A statement without a handler throws so a gap is loud.
//
// Selected by DB_BACKEND=mongo (see db.server.js); the Prisma client must then
// be generated from prisma/schema.mongo.prisma (scripts/prisma-generate.mjs).

const DAY = 86400000;

// ---------------------------------------------------------------- EJSON
// $runCommandRaw returns relaxed Extended JSON and accepts it as input.
function decode(v) {
  if (v === null || typeof v !== "object") return v;
  if (v instanceof Date) return v;
  if (Array.isArray(v)) return v.map(decode);
  const keys = Object.keys(v);
  if (keys.length === 1) {
    const k = keys[0];
    if (k === "$date") return typeof v.$date === "object" && v.$date ? new Date(Number(v.$date.$numberLong)) : new Date(v.$date);
    if (k === "$oid") return v.$oid;
    if (k === "$numberLong" || k === "$numberInt" || k === "$numberDouble" || k === "$numberDecimal") return Number(v[k]);
  }
  const out = {};
  for (const k of keys) out[k] = decode(v[k]);
  return out;
}
function encode(v) {
  if (v === undefined) return undefined;
  if (v === null || typeof v !== "object") return v;
  if (v instanceof Date) return { $date: v.toISOString() };
  if (Array.isArray(v)) return v.map(encode);
  const out = {};
  for (const k of Object.keys(v)) { const e = encode(v[k]); if (e !== undefined) out[k] = e; }
  return out;
}
const rowOut = (doc) => { const { _id, ...rest } = decode(doc); return rest; };
const toJson = (v) => (typeof v === "string" ? JSON.parse(v) : v === undefined ? null : v);
const num = (v) => (v === null || v === undefined || v === "" ? 0 : Number(v));

export function normalizeSql(sql) {
  return String(sql).replace(/--[^\n]*/g, " ").replace(/\s+/g, " ").trim().replace(/;$/, "").trim();
}

export function createMongoDb(prisma) {
  const cmd = (c) => prisma.$runCommandRaw(encode(c));
  const find = async (coll, filter, { sort, limit, projection } = {}) => {
    const c = { find: coll, filter };
    if (sort) c.sort = sort;
    if (limit) c.limit = limit;
    if (projection) c.projection = projection;
    const r = await cmd(c);
    return (r.cursor && r.cursor.firstBatch ? r.cursor.firstBatch : []).map(decode);
  };
  const findOne = async (coll, filter, opts = {}) => (await find(coll, filter, { ...opts, limit: 1 }))[0] || null;
  const update = async (coll, q, u, { upsert = false, multi = false } = {}) => {
    const r = await cmd({ update: coll, updates: [{ q, u, upsert, multi }] });
    if (r.writeErrors && r.writeErrors.length) { const e = new Error(r.writeErrors[0].errmsg); e.code = r.writeErrors[0].code; throw e; }
    return r.n || 0;
  };
  // true when inserted, false on a duplicate key (11000); other errors throw.
  const insert = async (coll, doc) => {
    const r = await cmd({ insert: coll, documents: [doc] });
    if (r.writeErrors && r.writeErrors.length) {
      if (r.writeErrors[0].code === 11000) return false;
      const e = new Error(r.writeErrors[0].errmsg); e.code = r.writeErrors[0].code; throw e;
    }
    return true;
  };

  // Serial ids, same scheme as the backend (mongo/index.js nextId).
  async function maxId(table) {
    const top = await findOne(table, {}, { sort: { id: -1 }, projection: { id: 1 } });
    return top && typeof top.id === "number" ? top.id : 0;
  }
  async function nextId(table) {
    for (let attempt = 0; attempt < 3; attempt++) {
      const existing = await findOne("_counters", { _id: table });
      if (!existing) await insert("_counters", { _id: table, seq: await maxId(table) });
      const r = await cmd({ findAndModify: "_counters", query: { _id: table }, update: { $inc: { seq: 1 } }, new: true });
      const id = r.value ? decode(r.value).seq : undefined;
      if (typeof id !== "number") throw new Error(`mongo: counter for ${table} unavailable`);
      const taken = await findOne(table, { id }, { projection: { _id: 1 } });
      if (!taken) return id;
      await update("_counters", { _id: table }, { $max: { seq: await maxId(table) } });
    }
    throw new Error(`mongo: could not allocate an id for ${table}`);
  }

  // New documents carry every column of the former table (null when unset), like the copy.
  const defaults = {
    stores: (now) => ({ store_id: null, password: null, store_name: null, created_at: now, is_onboarded: false, logo_url: null, welcome_enabled: false, welcome_title: null, welcome_body: null, welcome_sent_count: 0, welcome_click_count: 0, store_email: null, monthly_limit: 1000, abandoned_enabled: false, abandoned_title: null, abandoned_body: null, abandoned_sent_count: 0, abandoned_click_count: 0, abandoned_config: null, direct_prompt_enabled: false, automation_settings: null, plan_key: null, trial_started_at: null, trial_ends_at: null, trial_extended_at: null, plan_prompts: {}, popup_settings: null, billing_subscription_id: null, billing_status: null, billing_interval: null, billing_period_end: null, billing_test: null, billing_updated_at: null }),
    subscriptions: (now) => ({ endpoint: null, expiration_time: null, keys: null, store_id: null, store_name: null, store_domain: null, created_at: now, cart_token: null, customer_id: null, last_seen_at: null, winback_sent_at: null, status: null, expired_at: null, profile_id: null }),
    push_carts: (now) => ({ store_id: null, endpoint: null, cart_token: null, store_domain: null, item_count: 0, total_price: 0, currency: null, items: null, created_at: now, updated_at: now, status: "active", steps_sent: 0, last_sent_at: null, clicked_at: null, checkout_started_at: null, checkout_provider: null, purchased_at: null }),
    push_product_views: (now) => ({ store_id: null, endpoint: null, product_id: null, store_domain: null, product: null, viewed_at: now, view_count: 1, notified_at: null }),
    push_orders: (now) => ({ store_id: null, order_id: null, endpoint: null, checkout_token: null, cart_token: null, total_price: 0, currency: null, items: null, created_at: now, attributed_automation: null, attributed_log_id: null, thanked_at: null, source: null, profile_id: null, email: null, phone: null, customer_id: null }),
    push_storefront_keys: (now) => ({ key: null, store_id: null, shop: null, label: null, origins: [], created_at: now, revoked_at: null, last_used_at: null, uses: 0 }),
    push_system_state: (now) => ({ key: null, value: null, updated_at: now }),
  };
  async function newDoc(table, values, now) {
    const doc = { ...defaults[table](now), ...values };
    if (table === "push_system_state" || table === "push_storefront_keys") doc._id = doc.key;
    else { doc.id = await nextId(table); doc._id = doc.id; }
    return doc;
  }
  const sameJson = (a, b) => JSON.stringify(a) === JSON.stringify(b);

  // ---------------------------------------------------------------- handlers
  // [sql, async (params, now) => rows]  (run() uses rows.length or a number)
  const H = [
    // headless.server.js — storefront keys
    [`SELECT * FROM push_storefront_keys WHERE store_id = $1 ORDER BY revoked_at NULLS FIRST, created_at DESC`,
      ([storeId]) => find("push_storefront_keys", { store_id: storeId }, { sort: { revoked_at: 1, created_at: -1 } })],
    [`INSERT INTO push_storefront_keys (key, store_id, shop, label, origins) VALUES ($1, $2, $3, $4, $5::jsonb)`,
      async ([key, storeId, shop, label, origins], now) => (await insert("push_storefront_keys", await newDoc("push_storefront_keys", { key, store_id: storeId, shop, label, origins: toJson(origins) || [] }, now))) ? 1 : 0],
    [`UPDATE push_storefront_keys SET origins = $3::jsonb WHERE key = $1 AND store_id = $2`,
      ([key, storeId, origins]) => update("push_storefront_keys", { key, store_id: storeId }, { $set: { origins: toJson(origins) || [] } })],
    [`UPDATE push_storefront_keys SET revoked_at = NOW() WHERE key = $1 AND store_id = $2 AND revoked_at IS NULL`,
      ([key, storeId], now) => update("push_storefront_keys", { key, store_id: storeId, revoked_at: null }, { $set: { revoked_at: now } })],
    [`SELECT * FROM push_storefront_keys WHERE key = $1`, ([key]) => find("push_storefront_keys", { key })],
    [`UPDATE push_storefront_keys SET last_used_at = NOW(), uses = uses + 1 WHERE key = $1`,
      ([key], now) => update("push_storefront_keys", { key }, { $set: { last_used_at: now }, $inc: { uses: 1 } })],
    [`SELECT 1 AS ok FROM push_storefront_keys WHERE revoked_at IS NULL AND origins @> $1::jsonb LIMIT 1`,
      async ([origins]) => { const list = toJson(origins) || []; const hit = await findOne("push_storefront_keys", { revoked_at: null, origins: { $all: list } }, { projection: { _id: 1 } }); return hit ? [{ ok: 1 }] : []; }],

    // order-detection.server.js / storefront-status.server.js — push_system_state
    [`INSERT INTO push_system_state (key, value, updated_at) VALUES ($1, $2::jsonb, NOW()) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = NOW()`,
      ([key, value], now) => update("push_system_state", { _id: key }, { $set: { key, value: toJson(value), updated_at: now } }, { upsert: true })],
    [`SELECT value, updated_at FROM push_system_state WHERE key = $1`, ([key]) => find("push_system_state", { key }, { projection: { value: 1, updated_at: 1 } })],
    [`SELECT updated_at FROM push_system_state WHERE key = $1`, ([key]) => find("push_system_state", { key }, { projection: { updated_at: 1 } })],
    [`INSERT INTO push_system_state (key, value, updated_at) VALUES ($1, '{}'::jsonb, NOW()) ON CONFLICT (key) DO UPDATE SET updated_at = NOW() WHERE push_system_state.updated_at < NOW() - INTERVAL '10 minutes'`,
      async ([key], now) => {
        const n = await update("push_system_state", { _id: key, updated_at: { $lt: new Date(now.getTime() - 10 * 60000) } }, { $set: { updated_at: now } });
        if (n) return n;
        if (await findOne("push_system_state", { _id: key }, { projection: { _id: 1 } })) return 0;
        return (await insert("push_system_state", { _id: key, key, value: {}, updated_at: now })) ? 1 : 0;
      }],

    // routes/subscribe.jsx — subscriber upsert; `inserted` = brand-new endpoint
    [`INSERT INTO subscriptions (endpoint, keys, store_id, store_name, store_domain, cart_token, customer_id, last_seen_at) VALUES ($1, $2::jsonb, $3, $4, $5, $6, $7, NOW()) ON CONFLICT (endpoint) DO UPDATE SET keys = EXCLUDED.keys, store_id = EXCLUDED.store_id, store_name = EXCLUDED.store_name, store_domain = EXCLUDED.store_domain, cart_token = COALESCE(EXCLUDED.cart_token, subscriptions.cart_token), customer_id = COALESCE(EXCLUDED.customer_id, subscriptions.customer_id), last_seen_at = NOW(), status = NULL, expired_at = NULL RETURNING (xmax = 0) AS inserted`,
      async ([endpoint, keys, storeId, storeName, storeDomain, cartToken, customerId], now) => {
        const set = { keys: toJson(keys), store_id: storeId, store_name: storeName ?? null, store_domain: storeDomain ?? null, last_seen_at: now, status: null, expired_at: null };
        if (cartToken != null) set.cart_token = cartToken;
        if (customerId != null) set.customer_id = customerId;
        for (let attempt = 0; attempt < 2; attempt++) {
          if (await update("subscriptions", { endpoint }, { $set: set })) return [{ inserted: false }];
          const doc = await newDoc("subscriptions", { endpoint, ...set, cart_token: cartToken ?? null, customer_id: customerId ?? null }, now);
          if (await insert("subscriptions", doc)) return [{ inserted: true }];
        }
        throw new Error("mongo: subscription upsert failed");
      }],

    // routes/config.jsx, routes/app._index.jsx — stores
    [`SELECT direct_prompt_enabled, logo_url, store_name FROM stores WHERE store_id = $1`,
      ([storeId]) => find("stores", { store_id: storeId }, { projection: { direct_prompt_enabled: 1, logo_url: 1, store_name: 1 } })],
    [`SELECT is_onboarded, logo_url, store_name FROM stores WHERE store_id = $1`,
      ([storeId]) => find("stores", { store_id: storeId }, { projection: { is_onboarded: 1, logo_url: 1, store_name: 1 } })],
    [`UPDATE stores SET store_name = $1 WHERE store_id = $2`, ([name, storeId]) => update("stores", { store_id: storeId }, { $set: { store_name: name } }, { multi: true })],
    [`UPDATE stores SET logo_url = $1 WHERE store_id = $2`, ([logo, storeId]) => update("stores", { store_id: storeId }, { $set: { logo_url: logo ?? null } }, { multi: true })],
    [`INSERT INTO stores (store_id, store_name, is_onboarded) VALUES ($1, $2, false) ON CONFLICT (store_id) DO NOTHING`,
      async ([storeId, name], now) => {
        if (await findOne("stores", { store_id: storeId }, { projection: { _id: 1 } })) return 0;
        return (await insert("stores", await newDoc("stores", { store_id: storeId, store_name: name, is_onboarded: false }, now))) ? 1 : 0;
      }],
    [`INSERT INTO stores (store_id, store_name, is_onboarded, logo_url) VALUES ($1, $2, true, $3) ON CONFLICT (store_id) DO UPDATE SET is_onboarded = true, logo_url = $3`,
      async ([storeId, name, logo], now) => {
        if (await update("stores", { store_id: storeId }, { $set: { is_onboarded: true, logo_url: logo ?? null } }, { multi: true })) return 1;
        return (await insert("stores", await newDoc("stores", { store_id: storeId, store_name: name, is_onboarded: true, logo_url: logo ?? null }, now))) ? 1 : 0;
      }],

    // tracking.server.js — events
    [`SELECT store_id FROM subscriptions WHERE endpoint = $1`, ([endpoint]) => find("subscriptions", { endpoint }, { projection: { store_id: 1 } })],
    [`SELECT endpoint FROM subscriptions WHERE endpoint = $1 AND store_id = $2`, ([endpoint, storeId]) => find("subscriptions", { endpoint, store_id: storeId }, { projection: { endpoint: 1 } })],
    [`SELECT 1 FROM "Session" WHERE shop = $1 LIMIT 1`, async ([shop]) => ((await findOne("Session", { shop }, { projection: { _id: 1 } })) ? [{ "?column?": 1 }] : [])],
    [`SELECT endpoint FROM push_carts WHERE store_id = $1 AND cart_token = $2 ORDER BY updated_at DESC LIMIT 1`,
      ([storeId, token]) => (token == null ? [] : find("push_carts", { store_id: storeId, cart_token: token }, { sort: { updated_at: -1 }, limit: 1, projection: { endpoint: 1 } }))],
    [`UPDATE push_carts SET status = 'empty', updated_at = NOW() WHERE endpoint = $1 AND status = 'active'`,
      ([endpoint], now) => update("push_carts", { endpoint, status: "active" }, { $set: { status: "empty", updated_at: now } }, { multi: true })],
    [`INSERT INTO push_carts (store_id, endpoint, cart_token, store_domain, item_count, total_price, currency, items) VALUES ($1, $2, $3, $4, $5, $6::numeric, $7, $8::jsonb) ON CONFLICT (endpoint, cart_token) DO UPDATE SET store_domain = COALESCE(EXCLUDED.store_domain, push_carts.store_domain), item_count = EXCLUDED.item_count, total_price = EXCLUDED.total_price, currency = EXCLUDED.currency, items = EXCLUDED.items, updated_at = CASE WHEN push_carts.status = 'purchased' AND push_carts.items = EXCLUDED.items THEN push_carts.updated_at ELSE NOW() END, status = CASE WHEN push_carts.status = 'purchased' AND push_carts.items = EXCLUDED.items THEN 'purchased' ELSE 'active' END`,
      async ([storeId, endpoint, token, domain, itemCount, total, currency, items], now) => {
        const parsed = toJson(items);
        for (let attempt = 0; attempt < 2; attempt++) {
          const cur = await findOne("push_carts", { endpoint, cart_token: token });
          if (cur) {
            const keep = cur.status === "purchased" && sameJson(cur.items, parsed);
            const set = { item_count: num(itemCount), total_price: num(total), currency: currency ?? null, items: parsed };
            if (domain != null) set.store_domain = domain;
            if (!keep) { set.updated_at = now; set.status = "active"; }
            return update("push_carts", { _id: cur._id }, { $set: set });
          }
          const doc = await newDoc("push_carts", { store_id: storeId, endpoint, cart_token: token, store_domain: domain ?? null, item_count: num(itemCount), total_price: num(total), currency: currency ?? null, items: parsed }, now);
          if (await insert("push_carts", doc)) return 1;
        }
        throw new Error("mongo: cart upsert failed");
      }],
    [`UPDATE push_carts SET status = 'superseded' WHERE endpoint = $1 AND cart_token <> $2 AND status = 'active'`,
      ([endpoint, token]) => update("push_carts", { endpoint, cart_token: { $ne: token, $exists: true }, status: "active" }, { $set: { status: "superseded" } }, { multi: true })],
    [`UPDATE subscriptions SET cart_token = $2, last_seen_at = NOW() WHERE endpoint = $1`,
      ([endpoint, token], now) => update("subscriptions", { endpoint }, { $set: { cart_token: token ?? null, last_seen_at: now } }, { multi: true })],
    [`INSERT INTO push_product_views (store_id, endpoint, product_id, store_domain, product) VALUES ($1, $2, $3, $4, $5::jsonb) ON CONFLICT (endpoint, product_id) DO UPDATE SET product = EXCLUDED.product, store_domain = COALESCE(EXCLUDED.store_domain, push_product_views.store_domain), viewed_at = NOW(), view_count = push_product_views.view_count + 1, notified_at = CASE WHEN push_product_views.notified_at < NOW() - INTERVAL '7 days' THEN NULL ELSE push_product_views.notified_at END`,
      async ([storeId, endpoint, productId, domain, product], now) => {
        const parsed = toJson(product);
        for (let attempt = 0; attempt < 2; attempt++) {
          const cur = await findOne("push_product_views", { endpoint, product_id: productId });
          if (cur) {
            const set = { product: parsed, viewed_at: now };
            if (domain != null) set.store_domain = domain;
            if (cur.notified_at && cur.notified_at < new Date(now.getTime() - 7 * DAY)) set.notified_at = null;
            return update("push_product_views", { _id: cur._id }, { $set: set, $inc: { view_count: 1 } });
          }
          const doc = await newDoc("push_product_views", { store_id: storeId, endpoint, product_id: productId, store_domain: domain ?? null, product: parsed }, now);
          if (await insert("push_product_views", doc)) return 1;
        }
        throw new Error("mongo: product view upsert failed");
      }],
    [`UPDATE subscriptions SET last_seen_at = NOW() WHERE endpoint = $1`, ([endpoint], now) => update("subscriptions", { endpoint }, { $set: { last_seen_at: now } }, { multi: true })],
    [`UPDATE subscriptions SET cart_token = COALESCE($2, cart_token), customer_id = COALESCE($3, customer_id), last_seen_at = NOW() WHERE endpoint = $1`,
      ([endpoint, token, customerId], now) => { const set = { last_seen_at: now }; if (token != null) set.cart_token = token; if (customerId != null) set.customer_id = customerId; return update("subscriptions", { endpoint }, { $set: set }, { multi: true }); }],

    // tracking.server.js — orders
    [`SELECT id, automation FROM push_automation_log WHERE endpoint = $1 AND store_id = $2 AND automation <> 'test' AND clicked_at >= NOW() - ($3 || ' days')::interval ORDER BY clicked_at DESC LIMIT 1`,
      ([endpoint, storeId, days], now) => find("push_automation_log", { endpoint, store_id: storeId, automation: { $ne: "test" }, clicked_at: { $gte: new Date(now.getTime() - Number(days) * DAY) } }, { sort: { clicked_at: -1 }, limit: 1, projection: { id: 1, automation: 1 } })],
    [`INSERT INTO push_orders (store_id, order_id, endpoint, checkout_token, cart_token, total_price, currency, items, attributed_automation, attributed_log_id, source) VALUES ($1, $2, $3, $4, $5, $6::numeric, $7, $8::jsonb, $9, $10, $11) ON CONFLICT (store_id, order_id) DO NOTHING RETURNING id`,
      async ([storeId, orderId, endpoint, checkoutToken, cartToken, total, currency, items, automation, logId, source], now) => {
        if (await findOne("push_orders", { store_id: storeId, order_id: orderId }, { projection: { _id: 1 } })) return [];
        const doc = await newDoc("push_orders", { store_id: storeId, order_id: orderId, endpoint, checkout_token: checkoutToken ?? null, cart_token: cartToken ?? null, total_price: num(total), currency: currency ?? null, items: toJson(items), attributed_automation: automation ?? null, attributed_log_id: logId == null ? null : Number(logId), source: source ?? null }, now);
        return (await insert("push_orders", doc)) ? [{ id: doc.id }] : [];
      }],
    [`UPDATE push_carts SET status = 'purchased', purchased_at = NOW() WHERE store_id = $1 AND status = 'active' AND (endpoint = $2 OR cart_token = $3)`,
      ([storeId, endpoint, token], now) => {
        const or = [];
        if (endpoint != null) or.push({ endpoint });
        if (token != null) or.push({ cart_token: token });
        if (!or.length) return 0;
        return update("push_carts", { store_id: storeId, status: "active", $or: or }, { $set: { status: "purchased", purchased_at: now } }, { multi: true });
      }],
    [`UPDATE push_product_views SET notified_at = COALESCE(notified_at, NOW()) WHERE endpoint = $1 AND product_id = ANY($2::text[])`,
      ([endpoint, ids], now) => update("push_product_views", { endpoint, product_id: { $in: ids || [] }, notified_at: null }, { $set: { notified_at: now } }, { multi: true })],
  ].map(([sql, fn]) => [normalizeSql(sql), fn]);
  const handlers = new Map(H);

  async function exec(sql, params) {
    const key = normalizeSql(sql);
    const fn = handlers.get(key);
    if (!fn) {
      if (/^(CREATE|ALTER|DROP INDEX|COMMENT)\b/i.test(key)) return 0; // schema statements: collections are created on first write
      throw new Error("mongo: no handler for: " + key.slice(0, 160));
    }
    return fn(params || [], new Date());
  }
  return {
    backend: "mongo",
    async query(sql, params) { const r = await exec(sql, params); return Array.isArray(r) ? r.map((d) => (d && typeof d === "object" && "_id" in d ? rowOut(d) : d)) : []; },
    async run(sql, params) { const r = await exec(sql, params); return Array.isArray(r) ? r.length : Number(r) || 0; },
    hasHandler: (sql) => handlers.has(normalizeSql(sql)),
  };
}
