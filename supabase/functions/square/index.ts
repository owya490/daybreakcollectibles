// Supabase Edge Function: Square backend for Daybreak Collectibles.
// Routes:
//   GET  /square/inventory[?admin=1]  -> List Square Catalog + IN_STOCK counts as Daybreak units
//   POST /square/inventory            -> Upsert units / adjust stock / delete variation (admin)
//   POST /square/checkout             -> Create Square Payment Link in AUD
//   GET  /square/orders               -> List Square Orders (admin)
//   POST /square/orders               -> Record POS order + payment in Square (admin)
import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "jsr:@supabase/supabase-js@2";

const SQUARE_VERSION = "2025-01-23";

const CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
};

function json(data: unknown, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { ...CORS_HEADERS, "Content-Type": "application/json" },
  });
}

function getSquareConfig() {
  const token = Deno.env.get("SQUARE_ACCESS_TOKEN") || "";
  const baseUrl = Deno.env.get("SQUARE_ENVIRONMENT") === "sandbox"
    ? "https://connect.squareupsandbox.com/v2"
    : "https://connect.squareup.com/v2";
  return { token, baseUrl, configured: !!token };
}

let cachedLocationId: string | null = null;
async function getLocationId(): Promise<string> {
  if (cachedLocationId) return cachedLocationId;
  const data = await squareFetch("/locations");
  const locs = (data.locations || []) as { id: string; status?: string }[];
  const active = locs.find((l) => l.status === "ACTIVE") || locs[0];
  if (!active?.id) throw new Error("No Square location found on this account");
  cachedLocationId = active.id;
  return cachedLocationId;
}

async function squareFetch(path: string, opts: { method?: string; body?: unknown } = {}) {
  const { token, baseUrl } = getSquareConfig();
  if (!token) throw new Error("SQUARE_ACCESS_TOKEN is not configured");
  const res = await fetch(`${baseUrl}${path}`, {
    method: opts.method || "GET",
    headers: {
      Authorization: `Bearer ${token}`,
      "Square-Version": SQUARE_VERSION,
      "Content-Type": "application/json",
    },
    body: opts.body ? JSON.stringify(opts.body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const detail = data?.errors?.map((e: { detail?: string; code?: string }) => e.detail || e.code).join("; ") ||
      `Square HTTP ${res.status}`;
    throw new Error(detail);
  }
  return data;
}

async function isAdminRequest(req: Request): Promise<boolean> {
  const auth = req.headers.get("authorization");
  if (!auth?.startsWith("Bearer ")) return false;
  const supabaseUrl = Deno.env.get("SUPABASE_URL");
  const supabaseAnonKey = Deno.env.get("SUPABASE_ANON_KEY");
  if (!supabaseUrl || !supabaseAnonKey) return false;
  const client = createClient(supabaseUrl, supabaseAnonKey, {
    global: { headers: { Authorization: auth } },
  });
  const { data, error } = await client.rpc("is_admin");
  return !error && data === true;
}

function parseMeta(obj: Record<string, unknown> | undefined): Record<string, unknown> {
  const attrs = (obj?.custom_attribute_values || {}) as Record<string, { string_value?: string }>;
  const raw = attrs["daybreak_meta"]?.string_value;
  if (raw) {
    try {
      return JSON.parse(raw);
    } catch {
      /* ignore */
    }
  }
  return {};
}

function toDaybreakUnit(
  item: Record<string, unknown>,
  variation: Record<string, unknown>,
  countObj: Record<string, unknown> | undefined,
  includePrivate: boolean,
) {
  const vData = (variation.item_variation_data || {}) as Record<string, unknown>;
  const iData = (item.item_data || {}) as Record<string, unknown>;
  const meta = { ...parseMeta(item), ...parseMeta(variation) };
  const qty = countObj ? Math.max(0, parseInt(String(countObj.quantity || "0"), 10)) : 0;
  const priceMoney = vData.price_money as { amount?: number } | undefined;
  const ask = priceMoney?.amount != null ? priceMoney.amount / 100 : 0;
  const published = meta.published !== undefined ? !!meta.published : !item.is_deleted;
  const status = (meta.status as string) || (qty > 0 ? "available" : "sold");

  const unit: Record<string, unknown> = {
    id: variation.id,
    squareCatalogId: item.id,
    squareVariationId: variation.id,
    squareVersion: variation.version,
    productId: meta.productId || item.id,
    sku: vData.sku || variation.id,
    name: iData.name || "",
    variant: vData.name && vData.name !== "Regular" ? vData.name : (meta.variant || ""),
    condition: meta.condition || "",
    grade: meta.grade || "",
    cert: meta.cert || "",
    ask,
    qty,
    status,
    published,
    locationId: meta.locationId || "",
    images: meta.images || [],
    reservations: [],
    updatedAt: variation.updated_at || item.updated_at || new Date().toISOString(),
  };

  if (includePrivate) {
    unit.cost = meta.cost ?? 0;
    unit.notes = meta.notes || "";
    unit.acquiredAt = meta.acquiredAt || variation.created_at || null;
  }
  return unit;
}

function toSquareCatalogObject(unit: Record<string, unknown>) {
  const itemId = (unit.squareCatalogId as string) || `#item-${unit.id || Date.now()}`;
  const varId = (unit.squareVariationId as string) || `#var-${unit.id || Date.now()}`;
  const meta = {
    productId: unit.productId,
    condition: unit.condition || "",
    grade: unit.grade || "",
    cert: unit.cert || "",
    variant: unit.variant || "",
    published: unit.published !== false,
    status: unit.status || "available",
    cost: unit.cost ?? 0,
    notes: unit.notes || "",
    locationId: unit.locationId || "",
    images: unit.images || [],
    acquiredAt: unit.acquiredAt || null,
  };

  return {
    type: "ITEM",
    id: itemId,
    item_data: {
      name: unit.name || unit.sku || "Pokémon Card",
      description: [unit.grade ? `PSA ${unit.grade}` : unit.condition, unit.cert ? `Cert #${unit.cert}` : ""]
        .filter(Boolean)
        .join(" · "),
      variations: [
        {
          type: "ITEM_VARIATION",
          id: varId,
          custom_attribute_values: {
            daybreak_meta: {
              name: "daybreak_meta",
              type: "STRING",
              string_value: JSON.stringify(meta),
            },
          },
          item_variation_data: {
            item_id: itemId,
            name: unit.variant || (unit.grade ? `PSA ${unit.grade}` : "Regular"),
            sku: unit.sku || undefined,
            pricing_type: "FIXED_PRICING",
            price_money: {
              amount: Math.round((Number(unit.ask) || 0) * 100),
              currency: "AUD",
            },
            track_inventory: true,
          },
        },
      ],
    },
  };
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS_HEADERS });

  const cfg = getSquareConfig();
  if (!cfg.configured) {
    return json({ error: "Square is not configured (set SQUARE_ACCESS_TOKEN secret)" }, 501);
  }

  const url = new URL(req.url);
  const sub = url.pathname.replace(/^.*\/square/, "") || "/inventory";

  try {
    const locationId = await getLocationId();

    // --- /inventory ---
    if (sub === "/inventory" || sub === "/") {
      if (req.method === "GET") {
        const wantAdmin = url.searchParams.get("admin") === "1";
        const includePrivate = wantAdmin && await isAdminRequest(req);
        const items: Record<string, unknown>[] = [];
        let cursor: string | undefined;
        do {
          const page = await squareFetch("/catalog/search", {
            method: "POST",
            body: { object_types: ["ITEM"], cursor, limit: 100 },
          });
          if (page.objects) items.push(...page.objects);
          cursor = page.cursor;
        } while (cursor);

        const variationIds: string[] = [];
        for (const item of items) {
          const vars = (item.item_data as { variations?: { id: string }[] })?.variations || [];
          for (const v of vars) variationIds.push(v.id);
        }

        const countsByVar = new Map<string, Record<string, unknown>>();
        for (let i = 0; i < variationIds.length; i += 100) {
          const chunk = variationIds.slice(i, i + 100);
          const inv = await squareFetch("/inventory/counts/batch-retrieve", {
            method: "POST",
            body: { catalog_object_ids: chunk, location_ids: [locationId] },
          });
          for (const c of inv.counts || []) {
            if (c.state === "IN_STOCK") countsByVar.set(c.catalog_object_id, c);
          }
        }

        const units: Record<string, unknown>[] = [];
        for (const item of items) {
          const vars = (item.item_data as { variations?: Record<string, unknown>[] })?.variations || [];
          for (const v of vars) {
            const u = toDaybreakUnit(item, v, countsByVar.get(String(v.id)), includePrivate);
            if (includePrivate || (u.published && u.status !== "archived")) units.push(u);
          }
        }
        return json({ units });
      }

      if (req.method === "POST") {
        if (!await isAdminRequest(req)) return json({ error: "Admin authentication required" }, 401);
        const { action, unit, units = [], variationId, quantity, delta } = await req.json();

        if (action === "upsert") {
          const list = unit ? [unit] : units;
          if (!list.length) return json({ error: "No units provided" }, 400);
          const objects = list.map((u: Record<string, unknown>) => toSquareCatalogObject(u));
          const upserted = await squareFetch("/catalog/batch-upsert", {
            method: "POST",
            body: { idempotency_key: `upsert-${Date.now()}`, batches: [{ objects }] },
          });
          const idMap = new Map<string, string>(
            (upserted.id_mappings || []).map((m: { client_object_id: string; object_id: string }) => [m.client_object_id, m.object_id]),
          );
          const changes = list
            .filter((u: Record<string, unknown>) => u.qty != null)
            .map((u: Record<string, unknown>) => ({
              type: "PHYSICAL_COUNT",
              physical_count: {
                catalog_object_id: (u.squareVariationId as string) || idMap.get(`#var-${u.id}`) || (u.id as string),
                state: "IN_STOCK",
                location_id: locationId,
                quantity: String(Math.max(0, parseInt(String(u.qty), 10) || 0)),
                occurred_at: new Date().toISOString(),
              },
            }));
          if (changes.length) {
            await squareFetch("/inventory/changes/batch-create", {
              method: "POST",
              body: { idempotency_key: `inv-${Date.now()}`, changes },
            });
          }
          return json({ ok: true, idMappings: upserted.id_mappings || [] });
        }

        if (action === "adjust") {
          if (!variationId) return json({ error: "variationId required" }, 400);
          const change = quantity != null
            ? { type: "PHYSICAL_COUNT", physical_count: { catalog_object_id: variationId, state: "IN_STOCK", location_id: locationId, quantity: String(Math.max(0, quantity)), occurred_at: new Date().toISOString() } }
            : { type: "ADJUSTMENT", adjustment: { catalog_object_id: variationId, from_state: delta < 0 ? "IN_STOCK" : "NONE", to_state: delta < 0 ? "SOLD" : "IN_STOCK", location_id: locationId, quantity: String(Math.abs(delta || 1)), occurred_at: new Date().toISOString() } };
          await squareFetch("/inventory/changes/batch-create", {
            method: "POST",
            body: { idempotency_key: `adj-${Date.now()}`, changes: [change] },
          });
          return json({ ok: true });
        }

        if (action === "delete") {
          if (!variationId) return json({ error: "variationId required" }, 400);
          await squareFetch(`/catalog/object/${encodeURIComponent(variationId)}`, { method: "DELETE" });
          return json({ ok: true });
        }

        return json({ error: "Unknown action" }, 400);
      }
    }

    // --- /checkout ---
    if (sub === "/checkout" && req.method === "POST") {
      const { email, customer, items, shipping, shippingMethod, discount, creditApplied, redirectUrl } = await req.json();
      if (!Array.isArray(items) || !items.length) return json({ error: "Invalid order items" }, 400);

      const lineItems = items.map((i: Record<string, unknown>) => ({
        name: i.name,
        quantity: String(Math.max(1, parseInt(String(i.qty), 10) || 1)),
        catalog_object_id: i.squareVariationId || i.unitId || undefined,
        base_price_money: {
          amount: Math.round((Number(i.price) || 0) * 100),
          currency: "AUD",
        },
      }));

      if (Number(shipping) > 0) {
        lineItems.push({
          name: shippingMethod || "Shipping",
          quantity: "1",
          catalog_object_id: undefined,
          base_price_money: {
            amount: Math.round(Number(shipping) * 100),
            currency: "AUD",
          },
        });
      }

      const totalDiscount = Math.round(((Number(discount) || 0) + (Number(creditApplied) || 0)) * 100);
      const result = await squareFetch("/online-checkout/payment-links", {
        method: "POST",
        body: {
          idempotency_key: `chk-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
          order: {
            location_id: locationId,
            reference_id: email || customer?.email || undefined,
            line_items: lineItems,
            discounts: totalDiscount > 0
              ? [{ name: "Discount / Store Credit", amount_money: { amount: totalDiscount, currency: "AUD" }, scope: "ORDER" }]
              : undefined,
          },
          checkout_options: {
            ask_for_shipping_address: true,
            redirect_url: redirectUrl || undefined,
          },
          pre_populated_data: email ? { buyer_email: email } : undefined,
        },
      });
      const link = result.payment_link;
      return json({ url: link?.url || link?.long_url, paymentLinkId: link?.id, orderId: link?.order_id });
    }

    // --- /orders ---
    if (sub === "/orders") {
      if (!await isAdminRequest(req)) return json({ error: "Admin authentication required" }, 401);

      if (req.method === "GET") {
        const data = await squareFetch("/orders/search", {
          method: "POST",
          body: {
            location_ids: [locationId],
            query: { sort: { sort_field: "CREATED_AT", sort_order: "DESC" } },
            limit: 100,
          },
        });
        const orders = (data.orders || []).map((o: Record<string, unknown>) => ({
          id: o.id,
          number: o.reference_id || String(o.id).slice(-8).toUpperCase(),
          at: o.created_at,
          createdAt: o.created_at,
          status: String(o.state || "open").toLowerCase(),
          total: ((o.total_money as { amount?: number })?.amount || 0) / 100,
          lines: ((o.line_items as Record<string, unknown>[]) || []).map((l) => ({
            unitId: l.catalog_object_id || l.uid,
            name: l.name,
            qty: parseInt(String(l.quantity || "1"), 10),
            price: ((l.base_price_money as { amount?: number })?.amount || 0) / 100,
          })),
          payments: ((o.tenders as Record<string, unknown>[]) || []).map((t) => ({
            method: t.type === "CASH" ? "cash" : t.type === "CARD" ? "card" : "bank",
            amount: ((t.amount_money as { amount?: number })?.amount || 0) / 100,
          })),
          notes: (o.metadata as { notes?: string })?.notes || "",
        }));
        return json({ orders });
      }

      if (req.method === "POST") {
        const { lines = [], payments = [], notes = "", idempotencyKey } = await req.json();
        if (!lines.length) return json({ error: "No order lines provided" }, 400);

        const orderRes = await squareFetch("/orders", {
          method: "POST",
          body: {
            idempotency_key: idempotencyKey || `pos-ord-${Date.now()}`,
            order: {
              location_id: locationId,
              metadata: notes ? { notes } : undefined,
              line_items: lines.map((l: Record<string, unknown>) => ({
                catalog_object_id: l.squareVariationId || l.unitId || undefined,
                name: l.name || "Item",
                quantity: String(Math.max(1, parseInt(String(l.qty), 10) || 1)),
                base_price_money: {
                  amount: Math.round((Number(l.price) || 0) * 100),
                  currency: "AUD",
                },
              })),
            },
          },
        });
        const order = orderRes.order;

        for (let idx = 0; idx < payments.length; idx++) {
          const p = payments[idx];
          const amt = Math.round(Math.abs(Number(p.amount) || 0) * 100);
          if (amt <= 0) continue;
          const sourceId = p.sourceId || (p.method === "cash" ? "CASH" : "EXTERNAL");
          await squareFetch("/payments", {
            method: "POST",
            body: {
              idempotency_key: `${idempotencyKey || order.id}-pay-${idx}`,
              source_id: sourceId,
              order_id: order.id,
              location_id: locationId,
              amount_money: { amount: amt, currency: "AUD" },
              ...(sourceId === "CASH" ? { cash_details: { buyer_supplied_money: { amount: amt, currency: "AUD" } } } : {}),
              ...(sourceId === "EXTERNAL"
                ? { external_details: { type: p.method === "bank" ? "BANK_TRANSFER" : "OTHER", source: p.method || "POS" } }
                : {}),
            },
          });
        }
        return json({ ok: true, orderId: order.id });
      }
    }

    return json({ error: "Not found" }, 404);
  } catch (e) {
    return json({ error: (e as Error).message }, 500);
  }
});
