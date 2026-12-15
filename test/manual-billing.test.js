import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const source = fs.readFileSync(new URL('../client/src/App.jsx', import.meta.url), 'utf8');

test('website exposes Manual Billing separately from the updated product billing route', () => {
  assert.match(source, /\['\/bills\/manual', 'Manual Billing'/);
  assert.match(source, /path === '\/bills\/new' \? <ProductBillEntry \/> : path === '\/bills\/manual' \? <BillEntry \/>/);
});

test('restored Manual Billing keeps its original amount-based calculation and save workflow', () => {
  assert.match(source, /eligibleProductAmount: eligible, excludedProductAmount: excluded/);
  assert.match(source, /const payable = gross - discountAmount/);
  assert.match(source, /api\.createBill\(\{ customerId: selected\.id/);
});
