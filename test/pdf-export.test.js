import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { buildLabelPdf, expandLabelCopies, isShareCancellation } from '../client/src/pdfExport.js';

const pdfExportSource = await readFile(new URL('../client/src/pdfExport.js', import.meta.url), 'utf8');

const raster = (value) => ({ width: 2, height: 1, rgb: new Uint8Array([value, value, value, 255, 255, 255]) });

test('expands product copies in queue order', () => {
  const labels = expandLabelCopies([{ name: 'A', quantity: 2 }, { name: 'B', quantity: 1 }, { name: 'C', quantity: 3 }]);
  assert.deepEqual(labels.map(({ name }) => name), ['A', 'A', 'B', 'C', 'C', 'C']);
});

test('rejects empty PDF input and invalid copies', () => {
  assert.throws(() => expandLabelCopies([{ name: 'A', quantity: 0 }]), /Invalid copy count/);
  return assert.rejects(buildLabelPdf([]), /Select at least one product/);
});

test('builds one exact 50 by 25 mm page per raster', async () => {
  const bytes = new Uint8Array(await (await buildLabelPdf([raster(0), raster(80), raster(160)])).arrayBuffer());
  const pdf = new TextDecoder().decode(bytes);
  assert.match(pdf, /%PDF-1\.4/);
  assert.match(pdf, /\/Count 3/);
  assert.equal((pdf.match(/\/Type \/Page /g) || []).length, 3);
  assert.equal((pdf.match(/\/MediaBox \[0 0 141\.732283 70\.866142\]/g) || []).length, 3);
  assert.match(pdf, /startxref\n\d+\n%%EOF/);
});

test('builds a larger multi-page PDF without dropping pages', async () => {
  const pages = await buildLabelPdf(Array.from({ length: 50 }, (_, index) => raster(index % 255)));
  const pdf = new TextDecoder().decode(new Uint8Array(await pages.arrayBuffer()));
  assert.match(pdf, /\/Count 50/);
  assert.equal((pdf.match(/\/Type \/Page /g) || []).length, 50);
});

test('uses native file APIs for Android open, download, and sharing', () => {
  assert.match(pdfExportSource, /Filesystem\.writeFile/);
  assert.match(pdfExportSource, /Directory\.ExternalStorage/);
  assert.match(pdfExportSource, /FileOpener\.openFile/);
  assert.match(pdfExportSource, /Share\.share/);
  assert.match(pdfExportSource, /application\/pdf/);
});

test('recognizes native share cancellation without reporting an error', () => {
  assert.equal(isShareCancellation(new Error('Share canceled')), true);
  assert.equal(isShareCancellation({ code: 'CANCELED' }), true);
  assert.equal(isShareCancellation(new Error('No PDF viewer')), false);
});
