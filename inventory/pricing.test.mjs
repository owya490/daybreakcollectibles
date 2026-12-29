import test from 'node:test';
import assert from 'node:assert/strict';
import { pricing, targetPrice } from '../frontend/src/inventory/pricing.js';

const fees = [
  { unit: '$', value: '2' },
  { unit: '%', value: '10' },
];
test('buy cost is unchanged and selling costs use the sale price', () => {
  const { landed, net } = pricing({ cost: 18 }, fees);
  assert.equal(landed, 18);
  assert.equal(net(50), 25);
  assert.equal(net(0), null);
  assert.equal(pricing({ cost: null }, fees).net(50), null);
});
test('margin, markup, and unattainable targets', () => {
  assert.equal(targetPrice(18, fees, 40, false), 40);
  assert.equal(targetPrice(18, fees, 50, true), 32.23);
  assert.equal(targetPrice(18, fees, 90, false), null);
});
