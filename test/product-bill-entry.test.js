import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const source = fs.readFileSync(new URL('../client/src/ProductBillEntry.jsx', import.meta.url), 'utf8');

test('product bill entry exposes editable manual items and explicit discount modes', () => {
  assert.match(source, /manualItems/);
  assert.match(source, /Add manual item/);
  assert.match(source, /Manual item name/);
  assert.match(source, /Apply customer tier discount/);
  assert.match(source, /discountMode: tierDiscountEnabled \? 'tier'/);
  assert.match(source, /'custom' : 'none'/);
});

test('custom discount stays editable while typing and defaults to zero', () => {
  assert.match(source, /useState\('0'\)/);
  assert.match(source, /type="text" inputMode="decimal"/);
  assert.match(source, /setCustomDiscountValue\(e\.target\.value\)/);
  assert.match(source, /if \(customDiscountValue\.trim\(\) === ''\) setCustomDiscountValue\('0'\)/);
  assert.match(source, /parsedCustomValue > 100/);
});

test('custom discount supports percentage and fixed amount selectors', () => {
  assert.match(source, /Percentage %/);
  assert.match(source, /Fixed amount/);
  assert.match(source, /customDiscountType/);
  assert.match(source, /customDiscountValue/);
  assert.match(source, /customDiscountType === 'fixed'/);
});

test('billing mobile styles keep line items within the available width', () => {
  const styles = fs.readFileSync(new URL('../client/src/styles.css', import.meta.url), 'utf8');
  assert.match(styles, /\.manual-entry \.line-item \{ grid-template-columns: minmax\(0, 1fr\) 72px minmax\(76px, auto\) auto/);
  assert.match(styles, /\.bill-layout form > \.button \{ width: 100%; min-height: 50px; \}/);
  assert.match(source, /className="bill-layout bill-page"/);
  assert.match(source, /className="manual-entry manual-item-section"/);
  assert.match(source, /className="calculation bill-totals"/);
});

test('camera preview attaches after rendering and handles playback errors', () => {
  assert.match(source, /video\.srcObject = stream/);
  assert.match(source, /await video\.play\(\)/);
  assert.match(source, /video\.play failed/);
  assert.match(source, /autoPlay playsInline muted/);
  assert.doesNotMatch(source, /<video[^>]+controls=/);
  assert.match(source, /facingMode: \{ ideal: 'environment' \}/);
  assert.match(source, /cameraStartingRef/);
});

test('manual items expose an unchecked eligibility default and preserve the selected category', () => {
  assert.match(source, /includeInEligibleItems: false/);
  assert.match(source, /Include in Eligible Items/);
  assert.match(source, /includeInEligibleItems \}/);
  assert.match(source, /item\.includeInEligibleItems/);
});
