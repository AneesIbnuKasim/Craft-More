import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const source = fs.readFileSync(new URL('../client/src/receiptPrint.js', import.meta.url), 'utf8');
const app = fs.readFileSync(new URL('../client/src/App.jsx', import.meta.url), 'utf8');

test('receipt printing uses native text printing on Android and browser printing on desktop', () => {
  assert.match(source, /printerService\.printText\(formatReceiptText\(bill\)\)/);
  assert.match(source, /window\.print\(\)/);
  assert.match(source, /discountMode/);
  assert.match(source, /lineItems/);
  assert.match(app, /printReceiptWorkflow\(data\)/);
});

test('receipt text displays fixed custom discounts as amounts', () => {
  assert.match(source, /customDiscountType === 'fixed'/);
  assert.match(source, /customDiscountValue/);
});

test('receipt uses the customer first name and item names without category prefixes', () => {
  assert.match(source, /receiptCustomerFirstName/);
  assert.doesNotMatch(source, /Included|Excluded|Manual /);
  assert.match(app, /receiptCustomerFirstName\(customer\?\.name\)/);
  assert.doesNotMatch(app, /<span>Special-price savings<\/span>/);
  assert.doesNotMatch(app, /<span>Excluded products<\/span>/);
  assert.doesNotMatch(app, /<span>Manual items<\/span>/);
});

test('receipt amounts are plain numbers without the currency symbol', () => {
  assert.match(source, /formatReceiptAmount/);
  assert.doesNotMatch(source, /formatRupees/);
  assert.match(app, /ReceiptMoney/);
});

test('browser thermal receipts use a 50mm named print page', () => {
  const styles = fs.readFileSync(new URL('../client/src/styles.css', import.meta.url), 'utf8');
  assert.match(styles, /@page receipt \{ size: 50mm auto; margin: 0; \}/);
  assert.match(styles, /\.receipt \{ page: receipt; width: 50mm; max-width: 50mm/);
  assert.match(styles, /padding: 3mm 1mm 3mm 5mm/);
  assert.match(source, /RECEIPT_LEFT_MARGIN/);
});
