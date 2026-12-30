import test from 'node:test';
import assert from 'node:assert/strict';
import { findRuns, setTotals, suggestName } from '../frontend/src/inventory/sets.js';
import { toListing } from '../frontend/src/data/onlineStore.js';

const slab = (cert, extra = {}) => ({ id: cert, name: 'Umbreon PSA 10', qty: 1, cost: 10, price: 20, market: 15, details: { grader: 'PSA', grade: '10', cert }, ...extra });

test('consecutive certs are found, whatever order they are in', () => {
  const items = [slab('1005'), slab('1002'), slab('1001'), slab('1003'), slab('1006'), slab('2000')];
  assert.deepEqual(findRuns(items).map((run) => run.map((i) => i.details.cert)), [['1001', '1002', '1003'], ['1005', '1006']]);
});

test('sold slabs, other graders and missing certs break a run', () => {
  const other = slab('1002', { details: { grader: 'BGS', cert: '1002' } });
  assert.deepEqual(findRuns([slab('1001'), other, slab('1003')]), []);
  assert.deepEqual(findRuns([slab('1001'), slab('1002', { qty: 0 }), slab('1003')]), []);
  assert.deepEqual(findRuns([slab(''), slab('')]), []);
});

test('names say what the set is', () => {
  const rows = (...items) => items.map((item) => ({ item, qty: 1 }));
  assert.equal(suggestName(rows(slab('1002'), slab('1001'))), 'Umbreon PSA 10 sequential set of 2 (certs 1001–1002)');
  assert.equal(suggestName(rows(slab('1001'), slab('1002', { name: 'Espeon' }))), 'PSA sequential set of 2 (certs 1001–1002)');
  assert.equal(suggestName([{ item: slab('', { name: 'Evolving Skies ETB' }), qty: 2 }]), 'Evolving Skies ETB pair');
  assert.equal(suggestName(rows(slab('1001'), slab('1009', { name: 'Espeon' }))), 'Set of 2');
});

test('totals follow the pieces', () => {
  const etb = slab('', { qty: 5 });
  assert.deepEqual(setTotals([{ item: etb, qty: 2 }]), { count: 2, cost: 20, market: 30, separately: 40, available: 2 });
  assert.equal(setTotals([{ item: { ...etb, cost: null }, qty: 2 }]).cost, null);
});

test('the shop describes a set by what its pieces share', () => {
  const piece = (cert, extra) => ({ name: 'Umbreon', category: 'Slabs', set_name: 'Evolving Skies', grader: 'PSA', grade: '10', cert, qty: 1, photo: `${cert}/a.jpg`, ...extra });
  const row = { id: 'x', sku: 's', name: 'Pair', category: 'Sets', photos: [], unit_amount: 100, available: 1 };
  const same = toListing({ ...row, pieces: [piece('1'), piece('2')] });
  assert.deepEqual([same.product.type, same.unit.grade, same.product.set, same.product.images.length], ['slab', '10', 'Evolving Skies', 2]);
  const mixed = toListing({ ...row, pieces: [piece('1'), piece('2', { grade: '9' })] });
  assert.equal(mixed.unit.grade, '');
});

test('photos on white are told apart from cropped ones', () => {
  const row = { id: 'x', sku: 's', name: 'Item', unit_amount: 100, available: 1, photos: ['a/b.jpg'] };
  const photo = (extra) => toListing({ ...row, ...extra }).unit.photo;
  assert.equal(photo({ category: 'Sealed' }), 'on-white');
  assert.equal(photo({ category: 'Slabs', grade: '10' }), 'cropped');
  const piece = { name: 'a', category: 'Slabs', grade: '10', qty: 1, photo: 'c/d.jpg' };
  assert.equal(photo({ category: 'Sets', pieces: [piece, piece] }), 'on-white');
  assert.equal(photo({ category: 'Sets', pieces: [piece, piece], photos: [] }), 'cropped');
});
