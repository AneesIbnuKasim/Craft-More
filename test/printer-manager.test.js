import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const manager = await readFile(new URL('../client/src/PrinterManager.jsx', import.meta.url), 'utf8');
const service = await readFile(new URL('../client/src/services/printerService.js', import.meta.url), 'utf8');
const diagnostic = await readFile(new URL('../client/src/printerDiagnostic.js', import.meta.url), 'utf8');
const app = await readFile(new URL('../client/src/App.jsx', import.meta.url), 'utf8');

test('printer manager exposes paired-device, connection, and test-print states', () => {
  for (const text of ['getPairedDevices', 'getConnectionStatus', 'refreshStatus', 'loading', 'connecting', 'connected', 'failed', 'Disconnect', 'Test print']) assert.match(manager, new RegExp(text));
  assert.match(manager, /Print diagnostic image/);
  assert.match(manager, /createPrinterDiagnosticBitmap/);
  assert.match(manager, /diagnostic: true/);
  assert.match(manager, /printerService\.printText\(/);
  assert.match(manager, /CRAFT & MORE\\nPSF20 test print/);
  assert.match(service, /PSF20Printer\.printText\(\{ text \}\)/);
  assert.match(service, /PSF20Printer\.printImage\(\{ image, copies, \.\.\.metadata \}\)/);
  assert.match(app, /path === '\/printer' \? <PrinterManager \/>/);
});

test('diagnostic bitmap keeps the native raster dimensions and reference rows', () => {
  assert.match(diagnostic, /DIAGNOSTIC_WIDTH = 384/);
  assert.match(diagnostic, /DIAGNOSTIC_HEIGHT = 192/);
  assert.match(diagnostic, /DIAGNOSTIC_COPIES = 3/);
  assert.match(diagnostic, /fillRect\(0, 0, DIAGNOSTIC_WIDTH, 1\)/);
  assert.match(diagnostic, /fillRect\(0, DIAGNOSTIC_HEIGHT - 1, DIAGNOSTIC_WIDTH, 1\)/);
  assert.match(diagnostic, /\[0\.25, 0\.5, 0\.75\]/);
  assert.match(diagnostic, /toDataURL\('image\/png'\)/);
  assert.doesNotMatch(diagnostic, /fillRect\(DIAGNOSTIC_WIDTH - 1, 0, 1, DIAGNOSTIC_HEIGHT\)/);
  assert.match(manager, /printImage\(createPrinterDiagnosticBitmap\(\), DIAGNOSTIC_COPIES/);
});
