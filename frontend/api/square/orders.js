// Vercel serverless function: list Square Orders (transactions) and record POS sales in Square.
import { getSquareConfig, squareFetch } from './_client.js';

export default async function handler(req, res) {
  const cfg = getSquareConfig();
  if (!cfg.configured) {
    return res.status(501).json({ error: 'Square is not configured' });
  }

  if (req.method === 'GET') {
    try {
      const data = await squareFetch('/orders/search', {
        method: 'POST',
        body: {
          location_ids: [cfg.locationId],
          query: {
            sort: { sort_field: 'CREATED_AT', sort_order: 'DESC' },
          },
          limit: 100,
        },
      });
      const orders = (data.orders || []).map((o) => ({
        id: o.id,
        number: o.reference_id || o.id.slice(-8).toUpperCase(),
        at: o.created_at,
        createdAt: o.created_at,
        status: o.state?.toLowerCase() || 'open',
        total: (o.total_money?.amount || 0) / 100,
        lines: (o.line_items || []).map((l) => ({
          unitId: l.catalog_object_id || l.uid,
          name: l.name,
          qty: parseInt(l.quantity || '1', 10),
          price: (l.base_price_money?.amount || 0) / 100,
        })),
        payments: (o.tenders || []).map((t) => ({
          method: t.type === 'CASH' ? 'cash' : t.type === 'CARD' ? 'card' : 'bank',
          amount: (t.amount_money?.amount || 0) / 100,
        })),
        notes: o.metadata?.notes || '',
      }));
      return res.status(200).json({ orders });
    } catch (e) {
      return res.status(500).json({ error: e.message });
    }
  }

  if (req.method === 'POST') {
    try {
      const { lines = [], payments = [], notes = '', idempotencyKey } = req.body || {};
      if (!lines.length) return res.status(400).json({ error: 'No order lines provided' });

      const orderRes = await squareFetch('/orders', {
        method: 'POST',
        body: {
          idempotency_key: idempotencyKey || `pos-ord-${Date.now()}`,
          order: {
            location_id: cfg.locationId,
            metadata: notes ? { notes } : undefined,
            line_items: lines.map((l) => ({
              catalog_object_id: l.squareVariationId || l.unitId || undefined,
              name: l.name || 'Item',
              quantity: String(Math.max(1, parseInt(l.qty, 10) || 1)),
              base_price_money: {
                amount: Math.round((Number(l.price) || 0) * 100),
                currency: 'AUD',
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
        const sourceId = p.sourceId || (p.method === 'cash' ? 'CASH' : 'EXTERNAL');
        await squareFetch('/payments', {
          method: 'POST',
          body: {
            idempotency_key: `${idempotencyKey || order.id}-pay-${idx}`,
            source_id: sourceId,
            order_id: order.id,
            location_id: cfg.locationId,
            amount_money: { amount: amt, currency: 'AUD' },
            ...(sourceId === 'CASH' ? { cash_details: { buyer_supplied_money: { amount: amt, currency: 'AUD' } } } : {}),
            ...(sourceId === 'EXTERNAL' ? { external_details: { type: p.method === 'bank' ? 'BANK_TRANSFER' : 'OTHER', source: p.method || 'POS' } } : {}),
          },
        });
      }

      return res.status(200).json({ ok: true, orderId: order.id });
    } catch (e) {
      return res.status(500).json({ error: e.message });
    }
  }

  return res.status(405).end();
}
