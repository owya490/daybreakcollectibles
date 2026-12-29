import test from 'node:test';
import assert from 'node:assert/strict';
import { allocateItemCost, changeSale, totals, tradeSummary } from '../frontend/src/inventory/saleMath.js';

const outgoing = {
  id: 'outgoing', sku: '0001', name: 'Pikachu', qty: 5, cost: 12,
};
const incoming = {
  id: 'incoming', sku: '0002', name: 'Eevee', qty: 3, cost: 15,
  category: 'Pokémon', market: 25, price: 23,
};
const trade = {
  id: 'trade', itemId: outgoing.id, qty: 2, price: 0, cost: 12, fee: 3,
  payment: 'trade', incoming: [incoming], photoPath: 'trades/trade-photo.jpg',
};
const original = { items: [outgoing], sales: [] };

const findItem = (state, id) => state.items.find((item) => item.id === id);

test('posting a trade deducts outgoing stock and adds the received item', () => {
  const posted = changeSale(original, null, trade);
  assert.equal(findItem(posted, outgoing.id).qty, 3);
  const received = findItem(posted, incoming.id);
  for (const [key, value] of Object.entries(incoming)) {
    assert.equal(received[key], value, key);
  }
  assert.equal(posted.sales[0].photoPath, trade.photoPath);
  assert.equal(original.items[0].qty, 5);
  assert.equal(original.items.length, 1);
});

test('editing a trade allocation preserves the quantity currently in stock', () => {
  const posted = changeSale(original, null, trade);
  const partlySold = {
    ...posted,
    items: posted.items.map((item) => item.id === incoming.id ? { ...item, qty: 1 } : item),
  };
  const amended = { ...trade, incoming: [{ ...incoming, cost: 17 }] };
  const edited = changeSale(partlySold, posted.sales[0], amended);
  assert.equal(findItem(edited, outgoing.id).qty, 3);
  assert.equal(findItem(edited, incoming.id).qty, 1);
  assert.equal(findItem(edited, incoming.id).cost, 17);
  assert.equal(edited.sales.length, 1);
  assert.equal(edited.sales[0].incoming[0].cost, 17);
});

test('editing a trade cannot change the recorded incoming quantity', () => {
  const posted = changeSale(original, null, trade);
  const amended = { ...trade, incoming: [{ ...incoming, qty: 4 }] };
  const before = structuredClone(posted);
  assert.throws(() => changeSale(posted, posted.sales[0], amended));
  assert.deepEqual(posted, before);
});

test('voiding a fully stocked trade restores outgoing and removes received stock', () => {
  const posted = changeSale(original, null, trade);
  assert.deepEqual(changeSale(posted, posted.sales[0], null), original);
});

test('voiding a partially consumed trade is rejected without mutating stock or history', () => {
  const posted = changeSale(original, null, trade);
  const partlySold = {
    ...posted,
    items: posted.items.map((item) => item.id === incoming.id ? { ...item, qty: 2 } : item),
  };
  const before = structuredClone(partlySold);
  assert.throws(() => changeSale(partlySold, posted.sales[0], null));
  assert.deepEqual(partlySold, before);
});

test('trade totals separate cash revenue from the allocated value received', () => {
  const show = { id: 'show', expenses: [{ label: 'Table fee', amount: 4 }] };
  const pure = totals([trade], [show]);
  assert.equal(pure.revenue, 0);
  assert.equal(pure.profit, 11);
  const mixed = totals([{ ...trade, payment: 'mixed', price: 5 }], [show]);
  assert.equal(mixed.revenue, 10);
  assert.equal(mixed.profit, 21);
});

test('an unallocated trade makes net profit unknown while cash revenue stays available', () => {
  const mixed = {
    ...trade, payment: 'mixed', price: 5,
    incoming: [{ ...incoming, cost: null }],
  };
  const result = totals([mixed]);
  assert.equal(result.revenue, 10);
  assert.equal(result.profit, null);
});

test('allocating a pending trade item cost updates both stock and trade history', () => {
  const pendingTrade = {
    ...trade,
    payment: 'mixed',
    price: 5,
    incoming: [{ ...incoming, cost: null }],
  };
  const posted = changeSale(original, null, pendingTrade);
  assert.equal(findItem(posted, incoming.id).cost, null);
  assert.equal(totals(posted.sales).profit, null);

  const allocated = allocateItemCost(posted, incoming.id, 15);
  assert.equal(findItem(allocated, incoming.id).cost, 15);
  assert.equal(allocated.sales[0].incoming[0].cost, 15);
  assert.equal(totals(allocated.sales).profit, 25);
});

test('tradeSummary separates cash sales from trades and counts pending cost items', () => {
  const cashSale = { id: 'cash-1', itemId: outgoing.id, qty: 1, price: 30, cost: 12, fee: 0, payment: 'cash' };
  const pendingTrade = {
    ...trade,
    id: 'trade-pending',
    incoming: [{ ...incoming, id: 'inc-pending', cost: null }],
  };
  const summary = tradeSummary([cashSale, trade, pendingTrade]);
  assert.equal(summary.cashSales.length, 1);
  assert.equal(summary.tradeSales.length, 2);
  assert.equal(summary.tradeCount, 2);
  assert.equal(summary.allocatedValue, 45);
  assert.equal(summary.pendingCount, 1);
  assert.equal(summary.pendingItems[0].id, 'inc-pending');
});
