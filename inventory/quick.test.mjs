import test from 'node:test';
import assert from 'node:assert/strict';
import { changeSale, needsDetails, quickSale, reportRange, totals } from '../frontend/src/inventory/saleMath.js';
import { planBatch } from '../frontend/src/inventory/batch.js';

const item = { id: 'a', sku: 'PK-1', name: 'Pika', qty: 2, cost: 10, price: 25, market: 0, category: 'Singles' };
const base = { saleId: 's', incomingId: 'abcdef12-0000', item, now: new Date(2026, 11, 30, 14, 5) };

test('quick cash sale takes the agreed price and the show', () => {
  const sale = quickSale({ ...base, payment: 'cash', amount: '22.50', showId: 'show' });
  assert.equal(sale.price, 22.5);
  assert.equal(sale.date, '2026-12-30');
  assert.equal(sale.showId, 'show');
  assert.equal(sale.incoming, undefined);
  assert.equal(changeSale({ items: [item], sales: [] }, null, sale).items[0].qty, 1);
});

test('quick trade adds one unnamed card and keeps profit pending', () => {
  const sale = quickSale({ ...base, payment: 'trade' });
  const after = changeSale({ items: [item], sales: [] }, null, sale);
  assert.equal(sale.price, 0);
  assert.equal(after.items.length, 2);
  assert.ok(needsDetails(after.items[1]));
  assert.ok(!needsDetails({ ...after.items[1], name: 'Umbreon' }));
  assert.equal(totals(after.sales, []).profit, null);
});

test('part trade records the cash; blank amounts and oversells are refused', () => {
  const sale = quickSale({ ...base, payment: 'mixed', amount: '15' });
  assert.equal(totals([sale], []).revenue, 15);
  assert.equal(sale.incoming.length, 1);
  assert.throws(() => quickSale({ ...base, payment: 'mixed', amount: '' }), /amount/);
  assert.throws(() => quickSale({ ...base, payment: 'cash', amount: '5', qty: 3 }), /Only 2/);
});

test('report periods', () => {
  assert.deepEqual(reportRange('month', '2028-02-10'), { from: '2028-02-01', to: '2028-02-29' });
  assert.deepEqual(reportRange('last-month', '2027-01-10'), { from: '2026-12-01', to: '2026-12-31' });
  assert.deepEqual(reportRange('fy', '2027-06-30'), { from: '2026-07-01', to: '2027-06-30' });
  assert.deepEqual(reportRange('fy', '2027-07-01'), { from: '2027-07-01', to: '2028-06-30' });
});

test('a batch adds new items and tops up matching stock at the average cost', () => {
  let n = 0;
  const plan = planBatch([item], [
    { name: 'Pika', sku: 'pk-1', qty: '2', cost: '20' },
    { name: 'New card', qty: '3', cost: '4', price: '9' },
    { name: 'No cost yet', qty: '' },
  ], { category: 'Singles', newId: () => 'id' + ++n + '-------' });
  assert.deepEqual([plan.added, plan.updated], [2, 1]);
  assert.equal(plan.changes[0].qty, 4);
  assert.equal(plan.changes[0].cost, 15);
  assert.equal(plan.changes[0].price, 25);
  assert.equal(plan.changes[1].qty, 3);
  assert.equal(plan.changes[2].cost, null);
  assert.equal(plan.changes[2].qty, 1);
  assert.throws(() => planBatch([], [{ name: '', cost: '3' }]), /name/);
  assert.throws(() => planBatch([], [{ name: 'x', qty: '1.5' }]), /quantity/);
});
