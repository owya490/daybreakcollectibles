// Shared Square REST API v2 helper for Vercel serverless functions.
// Env: SQUARE_ACCESS_TOKEN, SQUARE_LOCATION_ID, SQUARE_ENVIRONMENT (production | sandbox).

const SQUARE_VERSION = '2025-01-23';

export function getSquareConfig() {
  const token = process.env.SQUARE_ACCESS_TOKEN;
  const locationId = process.env.SQUARE_LOCATION_ID;
  const baseUrl = process.env.SQUARE_ENVIRONMENT === 'sandbox'
    ? 'https://connect.squareupsandbox.com/v2'
    : 'https://connect.squareup.com/v2';
  return { token, locationId, baseUrl, configured: !!(token && locationId) };
}

export async function squareFetch(path, { method = 'GET', body } = {}) {
  const { token, baseUrl } = getSquareConfig();
  if (!token) throw new Error('SQUARE_ACCESS_TOKEN is not configured');
  const res = await fetch(`${baseUrl}${path}`, {
    method,
    headers: {
      Authorization: `Bearer ${token}`,
      'Square-Version': SQUARE_VERSION,
      'Content-Type': 'application/json',
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const detail = data?.errors?.map((e) => e.detail || e.code).join('; ') || `Square HTTP ${res.status}`;
    throw new Error(detail);
  }
  return data;
}

/** Parse Daybreak metadata stored in Square item/variation custom_attribute_values or description. */
function parseMeta(obj) {
  const attrs = obj?.custom_attribute_values || {};
  const metaRaw = attrs['daybreak_meta']?.string_value;
  if (metaRaw) {
    try { return JSON.parse(metaRaw); } catch { /* ignore */ }
  }
  return {};
}

/** Map a Square CatalogItem + CatalogItemVariation + inventory count into a Daybreak unit. */
export function toDaybreakUnit(item, variation, countObj, { includePrivate = false } = {}) {
  const vData = variation.item_variation_data || {};
  const iData = item.item_data || {};
  const meta = { ...parseMeta(item), ...parseMeta(variation) };
  const qty = countObj ? Math.max(0, parseInt(countObj.quantity || '0', 10)) : 0;
  const ask = vData.price_money?.amount != null ? vData.price_money.amount / 100 : 0;
  const published = meta.published !== undefined ? !!meta.published : !item.is_deleted;
  const status = meta.status || (qty > 0 ? 'available' : 'sold');

  const unit = {
    id: variation.id,
    squareCatalogId: item.id,
    squareVariationId: variation.id,
    squareVersion: variation.version,
    productId: meta.productId || item.id,
    sku: vData.sku || variation.id,
    name: iData.name || '',
    variant: vData.name && vData.name !== 'Regular' ? vData.name : (meta.variant || ''),
    condition: meta.condition || '',
    grade: meta.grade || '',
    cert: meta.cert || '',
    ask,
    qty,
    status,
    published,
    locationId: countObj?.location_id || meta.locationId || process.env.SQUARE_LOCATION_ID || '',
    images: meta.images || [],
    reservations: [], // Reservations/holds are no longer managed in Daybreak; Square enforces stock at checkout.
    updatedAt: variation.updated_at || item.updated_at || new Date().toISOString(),
  };

  if (includePrivate) {
    unit.cost = meta.cost ?? 0;
    unit.notes = meta.notes || '';
    unit.acquiredAt = meta.acquiredAt || variation.created_at || null;
  }
  return unit;
}

/** Build a Square CatalogObject (ITEM + single ITEM_VARIATION) from a Daybreak unit payload. */
export function toSquareCatalogObject(unit, locationId) {
  const itemId = unit.squareCatalogId || `#item-${unit.id || Date.now()}`;
  const varId = unit.squareVariationId || `#var-${unit.id || Date.now()}`;
  const meta = {
    productId: unit.productId,
    condition: unit.condition || '',
    grade: unit.grade || '',
    cert: unit.cert || '',
    variant: unit.variant || '',
    published: unit.published !== false,
    status: unit.status || 'available',
    cost: unit.cost ?? 0,
    notes: unit.notes || '',
    locationId: unit.locationId || locationId,
    images: unit.images || [],
    acquiredAt: unit.acquiredAt || null,
  };

  return {
    type: 'ITEM',
    id: itemId,
    present_at_location_ids: locationId ? [locationId] : undefined,
    item_data: {
      name: unit.name || unit.sku || 'Pokémon Card',
      description: [unit.grade ? `PSA ${unit.grade}` : unit.condition, unit.cert ? `Cert #${unit.cert}` : ''].filter(Boolean).join(' · '),
      variations: [
        {
          type: 'ITEM_VARIATION',
          id: varId,
          present_at_location_ids: locationId ? [locationId] : undefined,
          custom_attribute_values: {
            daybreak_meta: {
              name: 'daybreak_meta',
              type: 'STRING',
              string_value: JSON.stringify(meta),
            },
          },
          item_variation_data: {
            item_id: itemId,
            name: unit.variant || (unit.grade ? `PSA ${unit.grade}` : 'Regular'),
            sku: unit.sku || undefined,
            pricing_type: 'FIXED_PRICING',
            price_money: {
              amount: Math.round((Number(unit.ask) || 0) * 100),
              currency: 'AUD',
            },
            track_inventory: true,
          },
        },
      ],
    },
  };
}
