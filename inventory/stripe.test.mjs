// The Edge Function handlers, with real Stripe signatures, a fake Stripe API and the real database rules.
import test, { after, before, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import Stripe from '../frontend/node_modules/stripe/esm/stripe.esm.node.js';
import { createDatabase } from './testDatabase.mjs';
import { ShopperError } from './supabase/functions/_shared/http.ts';
import { handleCheckout } from './supabase/functions/checkout/handler.ts';
import { handleStorefront } from './supabase/functions/storefront/handler.ts';
import { handleWebhook } from './supabase/functions/stripe-webhook/handler.ts';

const SECRET = 'whsec_test';
const sdk = new Stripe('sk_test_unused');
let db;
let store;
let stripe;
let deps;
let item;

// The same calls as _shared/store.ts, straight to Postgres.
const connect = () => {
  const service = (task) => db.as('service_role', null, task);
  const shopper = (e) => { throw e.code === 'DB001' ? new ShopperError(e.message) : e; };
  return {
    status: () => service(() => db.one('select is_open, notice from online_store')),
    shippingRates: () => service(() => db.rows('select id, name, amount from online_shipping_rates order by position')),
    listings: (from, to, unpriced) => service(() => db.rows(`select id, name, unit_amount, available from ${unpriced ? 'online_catalogue' : 'online_listings'} offset $1 limit $2`, [from, to - from + 1])),
    beginOrder: async (...args) => (await service(() => db.one('select begin_online_order($1, $2, $3) as id', [args[0], JSON.stringify(args[1]), args[2]])).catch(shopper)).id,
    findOrder: async (column, value) => {
      const order = await db.one(`select * from online_orders where ${column} = $1`, [value]);
      return order ? { ...order, items: await db.rows('select * from online_order_items where order_id = $1', [order.id]) } : null;
    },
    attachSession: (id, session) => db.rows('update online_orders set stripe_session_id = $2 where id = $1', [id, session]),
    settle: async (id, outcome, details = {}) => (await service(() => db.one('select settle_online_order($1, $2, $3) as s', [id, outcome, JSON.stringify(details)]))).s,
  };
};

function fakeStripe() {
  const sessions = new Map();
  const byKey = new Map();
  return {
    sessions,
    webhooks: sdk.webhooks,
    checkout: { sessions: {
      async create(params, { idempotencyKey }) {
        if (byKey.has(idempotencyKey)) return byKey.get(idempotencyKey);
        const lines = params.line_items.reduce((sum, l) => sum + l.quantity * l.price_data.unit_amount, 0);
        const id = 'cs_test_' + randomUUID().replaceAll('-', '');
        const session = {
          id, params, url: 'https://checkout.stripe.com/' + id, metadata: params.metadata, status: 'open', payment_status: 'unpaid',
          amount_total: lines + params.shipping_options[0].shipping_rate_data.fixed_amount.amount, payment_intent: null,
        };
        sessions.set(id, session);
        byKey.set(idempotencyKey, session);
        return session;
      },
      async retrieve(id) { return sessions.get(id); },
      async expire(id) {
        if (sessions.get(id).status !== 'open') throw new Error('not open');
        sessions.get(id).status = 'expired';
      },
    } },
  };
}

before(async () => { db = await createDatabase(); store = connect(); });
after(() => db.close());
beforeEach(async () => {
  await db.rows('delete from online_orders');
  await db.rows('delete from sales');
  await db.rows('delete from items');
  await db.rows('update online_store set is_open = true');
  item = (await db.one(`insert into items (sku, name, qty, cost, price) values ('PK-1', 'Umbreon', 1, 10, 20) returning id`)).id;
  stripe = fakeStripe();
  deps = { stripe, store, siteUrl: 'https://shop.test', webhookSecret: SECRET, cryptoProvider: Stripe.createSubtleCryptoProvider() };
});

const call = async (method, body, query = '') => {
  const res = await handleCheckout(new Request('https://x.test/checkout' + query, { method, body: body && JSON.stringify(body) }), deps);
  return res.json();
};
const start = async (checkoutKey = randomUUID(), extra = {}) => {
  const result = await call('POST', { checkoutKey, items: [{ itemId: item, qty: 1 }], shippingRate: 'standard', ...extra });
  return { checkoutKey, ...result, session: [...stripe.sessions.values()].at(-1) };
};
const deliver = async (type, object, secret = SECRET) => {
  const payload = JSON.stringify({ id: 'evt_1', object: 'event', type, data: { object } });
  const signature = await sdk.webhooks.generateTestHeaderStringAsync({ payload, secret });
  return handleWebhook(new Request('https://x.test/w', { method: 'POST', body: payload, headers: { 'stripe-signature': signature } }), deps);
};
const complete = (session) => Object.assign(session, {
  status: 'complete', payment_status: 'paid', payment_intent: 'pi_' + session.id,
  customer_details: { email: 'buyer@example.com', name: 'Buyer' },
  collected_information: { shipping_details: { name: 'Buyer', address: { line1: '1 Test St', postal_code: '2000' } } },
});
const only = () => db.one('select * from online_orders');

test('the session is priced from the database, whatever the browser sends', async () => {
  const { session, url } = await start(undefined, { items: [{ itemId: item, qty: 1, price: 0.01, unit_amount: 1 }] });
  assert.equal(url, session.url);
  assert.equal(session.params.line_items[0].price_data.unit_amount, 2065);
  assert.equal(session.amount_total, (await only()).total_amount);
  assert.deepEqual(session.params.shipping_address_collection, { allowed_countries: ['AU'] });
  assert.ok(session.params.expires_at > Date.now() / 1000 + 30 * 60);
});

test('a double tap opens one session', async () => {
  const first = await start();
  const second = await start(first.checkoutKey);
  assert.equal(first.url, second.url);
  assert.equal(stripe.sessions.size, 1);
});

test('malformed requests never reach the database', async () => {
  for (const body of [null, {}, { checkoutKey: 'x' }, { checkoutKey: randomUUID(), shippingRate: 'standard', items: [{ itemId: item, qty: 0.5 }] }]) {
    await assert.rejects(call('POST', body), ShopperError);
  }
});

test('if Stripe is unavailable the stock is freed', async () => {
  stripe.checkout.sessions.create = async () => { throw new Error('down'); };
  await assert.rejects(start(), /down/);
  assert.equal((await store.listings(0, 10)).length, 1);
});

test('payment is fulfilled once by repeated webhooks and the confirmation page', async () => {
  const { session } = await start();
  complete(session);
  await deliver('checkout.session.completed', { id: session.id });
  await deliver('checkout.session.completed', { id: session.id });
  const receipt = await call('GET', null, '?session_id=' + session.id);
  assert.equal(receipt.status, 'paid');
  assert.ok(!JSON.stringify(receipt).includes('buyer@example.com'));
  assert.equal((await only()).customer.address.postal_code, '2000');
  assert.equal((await db.rows('select 1 from sales')).length, 1);
});

test('the confirmation page fulfils if it loads before the webhook', async () => {
  const { session } = await start();
  complete(session);
  assert.equal((await call('GET', null, '?session_id=' + session.id)).status, 'paid');
});

test('a forged signature is refused and changes nothing', async () => {
  const { session } = await start();
  complete(session);
  const res = await deliver('checkout.session.completed', { id: session.id }, 'whsec_wrong');
  assert.equal(res.status, 400);
  assert.equal((await only()).status, 'pending');
});

test('sessions from elsewhere on the Stripe account are ignored', async () => {
  stripe.sessions.set('cs_test_other', { id: 'cs_test_other', metadata: {}, status: 'complete', payment_status: 'paid' });
  assert.equal((await deliver('checkout.session.completed', { id: 'cs_test_other' })).status, 200);
});

test('going back to the bag closes the session and frees the stock', async () => {
  const { checkoutKey, session } = await start();
  assert.equal((await call('DELETE', { checkoutKey })).status, 'expired');
  assert.equal(session.status, 'expired');
  assert.equal((await store.listings(0, 10)).length, 1);
});

test('cancelling just after paying keeps the order', async () => {
  const { checkoutKey, session } = await start();
  complete(session);
  assert.equal((await call('DELETE', { checkoutKey })).status, 'paid');
});

test('if the card has gone the payment is refunded, and a retry does not refund twice', async () => {
  const { session } = await start();
  complete(session);
  await db.rows('update items set qty = 0');
  const refunds = [];
  let failures = 1;
  stripe.refunds = { async create(params, options) {
    refunds.push(options.idempotencyKey);
    if (failures-- > 0) throw new Error('network');
    return { status: 'succeeded', amount: session.amount_total };
  } };
  await assert.rejects(deliver('checkout.session.completed', { id: session.id }), /network/);
  assert.equal((await only()).status, 'refund_due');
  await deliver('checkout.session.completed', { id: session.id });
  await deliver('checkout.session.completed', { id: session.id });
  assert.equal((await only()).status, 'refunded');
  assert.equal(refunds.length, 2);
  assert.equal(new Set(refunds).size, 1);
});

test('delayed payments wait, then settle', async () => {
  const { session } = await start();
  Object.assign(session, { status: 'complete', payment_status: 'unpaid' });
  await deliver('checkout.session.completed', { id: session.id });
  assert.equal((await only()).status, 'processing');
  await deliver('checkout.session.async_payment_failed', { id: session.id, metadata: session.metadata });
  assert.equal((await only()).status, 'failed');
});

test('a refund in the Stripe Dashboard is recorded', async () => {
  const { session } = await start();
  complete(session);
  await deliver('checkout.session.completed', { id: session.id });
  await deliver('charge.refunded', { payment_intent: session.payment_intent, amount_refunded: session.amount_total });
  assert.equal((await only()).status, 'refunded');
});

test('the public catalogue shows the online price and no costs', async () => {
  const res = await handleStorefront(new Request('https://x.test/storefront'), { store });
  const body = await res.json();
  assert.equal(body.listings[0].unit_amount, 2065);
  assert.equal(body.hasMore, false);
  assert.ok(!/cost|unit_fee/.test(JSON.stringify(body)));

  await db.rows('update items set price = 0 where id = $1', [item]);
  const listed = async (query) => (await (await handleStorefront(new Request(`https://x.test/storefront${query}`), { store })).json()).listings;
  assert.deepEqual(await listed(''), []);
  assert.equal((await listed('?unpriced=1'))[0].unit_amount, null);
});
