import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const manager = await readFile(new URL('../client/src/PrinterManager.jsx', import.meta.url), 'utf8');
const service = await readFile(new URL('../client/src/services/printerService.js', import.meta.url), 'utf8');
const app = await readFile(new URL('../client/src/App.jsx', import.meta.url), 'utf8');

test('printer manager exposes paired-device, connection, and test-print states', () => {
  for (const text of ['getPairedDevices', 'getConnectionStatus', 'refreshStatus', 'loading', 'connecting', 'connected', 'failed', 'Disconnect', 'Test print']) assert.match(manager, new RegExp(text));
  assert.match(manager, /printerService\.printText\(/);
  assert.match(manager, /CRAFT & MORE\\nPSF20 test print/);
  assert.match(service, /PSF20Printer\.printText\(\{ text \}\)/);
  assert.match(service, /PSF20Printer\.printImage\(\{ image, copies, \.\.\.metadata \}\)/);
  assert.match(app, /path === '\/printer' \? <PrinterManager \/>/);
});
