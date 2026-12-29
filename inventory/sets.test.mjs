// Database rules for sets, run against the real migrations.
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
  for (const table of ['online_orders', 'sales', 'set_pieces', 'items', 'shows']) await db.rows(`delete from ${table}`);
  await db.rows('update online_store set is_open = true');
  show = (await db.one(`insert into shows (name, event_date) values ('Hooby', '2026-12-31') returning id`)).id;
});

const staff = (sql, params) => db.as('authenticated', STAFF, () => db.one(sql, params));
const shopper = (sql, params) => db.as('service_role', null, () => db.one(sql, params));
const addItem = async ({ qty = 1, cost = 10, price = 20, cert = '' } = {}) =>
  (await db.one(`insert into items (sku, name, qty, cost, price, cert, grader) values ($1, 'Umbreon', $2, $3, $4, $5, 'PSA') returning id`,
    [randomUUID(), qty, cost, price, cert])).id;
const saveSet = async (pieces, { id = randomUUID(), price = 100, version = 1 } = {}) => {
  await staff('select save_set($1, $2)', [
    JSON.stringify({ id, sku: 'SET-' + id, name: 'Set', category: 'Sets', market_price: 0, price, photos: [], version }),
    JSON.stringify(pieces.map(([item_id, qty = 1]) => ({ item_id, qty }))),
  ]);
  return id;
};
const row = (id) => db.one('select qty, cost::float as cost, version from items where id = $1', [id]);
const stock = (...ids) => Promise.all(ids.map(async (id) => (await row(id)).qty));
const online = (...ids) => Promise.all(ids.map(async (id) =>
  (await db.one('select available from online_listings where id = $1', [id]))?.available ?? 0));
const sell = async (item, { qty = 1, showId = null, id = randomUUID() } = {}) => {
  await staff('select record_sale_or_trade($1)', [JSON.stringify({
    id, sale_date: '2026-12-31', show_id: showId, item_id: item, name: 'x', qty, unit_price: 20,
  })]);
  return id;
};
const begin = async (...ids) => (await shopper('select begin_online_order($1, $2, $3) as id',
  [randomUUID(), JSON.stringify(ids.map((itemId) => ({ itemId, qty: 1 }))), 'standard'])).id;
const pay = async (id) => {
  const { total_amount } = await db.one('select total_amount from online_orders where id = $1', [id]);
  return (await shopper('select settle_online_order($1, $2, $3) as status',
    [id, 'paid', JSON.stringify({ amountTotal: total_amount, paymentIntentId: 'pi_' + id })])).status;
};
const run = (n, options) => Promise.all(Array.from({ length: n }, (_, i) => addItem({ cert: String(1000001 + i), ...options })));

test('a set gets its stock and cost from its pieces', async () => {
  const slabs = await run(3);
  const set = await saveSet(slabs.map((id) => [id]));
  assert.deepEqual({ ...(await row(set)), version: 0 }, { qty: 1, cost: 30, version: 0 });
  assert.deepEqual(await stock(...slabs), [1, 1, 1]);
  await db.rows('update items set cost = null where id = $1', [slabs[0]]);
  assert.equal((await row(set)).cost, null);
  await db.rows('update items set cost = 15 where id = $1', [slabs[0]]);
  assert.equal((await row(set)).cost, 35);
});

test('selling a set sells its pieces, and voiding puts them back', async () => {
  const slabs = await run(3);
  const set = await saveSet(slabs.map((id) => [id]));
  const sale = await sell(set);
  assert.deepEqual(await stock(set, ...slabs), [0, 0, 0, 0]);
  await assert.rejects(sell(slabs[0]), /only 0 units/);
  await staff('select void_sale($1)', [sale]);
  assert.deepEqual(await stock(set, ...slabs), [1, 1, 1, 1]);
});

test('selling one piece takes every set that needs it off sale', async () => {
  const [a, b, c, d] = await run(4);
  const four = await saveSet([[a], [b], [c], [d]]);
  const first = await saveSet([[a], [b]]);
  const last = await saveSet([[c], [d]]);
  const sale = await sell(a);
  assert.deepEqual(await stock(four, first, last), [0, 0, 1]);
  await assert.rejects(sell(four), /only 0 units/);
  await staff('select void_sale($1)', [sale]);
  assert.deepEqual(await stock(four, first, last), [1, 1, 1]);
  await sell(last);
  assert.deepEqual(await stock(four, first, last, a, b, c, d), [0, 1, 0, 1, 1, 0, 0]);
});

test('a pair counts how many pairs the boxes make', async () => {
  const etb = await addItem({ qty: 5 });
  const pair = await saveSet([[etb, 2]]);
  assert.deepEqual(await stock(pair), [2]);
  const sale = await sell(pair, { qty: 2 });
  assert.deepEqual(await stock(pair, etb), [0, 1]);
  await sell(pair, { qty: 1, id: sale });
  assert.deepEqual(await stock(pair, etb), [1, 3]);
  await staff('select void_sale($1)', [sale]);
  assert.deepEqual(await stock(pair, etb), [2, 5]);
});

test('a checkout holding a set holds its pieces, and the reverse', async () => {
  const [a, b] = await run(2);
  const set = await saveSet([[a], [b]]);
  assert.deepEqual(await online(set, a, b), [1, 1, 1]);
  const order = await begin(set);
  assert.deepEqual(await online(set, a, b), [0, 0, 0]);
  await assert.rejects(begin(a), { code: 'DB001' });
  await shopper('select settle_online_order($1, $2)', [order, 'expired']);
  await begin(a);
  assert.deepEqual(await online(set, a, b), [0, 0, 1]);
  await assert.rejects(begin(set), { code: 'DB001' });
});

test('one bag cannot hold a set and a piece of it', async () => {
  const [a, b] = await run(2);
  const set = await saveSet([[a], [b]]);
  await assert.rejects(begin(set, a), { code: 'DB001' });
  await assert.rejects(begin(a, set), { code: 'DB001' });
  assert.deepEqual(await online(set, a, b), [1, 1, 1]);
});

test('paying for a set and a spare box takes the right stock', async () => {
  const etb = await addItem({ qty: 3 });
  const pair = await saveSet([[etb, 2]]);
  const order = await begin(etb, pair);
  assert.deepEqual(await online(pair, etb), [0, 0]);
  assert.equal(await pay(order), 'paid');
  assert.deepEqual(await stock(pair, etb), [0, 0]);
  const sales = await db.rows('select item_id, unit_cost::float as cost from sales order by unit_cost');
  assert.deepEqual(sales, [{ item_id: etb, cost: 10 }, { item_id: pair, cost: 20 }]);
});

test('a set paid for after a piece sold in person is refunded', async () => {
  const [a, b] = await run(2);
  const set = await saveSet([[a], [b]]);
  const order = await begin(set);
  await sell(a);
  assert.equal(await pay(order), 'refund_due');
  assert.deepEqual(await stock(a, b), [0, 1]);
});

test('a set packed for a show takes its pieces offline', async () => {
  const [a, b, c] = await run(3);
  const set = await saveSet([[a], [b]]);
  const other = await saveSet([[b], [c]]);
  const packed = await staff('select pack_for_show($1, $2) as result', [show, JSON.stringify([{ itemId: set, qty: 1 }])]);
  assert.equal(packed.result[0].packed, 1);
  assert.deepEqual(await online(set, a, b, c, other), [0, 0, 0, 1, 0]);
  await sell(set, { showId: show });
  assert.deepEqual(await online(set, a, b, c, other), [0, 0, 0, 1, 0]);
  assert.deepEqual(await stock(a, b, c), [0, 0, 1]);
});

test('a set in a checkout cannot be packed for a show', async () => {
  const [a, b] = await run(2);
  const set = await saveSet([[a], [b]]);
  await begin(b);
  const packed = await staff('select pack_for_show($1, $2) as result', [show, JSON.stringify([{ itemId: set, qty: 1 }])]);
  assert.equal(packed.result[0].packed, 0);
});

test('a set can change until it sells', async () => {
  const [a, b, c] = await run(3);
  const id = await saveSet([[a], [b]]);
  await saveSet([[a], [b], [c]], { id, version: (await row(id)).version });
  assert.equal((await row(id)).cost, 30);
  await sell(id);
  const { version } = await row(id);
  await saveSet([[a], [b], [c]], { id, version, price: 90 });
  await assert.rejects(async () => saveSet([[a], [b]], { id, version: (await row(id)).version }), /already sold/);
  await assert.rejects(saveSet([[a], [b], [c]], { id, version: 1 }), { code: 'PT409' });
});

test('sets that make no sense are refused', async () => {
  const [a, b] = await run(2);
  const set = await saveSet([[a], [b]]);
  await assert.rejects(saveSet([[a]]), /between 2 and 50/);
  await assert.rejects(saveSet([]), /between 2 and 50/);
  await assert.rejects(saveSet([[a, 3], [b, -1]]), /between 2 and 50/);
  await assert.rejects(saveSet([[set], [a]]), /not sets themselves/);
  await assert.rejects(saveSet([[randomUUID()], [a]]), /in your inventory/);
  await assert.rejects(saveSet([[a], [b]], { id: a }), /not sets themselves/);
});

test('a piece cannot be deleted out of a set, but both can go together', async () => {
  const [a, b] = await run(2);
  const set = await saveSet([[a], [b]]);
  await assert.rejects(staff('select delete_items($1)', [[a]]), /part of a set/);
  await staff('select delete_items($1)', [[set]]);
  assert.deepEqual(await stock(a, b), [1, 1]);
  await saveSet([[a], [b]]);
  await staff('select delete_items()');
  assert.equal((await db.one('select count(*)::int as n from items')).n, 0);
});

test('the shop sees what is in a set, but not its cost', async () => {
  const slabs = await run(2);
  const set = await saveSet(slabs.map((id) => [id]));
  const { pieces } = await db.one('select pieces from online_listings where id = $1', [set]);
  assert.deepEqual(pieces.map((p) => p.cert), ['1000001', '1000002']);
  assert.ok(pieces.every((p) => !('cost' in p) && !('notes' in p)));
});

test('strangers cannot see or make sets', async () => {
  const [a, b] = await run(2);
  await saveSet([[a], [b]]);
  const seen = await db.as('authenticated', 'stranger@example.com', () => db.rows('select * from set_pieces'));
  assert.equal(seen.length, 0);
  await assert.rejects(db.as('anon', null, () => db.rows('select * from set_pieces')), /permission denied/);
});
