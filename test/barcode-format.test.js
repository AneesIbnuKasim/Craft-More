import test from 'node:test';
import assert from 'node:assert/strict';
import { barcodeOptions, detectBarcodeFormat } from '../client/src/barcodeFormat.js';

test('detects valid retail barcode formats without changing stored values', () => {
  assert.equal(detectBarcodeFormat('5901234123457'), 'EAN13');
  assert.equal(detectBarcodeFormat('96385074'), 'EAN8');
  assert.equal(detectBarcodeFormat('036000291452'), 'UPC');
  assert.equal(detectBarcodeFormat('12345678901231'), 'ITF14');
  assert.equal(detectBarcodeFormat('042526'), 'UPCE');
  assert.equal(barcodeOptions('5901234123457', 8).format, 'EAN13');
});

test('uses CODE128 for invalid numeric checksums and ordinary product values', () => {
  assert.equal(detectBarcodeFormat('8901234567893'), 'CODE128');
  assert.equal(detectBarcodeFormat('CRAFT-001'), 'CODE128');
});

test('rejects empty and non-printable barcode values', () => {
  assert.throws(() => detectBarcodeFormat(''));
  assert.throws(() => detectBarcodeFormat('ABC\n123'));
});
