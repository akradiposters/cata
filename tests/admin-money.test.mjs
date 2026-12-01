import test from 'node:test';
import assert from 'node:assert/strict';
import { dhInput, money, toCents } from '../admin/money.js';

test('admin amounts round-trip existing centime values exactly', () => {
  for (const [cents, input] of [[5000,'50'],[8000,'80'],[12000,'120'],[25000,'250'],[3000,'30'],
    [40000,'400'],[1,'0.01'],[3005,'30.05'],[0,'0'],[2147483647,'21474836.47']]) {
    assert.equal(dhInput(cents), input);
    assert.equal(toCents(input), cents);
  }
  assert.equal(dhInput(null), '');
  assert.match(money(3005), /30[.,]05 DH$/);
});

test('accepts comma and point with at most two decimal places', () => {
  assert.equal(toCents('30,05'), 3005);
  assert.equal(toCents(' 30.5 '), 3050);
  for (const input of ['', '30.001', '30,001', '-30', '1e2', '1 200', '21474836.48']) {
    assert.throws(() => toCents(input), /invalid_money/);
  }
});
