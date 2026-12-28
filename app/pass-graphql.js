// Small helpers for Admin GraphQL calls of the shopper login (no imports, so tests can use them with a stand-in admin).

export const DENIED = /access denied|not approved|protected customer data|required access|access scope/i;

export function messageOf(e) {
  const list = e?.body?.errors?.graphQLErrors || e?.graphQLErrors || (Array.isArray(e?.body?.errors) ? e.body.errors : null);
  if (Array.isArray(list) && list.length) return list.map((x) => x.message || String(x)).join("; ");
  return String((e && e.message) || e || "Shopify error");
}

// Runs one Admin GraphQL call. Returns { data } or { error, denied }; never throws.
export async function run(admin, query, variables) {
  try {
    const res = await admin.graphql(query, variables ? { variables } : undefined);
    const body = await res.json();
    if (body.errors && body.errors.length) {
      const error = body.errors.map((e) => e.message).join("; ");
      return { error, denied: DENIED.test(error) };
    }
    return { data: body.data || {} };
  } catch (e) {
    const error = messageOf(e);
    return { error, denied: DENIED.test(error) };
  }
}

export const numeric = (gid) => { const m = /\/(\d+)(\?|$)/.exec(String(gid || "")); return m ? m[1] : null; };
export const customerGid = (id) => `gid://shopify/Customer/${id}`;

export const ADDRESS = `id firstName lastName address1 address2 city province provinceCode zip country countryCodeV2 phone`;
export function addressOut(a, defaultId) {
  return {
    id: a.id, first_name: a.firstName || "", last_name: a.lastName || "", address1: a.address1 || "", address2: a.address2 || "", city: a.city || "",
    province: a.province || "", province_code: a.provinceCode || "", zip: a.zip || "", country: a.country || "", country_code: a.countryCodeV2 || "",
    phone: a.phone || "", is_default: !!defaultId && numeric(a.id) === numeric(defaultId),
  };
}
