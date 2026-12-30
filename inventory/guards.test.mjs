import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { LIGHTS, shareLight, toListing } from '../frontend/src/data/onlineStore.js';
import { guardId, guardsFor } from '../frontend/src/data/guards.js';

const read = (path) => readFileSync(new URL(path, import.meta.url), 'utf8');
const batch = JSON.parse(read('../frontend/imports/taobao-2026-12-04.json'));
const guards = batch.designs.flatMap((d) => d.variants.map((v) => toListing({
  id: v.image, sku: v.image, name: v.label, category: 'Art guards', set_name: d.set, variant: v.border, card_number: '', rarity: '',
  grader: '', grade: '', cert: '', condition: 'New', unit_amount: 5115, available: 1, photos: [`${v.image}.jpg`], pieces: null,
})));
const slab = (name, set_name, more) => ({ id: name, sku: name, name, set_name, category: 'Slabs', grader: 'PSA', grade: '10', photos: [], pieces: null, unit_amount: null, ...more });

test('every guard is listed under its card, with its border and photo', () => {
  const { product, unit } = guards.find((g) => g.unit.id === 'cramorant-jp--sunlit-tide.webp');
  assert.equal(product.type, 'guard');
  assert.equal(product.name, 'Cramorant Art Guard');
  assert.equal(product.artwork, 'Japanese Promo');
  assert.equal(unit.variant, 'Sunlit Tide');
  assert.match(unit.images[0].url, /cramorant-jp--sunlit-tide/);
  assert.ok(guards.every((g) => g.product.id.startsWith('guard-')));
});

test('borders of one design are finishes of one guard, and no border appears twice', () => {
  const finishes = guards.map((g) => `${g.product.id} ${g.unit.variant}`);
  assert.equal(new Set(finishes).size, guards.length);
  assert.equal(guards.filter((g) => g.product.design === 'Blastoise ex Special Illustration Rare').length, 2);
});

test('cards, further copies and sets are paired with the guard for their artwork', () => {
  const cramorant = [guardId('Cramorant, Japanese Promo')];
  assert.deepEqual(guardsFor(slab('Cramorant (JP) 226/S-P PSA 10', 'Sword & Shield Promos (JP)')), cramorant);
  assert.deepEqual(guardsFor(slab('Cramorant (JP) 226/S-P PSA 9', 'Sword & Shield Promos (JP)')), cramorant);
  assert.deepEqual(guardsFor(slab('Captain Pikachu (Horizons Full Art) (CN) 0709/09', 'Gem Pack')), []);
  const pieces = ['Umbreon (CN) 0615/15 PSA 10', 'Eevee (CN) 0115/15 PSA 10'].map((name) => slab(name, 'Gem Pack 2'));
  assert.equal(guardsFor({ name: 'Set', set_name: '', pieces }).length, 2);
});

test('every pairing and every guard on the home page names a guard that exists', () => {
  const ids = new Set(guards.map((g) => g.product.id));
  const pairs = [...read('../frontend/src/data/guards.js').matchAll(/^ {2}'((?:\\.|[^'\\])*)': '((?:\\.|[^'\\])*)',$/gm)];
  assert.equal(pairs.length, 33);
  for (const [, , design] of pairs) assert.ok(ids.has(guardId(design.replace(/\\'/g, "'"))), design);
  const labels = new Set(guards.map((g) => g.unit.label));
  const shown = [...read('../frontend/src/store/Home.jsx').matchAll(/'([^']+ Art Guard)'\]/g)];
  assert.equal(shown.length, 4);
  for (const [, label] of shown) assert.ok(labels.has(label), label);
});

test('guards side by side are lit differently, and the borders of one design alike', () => {
  shareLight(guards);
  const lights = new Map(guards.map((g) => [g.product.id, g.unit.light]));
  const order = [...lights.values()];
  assert.equal(new Set(order).size, LIGHTS);
  assert.ok(order.every((light, i) => light !== order[i + 1]));
  assert.ok(guards.every((g) => g.unit.light === lights.get(g.product.id)));
});
