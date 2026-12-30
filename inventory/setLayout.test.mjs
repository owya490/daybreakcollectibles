import test from 'node:test';
import assert from 'node:assert/strict';
import { slabSlots } from '../frontend/src/store/setLayout.js';

const near = (actual, expected) => actual.forEach((n, i) => assert.ok(Math.abs(n - expected[i]) < 0.4, `${actual} is not near ${expected}`));
const box = (s) => [s.left, s.top, s.width, s.height];

test('shadows line up with the slabs measured in the real set photos', () => {
  const pair = slabSlots(2, 2800 / 2293);
  near(box(pair[0]), [5.2, 5.3, 43.6, 89.4]);
  near(box(pair[1]), [51.2, 5.3, 43.6, 89.4]);
  const four = slabSlots(4, 1800 / 2835);
  near(box(four[0]), [5.2, 2.8, 43.6, 46.5]);
  near(box(four[3]), [51.2, 50.7, 43.6, 46.5]);
});

test('the shape of the photo decides the arrangement, for any number of slabs', () => {
  const rowsOf = (count, shape) => new Set(slabSlots(count, shape).map((s) => s.top)).size;
  assert.equal(rowsOf(3, 1.782), 1);
  assert.equal(rowsOf(4, 2.344), 1);
  assert.equal(rowsOf(4, 0.635), 2);
  assert.equal(rowsOf(6, 0.928), 2);
  const [, , last] = slabSlots(3, 0.635);
  assert.ok(Math.abs(last.left + last.width / 2 - 50) < 0.01);
});

test('a photo with another layout gets no shadows', () => assert.deepEqual(slabSlots(2, 0.75), []));
