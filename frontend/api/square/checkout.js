// Vercel serverless function: create a Square Checkout Payment Link in AUD.
// Square manages the checkout flow, payment, and inventory decrement.
import { getSquareConfig, squareFetch } from './_client.js';

export default async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).end();
  const cfg = getSquareConfig();
  if (!cfg.configured) {
    return res.status(501).json({ error: 'Square is not configured' });
  }

  const { email, customer, items, shipping, shippingMethod, discount, creditApplied, redirectUrl } = req.body || {};
  if (!Array.isArray(items) || !items.length) {
    return res.status(400).json({ error: 'Invalid order items' });
  }

  try {
    const lineItems = items.map((i) => ({
      name: i.name,
      quantity: String(Math.max(1, parseInt(i.qty, 10) || 1)),
      catalog_object_id: i.squareVariationId || i.unitId || undefined,
      base_price_money: {
        amount: Math.round((Number(i.price) || 0) * 100),
        currency: 'AUD',
      },
    }));

    if (Number(shipping) > 0) {
      lineItems.push({
        name: shippingMethod || 'Shipping',
        quantity: '1',
        base_price_money: {
          amount: Math.round(Number(shipping) * 100),
          currency: 'AUD',
        },
      });
    }

    const totalDiscount = Math.round(((Number(discount) || 0) + (Number(creditApplied) || 0)) * 100);
    const body = {
      idempotency_key: `chk-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      order: {
        location_id: cfg.locationId,
        reference_id: email || customer?.email || undefined,
        line_items: lineItems,
        discounts: totalDiscount > 0 ? [{
          name: 'Discount / Store Credit',
          amount_money: { amount: totalDiscount, currency: 'AUD' },
          scope: 'ORDER',
        }] : undefined,
      },
      checkout_options: {
        ask_for_shipping_address: true,
        redirect_url: redirectUrl || undefined,
      },
      pre_populated_data: email ? { buyer_email: email } : undefined,
    };

    const result = await squareFetch('/online-checkout/payment-links', { method: 'POST', body });
    const link = result.payment_link;
    return res.status(200).json({
      url: link?.url || link?.long_url,
      paymentLinkId: link?.id,
      orderId: link?.order_id,
    });
  } catch (e) {
    return res.status(500).json({ error: e.message });
  }
}
