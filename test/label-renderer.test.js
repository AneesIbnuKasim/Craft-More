import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const renderer = await readFile(new URL('../client/src/LabelRenderer.jsx', import.meta.url), 'utf8');
const printing = await readFile(new URL('../client/src/LabelPrinting.jsx', import.meta.url), 'utf8');
const styles = await readFile(new URL('../client/src/styles.css', import.meta.url), 'utf8');

test('shared label renderer keeps SKU below the barcode and respects visibility', () => {
  assert.match(renderer, /settings\.showSku && item\.sku && <div className="label-sku">/);
  assert.match(renderer, /<BarcodeGraphic[\s\S]*settings\.showSku/);
  assert.doesNotMatch(renderer, /label-barcode-number/);
  assert.doesNotMatch(renderer, /textDecoration|line-through/);
  assert.match(renderer, /width:50mm;height:25mm;box-sizing:border-box/);
});

test('label printing uses shared markup and same-page iframe printing', () => {
  assert.match(printing, /renderToStaticMarkup\(<LabelRenderer/);
  assert.match(printing, /document\.createElement\('iframe'\)/);
  assert.match(printing, /frame\.contentWindow\.focus\(\); frame\.contentWindow\.print\(\)/);
  assert.match(printing, /staging\.querySelectorAll\('svg\.label-barcode'\)/);
  assert.match(printing, /@page\{size:58mm auto;margin:0\}/);
  assert.match(printing, /labelPrintCss/);
  assert.doesNotMatch(printing, /window\.open\(/);
});

test('native label printing rasterizes the shared renderer and records success separately', () => {
  assert.match(printing, /renderLabelToBitmap/);
  assert.match(printing, /canvas\.toDataURL\('image\/png'\)/);
  assert.match(printing, /const NATIVE_LABEL_WIDTH = 384/);
  assert.match(printing, /const NATIVE_LABEL_HEIGHT = 192/);
  assert.match(printing, /printerService\.printImage\(image, label\.copies, \{ productId/);
  assert.match(printing, /result\?\.transmitted/);
  assert.match(printing, /api\.markLabelBatchSubmitted\(batch\._id\)/);
  assert.match(printing, /if \(native\)/);
});

test('product selection rows provide a dedicated checkbox column', () => {
  assert.match(styles, /\.label-product-row \{ display: grid; width: 100%; grid-template-columns: 28px minmax\(0, 1fr\) auto/);
  assert.match(styles, /\.label-product-row input\[type="checkbox"\][\s\S]*align-self: center/);
});

test('label printing exposes copy totals and guarded individual/all print actions', () => {
  assert.match(printing, /Copies/);
  assert.match(printing, /Print this/);
  assert.match(printing, /Print all labels/);
  assert.match(printing, /Large batch: you will be asked to confirm/);
  assert.match(printing, /if \(busy \|\| printInProgress\.current\) return/);
  assert.match(printing, /window\.confirm\(/);
});

test('label preview sends the selected template and validates returned labels', () => {
  assert.match(printing, /api\.previewLabels\(labelPayload\(\), template\)/);
  assert.match(printing, /Array\.isArray\(result\?\.labels\)/);
});

test('label printing exposes independent PDF export actions', () => {
  assert.match(printing, /Export labels to PDF/);
  assert.match(printing, /Download PDF/);
  assert.match(printing, /Open PDF/);
  assert.match(printing, /Share PDF/);
  assert.match(printing, /createLabelPdf\(result\.labels/);
  assert.match(printing, /Unable to save the PDF/);
  assert.match(printing, /Unable to open the PDF/);
});
