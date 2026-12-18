import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const app = fs.readFileSync(new URL('../client/src/App.jsx', import.meta.url), 'utf8');
const editor = fs.readFileSync(new URL('../client/src/ProductEditor.jsx', import.meta.url), 'utf8');

test('product catalogue opens the existing editor and refreshes the edited row', () => {
  assert.match(app, /import \{ ProductEditor \} from '\.\/ProductEditor\.jsx';/);
  assert.match(app, /setEditingProduct\(item\)/);
  assert.match(app, /const saveEditedProduct = async \(\) => \{ await load\(\)/);
  assert.match(app, /<ProductEditor product=\{editingProduct\}/);
});

test('product editor preserves editable identifiers and sends the existing update API request', () => {
  assert.match(editor, /sku: product\.sku/);
  assert.match(editor, /barcode: product\.barcode/);
  assert.match(editor, /purchaseCost/);
  assert.match(editor, /Product cost \/ purchase cost/);
  assert.match(editor, /api\.updateProduct\(product\._id/);
  assert.match(editor, /lowStockThreshold/);
});

test('products page includes purchase cost, details, edit, and catalogue refresh behavior', () => {
  assert.match(app, /purchaseCost/);
  assert.match(app, /ProductDetails/);
  assert.match(app, /Product cost \/ purchase cost/);
  assert.match(app, /setDetailsProduct\(item\)/);
  assert.match(app, /setEditingProduct\(item\)/);
  assert.match(app, /const saveEditedProduct = async \(\) => \{ await load\(\)/);
});
