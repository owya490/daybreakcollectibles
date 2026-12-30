import test from 'node:test';
import assert from 'node:assert/strict';
import { parseCSV } from '../frontend/src/lib/util.js';
import { isCollectr, parseCollectr, planCollectr } from '../frontend/src/inventory/collectr.js';

const headers = 'Portfolio Name,Category,Set,Product Name,Card Number,Rarity,Variance,Grade,Card Condition,Average Cost Paid,Quantity,Market Price (As of 2026-12-29),Price Override,Watchlist,Date Added,Notes';
const file = (rows, extra = '') => parseCSV([headers + extra, ...rows].join('\n'));
const parse = (...args) => parseCollectr(file(...args));
const card = 'Main,Pokemon,Base Set,Pikachu,58,Common,Normal,Ungraded,Moderately Played,8.0000,2,7.04,0,false,2026-12-21,; ';
const box = 'Main,Pokemon,Chaos Rising,Chaos Rising Booster Box Case,,,Normal,Ungraded,Near Mint,1773.0900,1,"1,517.39","3,000",false,2026-05-27,';
const slab = (qty = 2, cert = '', number = '0115/15') =>
  `Main,Pokemon,Gem Pack 2,Eevee (CN),${number},Art Rare,Holofoil,PSA 10.0 GEM - MT,Near Mint,301.0000,${qty},322.98,0,false,2026-12-07,"from a friend, at a show"${cert && `,"${cert}"`}`;
const saved = (plan, before = []) => [...new Map([...before, ...plan.changes].map((i) => [i.id, i])).values()];
const first = saved(planCollectr([], parse([card, box, slab()])));
const again = (rows, extra, options) => planCollectr(first, parse(rows, extra), options);

test('the export is recognised and every column is read', () => {
  assert.ok(isCollectr(file([card]).headers));
  assert.ok(!isCollectr(['Name', 'Qty', 'Cost']));
  const [single, sealed, one, two] = first;
  assert.deepEqual([single.name, single.category, single.qty, single.cost, single.market, single.price], ['Pikachu 58', 'Singles', 2, 8, 7.04, 0]);
  assert.equal(single.details.notes, '');
  assert.deepEqual([sealed.name, sealed.category, sealed.cost, sealed.market], ['Chaos Rising Booster Box Case', 'Sealed', 1773.09, 1517.39]);
  assert.deepEqual([one.name, one.category, one.qty, two.qty], ['Eevee (CN) 0115/15 PSA 10', 'Slabs', 1, 1]);
  assert.notEqual(one.id, two.id);
  assert.deepEqual([one.details.grader, one.details.grade, one.details.acquired], ['PSA', '10', '2026-12-07']);
});

test('sale prices are only filled when asked, using the override first', () => {
  const plan = planCollectr([], parse([card, box]), { pricing: 'collectr' });
  assert.deepEqual(plan.changes.map((i) => i.price), [7.04, 3000]);
});

test('importing the same file again changes nothing', () => {
  assert.equal(again([card, box, slab()]).changes.length, 0);
});

test('cert numbers fill the slabs already here', () => {
  const plan = again([card, box, slab(2, '12345678, 23456789')], ',Cert');
  assert.deepEqual([plan.added, plan.updated, plan.withoutCert], [0, 2, 0]);
  const after = saved(plan, first);
  assert.deepEqual(after.map((i) => i.details.cert).filter(Boolean).sort(), ['12345678', '23456789']);
  assert.equal(planCollectr(after, parse([slab(2, '23456789, 12345678')], ',Cert Number')).changes.length, 0, 'order does not matter');
  assert.equal(planCollectr(after, parse([slab()])).changes.length, 0, 'a file without certs does not clear them');
  const split = planCollectr(after, parse([slab(1, '12345678'), slab(1, '34567890')], ',Cert'));
  assert.deepEqual([split.added, split.changes[0].details.cert], [1, '34567890'], 'a different slab is new');
});

test('a card number mangled by a spreadsheet app still matches', () => {
  assert.equal(again([slab(2, '', '115/15')]).added, 0);
  const plan = again([slab(2, '12345678', 'Jan-15')], ',Cert');
  assert.equal(plan.added, 0);
  assert.equal(plan.changes[0].details.number, '0115/15');
});

test('prices set here and stock sold here survive a new export', () => {
  const sold = first.map((i) => (i.name === 'Pikachu 58' ? { ...i, qty: 1, price: 12 } : i));
  const plan = planCollectr(sold, parse([card.replace('7.04', '9.5'), box, slab()]), { pricing: 'collectr' });
  const pikachu = plan.changes.find((i) => i.name === 'Pikachu 58');
  assert.deepEqual([pikachu.qty, pikachu.price, pikachu.market], [1, 12, 9.5]);
  assert.deepEqual(plan.differences, [{ name: 'Pikachu 58', here: 1, collectr: 2 }]);
  assert.equal(planCollectr(sold, parse([card]), { useQuantities: true }).changes.find((i) => i.name === 'Pikachu 58').qty, 2);
});

test('a slab sold here is not added back, and one gone from Collectr is reported', () => {
  const sold = first.map((i, index) => (index === 2 ? { ...i, qty: 0 } : i));
  const plan = planCollectr(sold, parse([card, slab()]));
  assert.equal(plan.added, 0);
  assert.deepEqual(plan.differences, [{ name: 'Eevee (CN) 0115/15 PSA 10', here: 1, collectr: 2 }]);
  assert.deepEqual(plan.missing.map((i) => i.name), ['Chaos Rising Booster Box Case']);
});

test('bad cert numbers are refused with the line to fix', () => {
  assert.throws(() => parse([slab(1, '1.23457E+07')], ',Cert'), /Line 2.*not a certification number/);
  assert.throws(() => parse([slab(1, '12345678, 23456789')], ',Cert'), /2 certification numbers for 1/);
  assert.throws(() => parse([slab(1, '12345678'), slab(1, '12345678')], ',Cert'), /also on line 2/);
});
