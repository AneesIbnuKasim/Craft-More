import test from 'node:test';
import assert from 'node:assert/strict';
import { mapBarcodeFormats, supportedBarcodeFormats } from '../client/src/barcodeScanner.js';

test('maps application barcode formats to native BarcodeDetector values', () => {
  assert.deepEqual(mapBarcodeFormats(['code128', 'ean13', 'ean8', 'upca', 'upce', 'itf14']), ['code_128', 'ean_13', 'ean_8', 'upc_a', 'upc_e', 'itf']);
});

test('filters unsupported native formats before scanner construction', async () => {
  const Detector = { getSupportedFormats: async () => ['code_128', 'ean_13', 'itf'] };
  assert.deepEqual(await supportedBarcodeFormats(Detector), ['code_128', 'ean_13', 'itf']);
});

test('falls back to valid native enum values when support discovery is unavailable', async () => {
  assert.deepEqual(await supportedBarcodeFormats(class BarcodeDetector {}), ['code_128', 'ean_13', 'ean_8', 'upc_a', 'upc_e', 'itf']);
});
