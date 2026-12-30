// Database rules for online sales, run against the real migrations.
import test, { after, before, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { createDatabase } from './testDatabase.mjs';

const STAFF = 'inventory@daybreak.invalid';
let db;
let show;

before(async () => { db = await createDatabase(); });
after(() => db.close());
beforeEach(async () => {
  await db.rows('delete from online_orders');
  await db.rows('delete from sales');
  await db.rows('delete from items');
  await db.rows('delete from shows');
  await db.rows('update online_store set is_open = true');
  show = (await db.one(`insert into shows (name, event_date) values ('Hooby', '2026-12-31') returning id`)).id;
});

const addItem = async ({ qty = 1, cost = 10, price = 20 } = {}) =>
  (await db.one('insert into items (sku, name, qty, cost, price) values ($1, $2, $3, $4, $5) returning id',
    [randomUUID(), 'Umbreon', qty, cost, price])).id;
const available = async (id) =>
  (await db.one('select available from online_listings where id = $1', [id]))?.available ?? 0;
const begin = async (lines, key = randomUUID(), rate = 'standard') =>
  (await db.as('service_role', null, () => db.one('select begin_online_order($1, $2, $3) as id',
    [key, JSON.stringify(lines), rate]))).id;
const order = (id) => db.one('select * from online_orders where id = $1', [id]);
const settle = async (id, outcome, details = {}) =>
  (await db.as('service_role', null, () => db.one('select settle_online_order($1, $2, $3) as status',
    [id, outcome, JSON.stringify(details)]))).status;
const pay = async (id) =>
  settle(id, 'paid', { amountTotal: (await order(id)).total_amount, paymentIntentId: 'pi_' + id });
const pack = async (lines, showId = show) =>
  (await db.as('authenticated', STAFF, () => db.one('select pack_for_show($1, $2) as result',
    [showId, JSON.stringify(lines)]))).result;
const sellInPerson = (item, showId = null, id = randomUUID()) =>
  db.as('authenticated', STAFF, () => db.one('select record_sale_or_trade($1)', [JSON.stringify({
    id, sale_date: '2026-12-31', show_id: showId, item_id: item, name: 'Umbreon', qty: 1, unit_price: 20,
  })])).then(() => id);
const stock = async (id) => (await db.one('select qty from items where id = $1', [id])).qty;

test('only items priced above cost are listed', async () => {
  const profitable = await addItem();
  const atCost = await addItem({ price: 10 });
  const pending = await addItem({ cost: null });
  const none = await addItem({ qty: 0 });
  assert.deepEqual(await Promise.all([profitable, atCost, pending, none].map(available)), [1, 0, 0, 0]);
});

test('unpriced stock is shown without a price, and cannot be bought', async () => {
  const priced = await addItem();
  const unpriced = await addItem({ price: 0 });
  const belowCost = await addItem({ price: 5 });
  await addItem({ price: 0, qty: 0 });
  const shown = await db.as('service_role', null, () => db.rows('select id, unit_amount from online_catalogue'));
  const amounts = Object.fromEntries(shown.map((row) => [row.id, row.unit_amount]));
  assert.deepEqual(amounts, { [priced]: 2065, [unpriced]: null });
  for (const item of [unpriced, belowCost]) {
    await assert.rejects(begin([{ itemId: priced, qty: 1 }, { itemId: item, qty: 1 }]), { code: 'DB001' });
  }
  assert.equal((await db.rows('select 1 from online_orders')).length, 0);
  await db.rows('update items set price = 20 where id = $1', [unpriced]);
  assert.equal((await db.one('select unit_amount from online_catalogue where id = $1', [unpriced])).unit_amount, 2065);
});

test('the online price leaves the list price after the Stripe fee', async () => {
  for (const price of [0.5, 1, 19.99, 260, 1450]) {
    const { cents } = await db.one('select online_price($1, 0.0165, 30) as cents', [price]);
    const left = cents - (cents * 0.0165 + 30);
    assert.ok(left >= price * 100 - 1e-6 && left < price * 100 + 1, `${price} -> ${cents}`);
  }
});

test('checkout holds stock, and a second shopper cannot take the last copy', async () => {
  const item = await addItem();
  await begin([{ itemId: item, qty: 1 }]);
  assert.equal(await available(item), 0);
  await assert.rejects(begin([{ itemId: item, qty: 1 }]), { code: 'DB001' });
});

test('the same checkout key returns the same order', async () => {
  const item = await addItem({ qty: 3 });
  const key = randomUUID();
  assert.equal(await begin([{ itemId: item, qty: 1 }], key), await begin([{ itemId: item, qty: 1 }], key));
  assert.equal(await available(item), 2);
});

test('totals come from the database, with free shipping over the threshold', async () => {
  const cheap = await order(await begin([{ itemId: await addItem(), qty: 1 }]));
  assert.equal(cheap.total_amount, 2065 + 1200);
  const large = await order(await begin([{ itemId: await addItem({ price: 400 }), qty: 1 }]));
  assert.equal(large.shipping_amount, 0);
  assert.equal(large.total_amount, 40702);
});

test('a refused order leaves nothing behind', async () => {
  const item = await addItem();
  await assert.rejects(begin([{ itemId: item, qty: 2 }]), /Only 1 of Umbreon left/);
  await assert.rejects(begin([{ itemId: item, qty: 5 }, { itemId: item, qty: -4 }]), /quantities/);
  await assert.rejects(begin([{ itemId: item, qty: 1 }], undefined, 'nope'), /delivery/);
  await db.rows('update online_store set is_open = false');
  await assert.rejects(begin([{ itemId: item, qty: 1 }]), /closed/);
  assert.equal((await db.one('select count(*)::int as n from online_orders')).n, 0);
});

test('payment deducts stock and records one sale, however often it is reported', async () => {
  const item = await addItem({ qty: 2 });
  const id = await begin([{ itemId: item, qty: 1 }]);
  assert.deepEqual([await pay(id), await pay(id)], ['paid', 'paid']);
  assert.equal(await stock(item), 1);
  const sales = await db.rows('select * from sales where online_order_id = $1', [id]);
  assert.equal(sales.length, 1);
  assert.equal(sales[0].payment_method, 'card');
  assert.equal(Number(sales[0].unit_price) - Number(sales[0].unit_fee), 20);
  assert.equal(await settle(id, 'expired'), 'paid', 'a late expiry cannot undo a payment');
});

test('an amount that does not match the order is refused', async () => {
  const id = await begin([{ itemId: await addItem(), qty: 1 }]);
  await assert.rejects(settle(id, 'paid', { amountTotal: 1, paymentIntentId: 'pi_x' }), /expected/);
  assert.equal((await order(id)).status, 'pending');
});

test('an expired session or a lapsed hold frees the stock', async () => {
  const item = await addItem();
  await settle(await begin([{ itemId: item, qty: 1 }]), 'expired');
  assert.equal(await available(item), 1);
  const id = await begin([{ itemId: item, qty: 1 }]);
  await db.rows(`update online_orders set hold_expires_at = now() - interval '1 second' where id = $1`, [id]);
  assert.equal(await available(item), 1);
});

test('a delayed payment keeps its hold until it succeeds or fails', async () => {
  const item = await addItem();
  const id = await begin([{ itemId: item, qty: 1 }]);
  await settle(id, 'processing');
  await db.rows(`update online_orders set hold_expires_at = now() - interval '1 day' where id = $1`, [id]);
  assert.equal(await available(item), 0);
  await settle(id, 'failed');
  assert.equal(await available(item), 1);
});

test('a card sold in person during checkout is refunded, not oversold', async () => {
  const item = await addItem();
  const id = await begin([{ itemId: item, qty: 1 }]);
  await sellInPerson(item);
  assert.equal(await pay(id), 'refund_due');
  assert.equal(await stock(item), 0);
  assert.equal((await db.rows('select 1 from sales where online_order_id = $1', [id])).length, 0);
  assert.equal(await settle(id, 'refunded', { refundedAmount: (await order(id)).total_amount }), 'refunded');
});

test('an item deleted during checkout is refunded', async () => {
  const item = await addItem();
  const id = await begin([{ itemId: item, qty: 1 }]);
  await db.rows('delete from items where id = $1', [item]);
  assert.equal(await pay(id), 'refund_due');
});

test('a partial refund keeps the order open', async () => {
  const id = await begin([{ itemId: await addItem(), qty: 1 }]);
  await pay(id);
  assert.equal(await settle(id, 'refunded', { refundedAmount: 500 }), 'paid');
  assert.equal((await order(id)).refunded_amount, 500);
});

test('labelling for a show takes those copies offline and leaves the rest', async () => {
  const item = await addItem({ qty: 3 });
  await pack([{ itemId: item, qty: 2 }]);
  assert.equal(await available(item), 1);
  await pack([{ itemId: item, qty: 2 }]);
  assert.equal(await available(item), 1, 'reprinting does not count twice');

  const sale = await sellInPerson(item, show);
  assert.equal(await available(item), 1, 'a show sale uses a labelled copy');
  await pack([{ itemId: item, qty: 1 }]);
  assert.equal(await available(item), 1, 'reprinting after a sale does not count twice');
  await db.as('authenticated', STAFF, () => db.rows('select void_sale($1)', [sale]));
  assert.equal(await available(item), 1, 'voiding returns it to the show');

  await db.as('authenticated', STAFF, () => db.rows('delete from show_stock where show_id = $1', [show]));
  assert.equal(await available(item), 3, 'ending the show puts everything back');
});

test('a copy being paid for online cannot be set aside for a show', async () => {
  const item = await addItem();
  const id = await begin([{ itemId: item, qty: 1 }]);
  assert.deepEqual(await pack([{ itemId: item, qty: 1 }]), [{ itemId: item, requested: 1, packed: 0 }]);
  assert.equal(await pay(id), 'paid');
});

test('a page opened before a sale cannot overwrite the new stock count', async () => {
  const item = await addItem({ qty: 2 });
  const save = (version) => db.as('authenticated', STAFF, () =>
    db.rows('update items set qty = 2, price = 25, version = $2 where id = $1', [item, version]));
  const { version } = await db.one('select version from items where id = $1', [item]);
  await pay(await begin([{ itemId: item, qty: 1 }]));
  await assert.rejects(save(version), { code: 'PT409' });
  assert.equal(await stock(item), 1);
});

test('photos show on the shop, and only staff can add or remove them', async () => {
  const item = await addItem();
  const path = `${item}/front.jpg`;
  await db.rows('update items set photos = $2 where id = $1', [item, [path]]);
  assert.deepEqual((await db.one('select photos from online_listings where id = $1', [item])).photos, [path]);
  await assert.rejects(db.rows('update items set photos = $2 where id = $1', [item, Array(7).fill(path)]), /items_photos_limit/);

  const upload = () => db.rows(`insert into storage.objects (bucket_id, name) values ('item-photos', $1)`, [path]);
  await db.rows('grant all on storage.objects to authenticated');
  await assert.rejects(db.as('authenticated', 'stranger@example.com', upload), /row-level security/);
  await db.as('authenticated', STAFF, upload);
});

test('a cert number belongs to one slab', async () => {
  const [one, two] = [await addItem(), await addItem()];
  const certify = (id) => db.rows(`update items set grader = 'PSA', grade = '10', cert = '12345678' where id = $1`, [id]);
  await certify(one);
  await assert.rejects(certify(two), /items_cert_key/);
  await assert.rejects(db.rows('update items set qty = 2 where id = $1', [one]), /items_cert_single/);
});

test('shoppers and stray accounts are locked out', async () => {
  const item = await addItem();
  for (const [role, email] of [['anon', null], ['authenticated', 'stranger@example.com']]) {
    await db.as(role, email, async () => {
      for (const table of ['items', 'sales', 'shows', 'settings', 'online_orders', 'online_store', 'show_stock', 'staff', 'online_listings', 'online_catalogue']) {
        const seen = await db.rows(`select * from ${table}`).catch((e) => { assert.match(e.message, /permission denied/); return []; });
        assert.equal(seen.length, 0, `${role} can read ${table}`);
      }
      await assert.rejects(db.rows('select begin_online_order($1, $2, $3)', [randomUUID(), '[]', 'standard']), /permission denied/);
      await assert.rejects(db.rows(`select settle_online_order($1, 'paid')`, [randomUUID()]), /permission denied/);
    });
  }
  for (const table of ['items', 'online_listings', 'online_catalogue']) {
    assert.equal((await db.as('authenticated', STAFF, () => db.rows(`select * from ${table}`))).length, 1);
  }
  await db.as('authenticated', STAFF, () =>
    assert.rejects(db.rows(`select settle_online_order($1, 'paid')`, [item]), /permission denied/));
});
