// Vercel serverless function: read and mutate Square Catalog + Inventory as Daybreak units.
import { getSquareConfig, squareFetch, toDaybreakUnit, toSquareCatalogObject } from './_client.js';

export default async function handler(req, res) {
  const cfg = getSquareConfig();
  if (!cfg.configured) {
    return res.status(501).json({ error: 'Square is not configured (set SQUARE_ACCESS_TOKEN and SQUARE_LOCATION_ID)' });
  }

  if (req.method === 'GET') {
    try {
      const includePrivate = req.query?.admin === '1';
      const items = [];
      let cursor;
      do {
        const page = await squareFetch('/catalog/search', {
          method: 'POST',
          body: { object_types: ['ITEM'], cursor, limit: 100 },
        });
        if (page.objects) items.push(...page.objects);
        cursor = page.cursor;
      } while (cursor);

      const variationIds = [];
      for (const item of items) {
        for (const v of item.item_data?.variations || []) variationIds.push(v.id);
      }

      const countsByVar = new Map();
      for (let i = 0; i < variationIds.length; i += 100) {
        const chunk = variationIds.slice(i, i + 100);
        const inv = await squareFetch('/inventory/counts/batch-retrieve', {
          method: 'POST',
          body: { catalog_object_ids: chunk, location_ids: [cfg.locationId] },
        });
        for (const c of inv.counts || []) {
          if (c.state === 'IN_STOCK') countsByVar.set(c.catalog_object_id, c);
        }
      }

      const units = [];
      for (const item of items) {
        for (const v of item.item_data?.variations || []) {
          const u = toDaybreakUnit(item, v, countsByVar.get(v.id), { includePrivate });
          if (includePrivate || (u.published && u.status !== 'archived')) units.push(u);
        }
      }
      return res.status(200).json({ units });
    } catch (e) {
      return res.status(500).json({ error: e.message });
    }
  }

  if (req.method === 'POST') {
    try {
      const { action, unit, units = [], variationId, quantity, delta, locationId } = req.body || {};
      const loc = locationId || cfg.locationId;

      if (action === 'upsert') {
        const list = unit ? [unit] : units;
        if (!list.length) return res.status(400).json({ error: 'No units provided' });
        const objects = list.map((u) => toSquareCatalogObject(u, loc));
        const upserted = await squareFetch('/catalog/batch-upsert', {
          method: 'POST',
          body: { idempotency_key: `upsert-${Date.now()}`, batches: [{ objects }] },
        });
        const idMap = new Map((upserted.id_mappings || []).map((m) => [m.client_object_id, m.object_id]));

        const changes = list
          .filter((u) => u.qty != null)
          .map((u) => ({
            type: 'PHYSICAL_COUNT',
            physical_count: {
              catalog_object_id: u.squareVariationId || idMap.get(`#var-${u.id}`) || u.id,
              state: 'IN_STOCK',
              location_id: loc,
              quantity: String(Math.max(0, parseInt(u.qty, 10) || 0)),
              occurred_at: new Date().toISOString(),
            },
          }));
        if (changes.length) {
          await squareFetch('/inventory/changes/batch-create', {
            method: 'POST',
            body: { idempotency_key: `inv-${Date.now()}`, changes },
          });
        }
        return res.status(200).json({ ok: true, idMappings: upserted.id_mappings || [] });
      }

      if (action === 'adjust') {
        if (!variationId) return res.status(400).json({ error: 'variationId required' });
        const change = quantity != null
          ? { type: 'PHYSICAL_COUNT', physical_count: { catalog_object_id: variationId, state: 'IN_STOCK', location_id: loc, quantity: String(Math.max(0, quantity)), occurred_at: new Date().toISOString() } }
          : { type: 'ADJUSTMENT', adjustment: { catalog_object_id: variationId, from_state: delta < 0 ? 'IN_STOCK' : 'NONE', to_state: delta < 0 ? 'SOLD' : 'IN_STOCK', location_id: loc, quantity: String(Math.abs(delta || 1)), occurred_at: new Date().toISOString() } };
        await squareFetch('/inventory/changes/batch-create', {
          method: 'POST',
          body: { idempotency_key: `adj-${Date.now()}`, changes: [change] },
        });
        return res.status(200).json({ ok: true });
      }

      if (action === 'delete') {
        if (!variationId) return res.status(400).json({ error: 'variationId required' });
        await squareFetch(`/catalog/object/${encodeURIComponent(variationId)}`, { method: 'DELETE' });
        return res.status(200).json({ ok: true });
      }

      return res.status(400).json({ error: 'Unknown action' });
    } catch (e) {
      return res.status(500).json({ error: e.message });
    }
  }

  return res.status(405).end();
}
