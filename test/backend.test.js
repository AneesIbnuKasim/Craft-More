import test, { before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import session from 'express-session';
import request from 'supertest';
import { MongoMemoryServer } from 'mongodb-memory-server';

process.env.NODE_ENV = 'test';
process.env.MONGODB_URI = 'mongodb://127.0.0.1:27017/craft-more-test';
process.env.SESSION_SECRET = 'test-session-secret-that-is-long-enough-123456';
process.env.STORE_TIMEZONE = 'Asia/Kolkata';
process.env.CLIENT_ORIGIN = 'http://localhost:5173';

const { connectDatabase, disconnectDatabase } = await import('../server/src/db.js');
const { createApp } = await import('../server/src/app.js');
const { Owner } = await import('../server/src/models/Owner.js');
const { Customer } = await import('../server/src/models/Customer.js');
const { Bill } = await import('../server/src/models/Bill.js');
const { AuditRecord } = await import('../server/src/models/AuditRecord.js');
const { Product } = await import('../server/src/models/Product.js');
const { Counter } = await import('../server/src/models/Counter.js');
const { InventoryMovement } = await import('../server/src/models/InventoryMovement.js');
const { LabelBatch } = await import('../server/src/models/LabelBatch.js');
const { discountPercentageForEligiblePaise, calculateBillAmounts } = await import('../server/src/services/discountService.js');
const { createProduct, updateProduct } = await import('../server/src/services/productService.js');
const { monthKey, previousMonthKey } = await import('../server/src/utils/dates.js');
const bcrypt = await import('bcryptjs');
const currentTestPeriod = monthKey(new Date(), 'Asia/Kolkata');
const productRouteSource = fs.readFileSync(new URL('../server/src/routes/products.js', import.meta.url), 'utf8');

let mongo;
let app;
let agent;

before(async () => {
  mongo = await MongoMemoryServer.create();
  await connectDatabase(mongo.getUri());
  await Promise.all([Customer.init(), Bill.init(), AuditRecord.init(), Owner.init(), LabelBatch.init(), Product.init(), Counter.init()]);
  await Owner.create({ email: 'owner@example.com', passwordHash: await bcrypt.hash('correct-horse-battery-staple', 10) });
  app = createApp({ mongoUri: mongo.getUri(), sessionStore: new session.MemoryStore() });
  agent = request.agent(app);
});

beforeEach(async () => {
  await Promise.all([Customer.deleteMany({}), Bill.deleteMany({}), AuditRecord.deleteMany({}), Product.deleteMany({}), InventoryMovement.deleteMany({}), LabelBatch.deleteMany({}), Counter.deleteMany({ _id: 'product-identifiers' })]);
});

after(async () => {
  await disconnectDatabase();
  await mongo.stop();
});

test('discount thresholds use exact paise boundaries', () => {
  assert.equal(discountPercentageForEligiblePaise(149999), 0);
  assert.equal(discountPercentageForEligiblePaise(150000), 8);
  assert.equal(discountPercentageForEligiblePaise(249999), 8);
  assert.equal(discountPercentageForEligiblePaise(250000), 10);
  assert.equal(discountPercentageForEligiblePaise(399999), 10);
  assert.equal(discountPercentageForEligiblePaise(400000), 12);
});

test('previous calendar month crosses the December to January boundary', () => {
  assert.equal(previousMonthKey(new Date('2027-01-02T02:00:00.000Z'), 'Asia/Kolkata'), '2026-12');
});

test('bill calculations discount eligible products only', () => {
  assert.deepEqual(calculateBillAmounts({ eligibleProductAmount: 200000, excludedProductAmount: 100000, discountPercentage: 12 }), { grossTotal: 300000, discountAmount: 24000, finalPayableAmount: 276000 });
});

test('private customer APIs reject unauthenticated requests', async () => {
  const response = await request(app).get('/api/customers');
  assert.equal(response.status, 401);
});

test('HTTPS Capacitor origin is allowed for production Android builds', async () => {
  const response = await request(app).get('/api/health').set('Origin', 'https://localhost');
  assert.equal(response.status, 200);
  assert.equal(response.headers['access-control-allow-origin'], 'https://localhost');
  assert.equal(response.headers['access-control-allow-credentials'], 'true');
});

test('owner can login and register/search a normalized customer', async () => {
  const origin = 'https://localhost';
  const preflight = await request(app).options('/api/auth/login').set('Origin', origin).set('Access-Control-Request-Method', 'POST').set('Access-Control-Request-Headers', 'content-type');
  assert.equal(preflight.status, 204);
  assert.equal(preflight.headers['access-control-allow-origin'], origin);
  assert.equal(preflight.headers['access-control-allow-credentials'], 'true');
  const login = await agent.post('/api/auth/login').set('Origin', origin).send({ email: 'owner@example.com', password: 'correct-horse-battery-staple' });
  assert.equal(login.status, 200);
  const sessionCookie = login.headers['set-cookie']?.find((cookie) => cookie.startsWith('craft_more.sid='));
  assert.ok(sessionCookie);
  assert.match(sessionCookie, /; Path=\//i);
  assert.match(sessionCookie, /; HttpOnly/i);
  assert.match(sessionCookie, /; Expires=/i);
  assert.doesNotMatch(sessionCookie, /; Domain=/i);
  assert.doesNotMatch(sessionCookie, /; Domain=Empty/i);
  assert.doesNotMatch(sessionCookie, /; Secure/i);
  assert.match(sessionCookie, /; SameSite=Lax/i);
  const me = await agent.get('/api/auth/me').set('Origin', origin);
  assert.equal(me.status, 200);
  const csrf = await agent.get('/api/auth/csrf').set('Origin', origin);
  assert.equal(csrf.status, 200);
  const protectedWithoutCsrf = await agent.post('/api/customers').set('Origin', origin).send({ name: 'Rejected CSRF Customer', mobileNumber: '9876543230' });
  assert.equal(protectedWithoutCsrf.status, 403);
  assert.equal(protectedWithoutCsrf.body.error.code, 'INVALID_CSRF_TOKEN');
  const created = await agent.post('/api/customers').set('Origin', origin).set('X-CSRF-Token', csrf.body.csrfToken).send({ name: 'Anees', mobileNumber: '+91 98765 43210' });
  assert.equal(created.status, 201);
  assert.equal(created.body.customer.mobileNumber, '9876543210');
  const found = await agent.get('/api/customers/search?q=987654');
  assert.equal(found.status, 200);
  assert.equal(found.body.total, 1);
  assert.equal(found.body.items[0].name, 'Anees');
});

test('products generate unique SKU and CODE128 barcode values, including concurrent creation', async () => {
  const productInput = (name) => ({ name, category: 'eligible', price: 10000, specialPrice: 9000, purchaseCost: 6500, stockQuantity: 1, lowStockThreshold: 1 });
  const first = await createProduct(productInput('Generated Notebook'));
  assert.match(first.sku, /^CM-\d{6}$/);
  assert.match(first.barcode, /^CM\d{6}$/);
  assert.equal(first.purchaseCost, 6500);
  const concurrent = await Promise.all(Array.from({ length: 8 }, (_, index) => createProduct(productInput(`Concurrent Product ${index}`))));
  const identifiers = [first, ...concurrent];
  assert.equal(new Set(identifiers.map((product) => product.sku)).size, identifiers.length);
  assert.equal(new Set(identifiers.map((product) => product.barcode)).size, identifiers.length);
});

test('product catalogue route matches its /api/products mount point', () => {
  assert.match(productRouteSource, /productRouter\.get\('\/', asyncHandler/);
  assert.doesNotMatch(productRouteSource, /productRouter\.get\('\/products', asyncHandler/);
});

test('manual product identifiers remain editable and duplicate values are rejected', async () => {
  const body = { name: 'Manual Identifier Product', sku: 'HAND-001', barcode: 'HAND-BAR-001', category: 'excluded', price: 20000, specialPrice: 18000, stockQuantity: 0, lowStockThreshold: 1 };
  const created = await createProduct(body);
  assert.equal(created.sku, body.sku);
  assert.equal(created.barcode, body.barcode);
  await assert.rejects(() => createProduct({ ...body, name: 'Duplicate SKU Product', barcode: 'HAND-BAR-002' }), (error) => error.code === 'DUPLICATE_SKU');
  await assert.rejects(() => createProduct({ ...body, name: 'Duplicate Barcode Product', sku: 'HAND-002' }), (error) => error.code === 'DUPLICATE_BARCODE');
});

test('existing products can be edited without regenerating identifiers', async () => {
  const created = await createProduct({ name: 'Editable Product', category: 'eligible', price: 20000, specialPrice: 18000, purchaseCost: 12000, stockQuantity: 2, lowStockThreshold: 1 });
  const other = await createProduct({ name: 'Other Product', category: 'eligible', price: 15000, specialPrice: 12000, stockQuantity: 1, lowStockThreshold: 1 });
  const updated = await updateProduct(created._id, { name: 'Edited Product', sku: created.sku, barcode: created.barcode, category: 'excluded', price: 25000, specialPrice: 22000, purchaseCost: 15000, stockQuantity: 5, lowStockThreshold: 2 });
  assert.equal(updated.name, 'Edited Product');
  assert.equal(updated.sku, created.sku);
  assert.equal(updated.barcode, created.barcode);
  assert.equal(updated.category, 'excluded');
  assert.equal(updated.stockQuantity, 5);
  assert.equal(updated.purchaseCost, 15000);
  await assert.rejects(() => updateProduct(created._id, { name: 'Edited Product', sku: other.sku, barcode: created.barcode, category: 'excluded', price: 25000, specialPrice: 22000, stockQuantity: 5, lowStockThreshold: 2 }), (error) => error.code === 'DUPLICATE_SKU');
});

test('duplicate normalized mobile is rejected by the unique index', async () => {
  const csrf = (await agent.get('/api/auth/csrf')).body.csrfToken;
  const first = await agent.post('/api/customers').set('X-CSRF-Token', csrf).send({ name: 'First Customer', mobileNumber: '9876543210' });
  assert.equal(first.status, 201);
  const duplicate = await agent.post('/api/customers').set('X-CSRF-Token', csrf).send({ name: 'Second Customer', mobileNumber: '+91-9876543210' });
  assert.equal(duplicate.status, 409);
});

test('customer profile and purchase history return calculated totals', async () => {
  const csrf = (await agent.get('/api/auth/csrf')).body.csrfToken;
  const created = await agent.post('/api/customers').set('X-CSRF-Token', csrf).send({ name: 'History Customer', mobileNumber: '9876543211' });
  const id = created.body.customer.id;
  await Bill.create({ billNumber: 'BILL-1', customerId: id, billDate: new Date(), reportingMonth: '2026-10', eligibleProductAmount: 200000, excludedProductAmount: 50000, grossTotal: 250000, discountPercentage: 0, discountAmount: 0, finalPayableAmount: 250000, idempotencyKey: 'test-1-key', requestHash: 'test-hash' });
  const profile = await agent.get(`/api/customers/${id}`);
  assert.equal(profile.status, 200);
  assert.equal(profile.body.customer.lifetimePurchases, 250000);
  const history = await agent.get(`/api/customers/${id}/purchases?month=10&year=2026`);
  assert.equal(history.status, 200);
  assert.equal(history.body.total, 1);
});

test('owner can edit a customer profile and mobile numbers remain unique', async () => {
  const csrf = (await agent.get('/api/auth/csrf')).body.csrfToken;
  const first = await agent.post('/api/customers').set('X-CSRF-Token', csrf).send({ name: 'Editable Customer', mobileNumber: '9876543220' });
  const second = await agent.post('/api/customers').set('X-CSRF-Token', csrf).send({ name: 'Another Customer', mobileNumber: '9876543221' });
  const updated = await agent.put(`/api/customers/${first.body.customer.id}`).set('X-CSRF-Token', csrf).send({ name: 'Updated Customer', mobileNumber: '+91 98765 43300' });
  assert.equal(updated.status, 200);
  assert.equal(updated.body.customer.name, 'Updated Customer');
  assert.equal(updated.body.customer.mobileNumber, '9876543300');
  const duplicate = await agent.put(`/api/customers/${first.body.customer.id}`).set('X-CSRF-Token', csrf).send({ name: 'Updated Customer', mobileNumber: second.body.customer.mobileNumber });
  assert.equal(duplicate.status, 409);
});

test('product billing uses special prices and reverses stock on cancellation', async () => {
  const csrf = (await agent.get('/api/auth/csrf')).body.csrfToken;
  const customer = await agent.post('/api/customers').set('X-CSRF-Token', csrf).send({ name: 'Product Customer', mobileNumber: '9876543222' });
  const productResponse = await agent.post('/api/products').set('X-CSRF-Token', csrf).send({ name: 'Craft Notebook', sku: 'NOTE-001', barcode: '8901234567890', category: 'eligible', price: 100000, specialPrice: 90000, stockQuantity: 5, lowStockThreshold: 1 });
  assert.equal(productResponse.status, 201);
  const product = productResponse.body.product;
  const lookup = await agent.get('/api/products/barcode/8901234567890');
  assert.equal(lookup.body.product._id, product._id);
  const created = await agent.post('/api/bills').set('X-CSRF-Token', csrf).set('Idempotency-Key', 'product-bill-key').send({ customerId: customer.body.customer.id, lineItems: [{ productId: product._id, quantity: 2 }] });
  assert.equal(created.status, 201);
  assert.equal(created.body.bill.lineItems[0].unitPrice, 90000);
  assert.equal(created.body.bill.eligibleProductAmount, 180000);
  assert.equal((await Product.findById(product._id)).stockQuantity, 3);
  assert.equal(await InventoryMovement.countDocuments({ productId: product._id, type: 'sale' }), 1);
  const cancelled = await agent.post(`/api/bills/${created.body.bill._id}/cancel`).set('X-CSRF-Token', csrf).send({ reason: 'Customer changed mind' });
  assert.equal(cancelled.status, 200);
  assert.equal((await Product.findById(product._id)).stockQuantity, 5);
  assert.equal(await InventoryMovement.countDocuments({ productId: product._id, type: 'sale_reversal' }), 1);
});

test('manual bill lines are included in totals without stock movements and support explicit discount modes', async () => {
  const csrf = (await agent.get('/api/auth/csrf')).body.csrfToken;
  const customer = await agent.post('/api/customers').set('X-CSRF-Token', csrf).send({ name: 'Manual Item Customer', mobileNumber: '9876543225' });
  const productResponse = await agent.post('/api/products').set('X-CSRF-Token', csrf).send({ name: 'Manual Test Product', sku: 'MANUAL-PRODUCT-001', barcode: '8901234567895', category: 'eligible', price: 200000, specialPrice: 180000, stockQuantity: 4, lowStockThreshold: 1 });
  const product = productResponse.body.product;
  const created = await agent.post('/api/bills').set('X-CSRF-Token', csrf).set('Idempotency-Key', 'manual-bill-key').send({ customerId: customer.body.customer.id, lineItems: [{ productId: product._id, quantity: 1 }], manualItems: [{ name: 'Gift wrapping', quantity: 2, unitPrice: 2500 }], discountMode: 'custom', customDiscountPercentage: 10 });
  assert.equal(created.status, 201);
  assert.equal(created.body.bill.discountMode, 'custom');
  assert.equal(created.body.bill.discountPercentage, 10);
  assert.equal(created.body.bill.eligibleProductAmount, 180000);
  assert.equal(created.body.bill.excludedProductAmount, 5000);
  assert.equal(created.body.bill.manualAmount, 5000);
  assert.equal(created.body.bill.grossTotal, 185000);
  assert.equal(created.body.bill.discountAmount, 18000);
  assert.equal(created.body.bill.finalPayableAmount, 167000);
  assert.equal(created.body.bill.lineItems.filter((item) => item.type === 'manual').length, 1);
  assert.equal((await Product.findById(product._id)).stockQuantity, 3);
  assert.equal(await InventoryMovement.countDocuments({ productId: product._id, type: 'sale' }), 1);
  const corrected = await agent.put(`/api/bills/${created.body.bill._id}`).set('X-CSRF-Token', csrf).send({ lineItems: [{ productId: product._id, quantity: 1 }], manualItems: [{ name: 'Gift wrapping', quantity: 3, unitPrice: 2500 }], reason: 'Added one wrapping service' });
  assert.equal(corrected.status, 200);
  assert.equal(corrected.body.bill.discountMode, 'custom');
  assert.equal(corrected.body.bill.discountPercentage, 10);
  assert.equal(corrected.body.bill.manualAmount, 7500);
  assert.equal((await Product.findById(product._id)).stockQuantity, 3);
  const cancelled = await agent.post(`/api/bills/${created.body.bill._id}/cancel`).set('X-CSRF-Token', csrf).send({ reason: 'Manual test cleanup' });
  assert.equal(cancelled.status, 200);
  assert.equal((await Product.findById(product._id)).stockQuantity, 4);
  assert.equal(await InventoryMovement.countDocuments({ productId: product._id, type: 'sale_reversal' }), 1);
});

test('new line-item bills default to no discount unless a mode is selected', async () => {
  const csrf = (await agent.get('/api/auth/csrf')).body.csrfToken;
  const customer = await agent.post('/api/customers').set('X-CSRF-Token', csrf).send({ name: 'No Discount Customer', mobileNumber: '9876543226' });
  const created = await agent.post('/api/bills').set('X-CSRF-Token', csrf).set('Idempotency-Key', 'no-discount-bill-key').send({ customerId: customer.body.customer.id, manualItems: [{ name: 'Consultation', quantity: 1, unitPrice: 100000 }] });
  assert.equal(created.status, 201);
  assert.equal(created.body.bill.discountMode, 'none');
  assert.equal(created.body.bill.discountPercentage, 0);
  assert.equal(created.body.bill.eligibleProductAmount, 0);
  assert.equal(created.body.bill.excludedProductAmount, 100000);
  assert.equal(created.body.bill.manualAmount, 100000);
  assert.equal(created.body.bill.finalPayableAmount, 100000);
});

test('manual item eligibility controls eligible and excluded totals', async () => {
  const csrf = (await agent.get('/api/auth/csrf')).body.csrfToken;
  const customer = await agent.post('/api/customers').set('X-CSRF-Token', csrf).send({ name: 'Manual Eligibility Customer', mobileNumber: '9876543228' });
  const created = await agent.post('/api/bills').set('X-CSRF-Token', csrf).set('Idempotency-Key', 'manual-eligibility-key').send({
    customerId: customer.body.customer.id,
    manualItems: [
      { name: 'Included service', quantity: 2, unitPrice: 2500, includeInEligibleItems: true },
      { name: 'Excluded service', quantity: 1, unitPrice: 3000, includeInEligibleItems: false }
    ],
    discountMode: 'custom',
    customDiscountType: 'percentage',
    customDiscountValue: 10
  });
  assert.equal(created.status, 201);
  assert.equal(created.body.bill.eligibleProductAmount, 5000);
  assert.equal(created.body.bill.excludedProductAmount, 3000);
  assert.equal(created.body.bill.manualAmount, 8000);
  assert.deepEqual(created.body.bill.lineItems.map((item) => item.category), ['eligible', 'excluded']);
  assert.equal(created.body.bill.discountAmount, 500);
});

test('fixed custom discounts apply only to eligible products and cannot exceed them', async () => {
  const csrf = (await agent.get('/api/auth/csrf')).body.csrfToken;
  const customer = await agent.post('/api/customers').set('X-CSRF-Token', csrf).send({ name: 'Fixed Discount Customer', mobileNumber: '9876543227' });
  const eligible = await agent.post('/api/products').set('X-CSRF-Token', csrf).send({ name: 'Fixed Eligible Product', sku: 'FIXED-ELIGIBLE', barcode: 'FIXED-ELIGIBLE-001', category: 'eligible', price: 100000, specialPrice: 80000, stockQuantity: 2, lowStockThreshold: 1 });
  const excluded = await agent.post('/api/products').set('X-CSRF-Token', csrf).send({ name: 'Fixed Excluded Product', sku: 'FIXED-EXCLUDED', barcode: 'FIXED-EXCLUDED-001', category: 'excluded', price: 50000, specialPrice: 50000, stockQuantity: 2, lowStockThreshold: 1 });
  const created = await agent.post('/api/bills').set('X-CSRF-Token', csrf).set('Idempotency-Key', 'fixed-discount-bill-key').send({ customerId: customer.body.customer.id, lineItems: [{ productId: eligible.body.product._id, quantity: 1 }, { productId: excluded.body.product._id, quantity: 1 }], discountMode: 'custom', customDiscountType: 'fixed', customDiscountValue: 10000 });
  assert.equal(created.status, 201);
  assert.equal(created.body.bill.customDiscountType, 'fixed');
  assert.equal(created.body.bill.customDiscountValue, 10000);
  assert.equal(created.body.bill.discountPercentage, 0);
  assert.equal(created.body.bill.eligibleProductAmount, 80000);
  assert.equal(created.body.bill.excludedProductAmount, 50000);
  assert.equal(created.body.bill.discountAmount, 10000);
  assert.equal(created.body.bill.finalPayableAmount, 120000);
  const invalid = await agent.post('/api/bills').set('X-CSRF-Token', csrf).set('Idempotency-Key', 'fixed-discount-invalid-key').send({ customerId: customer.body.customer.id, lineItems: [{ productId: eligible.body.product._id, quantity: 1 }], discountMode: 'custom', customDiscountType: 'fixed', customDiscountValue: 80001 });
  assert.equal(invalid.status, 400);
  assert.equal(invalid.body.error.code, 'INVALID_FIXED_DISCOUNT');
});

test('product bill correction adjusts stock by the quantity delta', async () => {
  const csrf = (await agent.get('/api/auth/csrf')).body.csrfToken;
  const customer = await agent.post('/api/customers').set('X-CSRF-Token', csrf).send({ name: 'Correction Product Customer', mobileNumber: '9876543223' });
  const productResponse = await agent.post('/api/products').set('X-CSRF-Token', csrf).send({ name: 'Craft Pen', sku: 'PEN-001', barcode: '8901234567891', category: 'eligible', price: 50000, specialPrice: 45000, stockQuantity: 5, lowStockThreshold: 1 });
  const product = productResponse.body.product;
  const created = await agent.post('/api/bills').set('X-CSRF-Token', csrf).set('Idempotency-Key', 'product-correction-key').send({ customerId: customer.body.customer.id, lineItems: [{ productId: product._id, quantity: 1 }] });
  const corrected = await agent.put(`/api/bills/${created.body.bill._id}`).set('X-CSRF-Token', csrf).send({ lineItems: [{ productId: product._id, quantity: 3 }], reason: 'Customer added two pens' });
  assert.equal(corrected.status, 200);
  assert.equal(corrected.body.bill.lineItems[0].quantity, 3);
  assert.equal(corrected.body.bill.eligibleProductAmount, 135000);
  assert.equal((await Product.findById(product._id)).stockQuantity, 2);
  const reduced = await agent.put(`/api/bills/${created.body.bill._id}`).set('X-CSRF-Token', csrf).send({ lineItems: [{ productId: product._id, quantity: 1 }], reason: 'Customer returned two pens' });
  assert.equal(reduced.status, 200);
  assert.equal((await Product.findById(product._id)).stockQuantity, 4);
});

test('product bill correction rejects invalid quantities and insufficient stock without changing the bill', async () => {
  const csrf = (await agent.get('/api/auth/csrf')).body.csrfToken;
  const customer = await agent.post('/api/customers').set('X-CSRF-Token', csrf).send({ name: 'Invalid Quantity Customer', mobileNumber: '9876543224' });
  const productResponse = await agent.post('/api/products').set('X-CSRF-Token', csrf).send({ name: 'Craft Eraser', sku: 'ERASER-001', barcode: '8901234567892', category: 'eligible', price: 20000, specialPrice: 18000, stockQuantity: 2, lowStockThreshold: 1 });
  const product = productResponse.body.product;
  const created = await agent.post('/api/bills').set('X-CSRF-Token', csrf).set('Idempotency-Key', 'invalid-correction-key').send({ customerId: customer.body.customer.id, lineItems: [{ productId: product._id, quantity: 1 }] });
  const invalid = await agent.put(`/api/bills/${created.body.bill._id}`).set('X-CSRF-Token', csrf).send({ lineItems: [{ productId: product._id, quantity: 0 }], reason: 'Invalid quantity' });
  assert.equal(invalid.status, 400);
  assert.equal(invalid.body.error.code, 'INVALID_LINE_ITEM');
  const insufficient = await agent.put(`/api/bills/${created.body.bill._id}`).set('X-CSRF-Token', csrf).send({ lineItems: [{ productId: product._id, quantity: 3 }], reason: 'Too many items' });
  assert.equal(insufficient.status, 409);
  assert.equal(insufficient.body.error.code, 'INSUFFICIENT_STOCK');
  const detail = await agent.get(`/api/bills/${created.body.bill._id}`);
  assert.equal(detail.body.bill.lineItems[0].quantity, 1);
  assert.equal((await Product.findById(product._id)).stockQuantity, 1);
  assert.equal(detail.body.bill.audits.length, 0);
});

test('bulk label preview and history use authoritative product snapshots without changing stock', async () => {
  const csrf = (await agent.get('/api/auth/csrf')).body.csrfToken;
  const templateUpdate = await agent.put('/api/auth/label-template').set('X-CSRF-Token', csrf).send({ shopName: 'CM LABELS', showSku: false, showRegularPrice: true, showSellingPrice: true, nameFontSize: 10, priceFontSize: 12, barcodeHeight: 8, barcodeWidth: 44, alignment: 'center', margin: 2 });
  assert.equal(templateUpdate.status, 200);
  const firstResponse = await agent.post('/api/products').set('X-CSRF-Token', csrf).send({ name: 'Label Notebook', sku: 'LABEL-NOTE-001', barcode: '8901234567893', category: 'eligible', price: 100000, specialPrice: 85000, stockQuantity: 9, lowStockThreshold: 1 });
  const secondResponse = await agent.post('/api/products').set('X-CSRF-Token', csrf).send({ name: 'Label Pen', sku: 'LABEL-PEN-001', barcode: '8901234567894', category: 'excluded', price: 50000, specialPrice: 45000, stockQuantity: 6, lowStockThreshold: 1 });
  const first = firstResponse.body.product;
  const second = secondResponse.body.product;
  const preview = await agent.post('/api/products/labels/preview').set('X-CSRF-Token', csrf).send({ items: [{ productId: first._id, quantity: 2 }, { productId: second._id, quantity: 3, barcode: 'fake' }] });
  assert.equal(preview.status, 200);
  assert.equal(preview.body.totalLabels, 5);
  assert.equal(preview.body.labels.length, 5);
  assert.equal(preview.body.items[0].sellingPrice, 85000);
  assert.equal(preview.body.items[0].barcode, '8901234567893');
  const created = await agent.post('/api/products/labels').set('X-CSRF-Token', csrf).send({ items: [{ productId: first._id, quantity: 2, regularPrice: 90000, sellingPrice: 70000 }] });
  assert.equal(created.status, 201);
  assert.equal(created.body.batch.items[0].regularPrice, 90000);
  assert.equal(created.body.batch.items[0].sellingPrice, 70000);
  assert.equal(created.body.batch.template.shopName, 'CM LABELS');
  assert.equal(created.body.batch.template.showSku, false);
  assert.equal(created.body.labels.length, 2);
  const unchangedProduct = await Product.findById(first._id);
  assert.equal(unchangedProduct.stockQuantity, 9);
  assert.equal(unchangedProduct.price, 100000);
  assert.equal(unchangedProduct.specialPrice, 85000);
  const history = await agent.get('/api/products/labels/history');
  assert.equal(history.status, 200);
  assert.equal(history.body.total, 1);
  const reprint = await agent.get(`/api/products/labels/history/${created.body.batch._id}`);
  assert.equal(reprint.status, 200);
  assert.equal(reprint.body.labels[0].sellingPrice, 70000);
  const submitted = await agent.post(`/api/products/labels/history/${created.body.batch._id}/submitted`).set('X-CSRF-Token', csrf);
  assert.equal(submitted.status, 200);
  assert.equal(submitted.body.batch.status, 'submitted');
  const submittedAgain = await agent.post(`/api/products/labels/history/${created.body.batch._id}/submitted`).set('X-CSRF-Token', csrf);
  assert.equal(submittedAgain.status, 200);
  assert.equal(submittedAgain.body.batch.status, 'submitted');
});

test('bill creation uses the previous calendar month and preserves calculations', async () => {
  const csrf = (await agent.get('/api/auth/csrf')).body.csrfToken;
  const customer = await agent.post('/api/customers').set('X-CSRF-Token', csrf).send({ name: 'Bill Customer', mobileNumber: '9876543212' });
  const customerId = customer.body.customer.id;
  await Bill.create({ billNumber: 'BILL-PREVIOUS', customerId, billDate: new Date('2026-09-15T10:00:00+05:30'), reportingMonth: '2026-09', eligibleProductAmount: 250000, excludedProductAmount: 999999, grossTotal: 1249999, discountPercentage: 0, discountAmount: 0, finalPayableAmount: 1249999, idempotencyKey: 'previous-key', requestHash: 'previous-hash' });
  const created = await agent.post('/api/bills').set('X-CSRF-Token', csrf).set('Idempotency-Key', 'current-bill-key').send({ customerId, billDate: '2026-10-10T10:00:00+05:30', eligibleProductAmount: 200000, excludedProductAmount: 100000 });
  assert.equal(created.status, 201);
  assert.equal(created.body.bill.discountPercentage, 10);
  assert.equal(created.body.bill.grossTotal, 300000);
  assert.equal(created.body.bill.discountAmount, 20000);
  assert.equal(created.body.bill.finalPayableAmount, 280000);
  assert.equal(created.body.eligibility.previousMonth, '2026-09');
});

test('duplicate bill submissions are idempotent and current purchases do not change eligibility', async () => {
  const csrf = (await agent.get('/api/auth/csrf')).body.csrfToken;
  const customer = await agent.post('/api/customers').set('X-CSRF-Token', csrf).send({ name: 'Idempotent Customer', mobileNumber: '9876543213' });
  const body = { customerId: customer.body.customer.id, billDate: `${currentTestPeriod}-11T10:00:00+05:30`, eligibleProductAmount: 450000, excludedProductAmount: 0 };
  const first = await agent.post('/api/bills').set('X-CSRF-Token', csrf).set('Idempotency-Key', 'same-bill-key').send(body);
  const retry = await agent.post('/api/bills').set('X-CSRF-Token', csrf).set('Idempotency-Key', 'same-bill-key').send(body);
  assert.equal(first.status, 201);
  assert.equal(retry.status, 200);
  assert.equal(retry.body.idempotent, true);
  assert.equal(await Bill.countDocuments({ idempotencyKey: 'same-bill-key' }), 1);
  const profile = await agent.get(`/api/customers/${body.customerId}`);
  assert.equal(profile.body.customer.discountPercentage, 0);
});

test('cancellation removes a bill from active totals and preserves audit history', async () => {
  const csrf = (await agent.get('/api/auth/csrf')).body.csrfToken;
  const customer = await agent.post('/api/customers').set('X-CSRF-Token', csrf).send({ name: 'Cancel Customer', mobileNumber: '9876543214' });
  const created = await agent.post('/api/bills').set('X-CSRF-Token', csrf).set('Idempotency-Key', 'cancel-bill-key').send({ customerId: customer.body.customer.id, eligibleProductAmount: 200000, excludedProductAmount: 50000 });
  const cancelled = await agent.post(`/api/bills/${created.body.bill._id}/cancel`).set('X-CSRF-Token', csrf).send({ reason: 'Entered in error' });
  assert.equal(cancelled.status, 200);
  assert.equal(cancelled.body.bill.status, 'cancelled');
  const profile = await agent.get(`/api/customers/${customer.body.customer.id}`);
  assert.equal(profile.body.customer.lifetimePurchases, 0);
  assert.equal(profile.body.customer.validBills, 0);
  const detail = await agent.get(`/api/bills/${created.body.bill._id}`);
  assert.equal(detail.body.bill.audits.length, 1);
  assert.equal(detail.body.bill.audits[0].actionType, 'cancellation');
});

test('correction recalculates the bill using the bill date eligibility and records an audit', async () => {
  const csrf = (await agent.get('/api/auth/csrf')).body.csrfToken;
  const customer = await agent.post('/api/customers').set('X-CSRF-Token', csrf).send({ name: 'Correction Customer', mobileNumber: '9876543215' });
  const created = await agent.post('/api/bills').set('X-CSRF-Token', csrf).set('Idempotency-Key', 'correction-bill-key').send({ customerId: customer.body.customer.id, billDate: '2026-10-12T10:00:00+05:30', eligibleProductAmount: 100000, excludedProductAmount: 50000 });
  const corrected = await agent.put(`/api/bills/${created.body.bill._id}`).set('X-CSRF-Token', csrf).send({ eligibleProductAmount: 150000, excludedProductAmount: 50000, reason: 'Corrected eligible amount' });
  assert.equal(corrected.status, 200);
  assert.equal(corrected.body.bill.discountPercentage, 0);
  assert.equal(corrected.body.bill.discountAmount, 0);
  assert.equal(corrected.body.bill.audits.length, 1);
  assert.equal(corrected.body.bill.audits[0].actionType, 'correction');
});

test('dashboard and report endpoints return database-derived results', async () => {
  const csrf = (await agent.get('/api/auth/csrf')).body.csrfToken;
  const customer = await agent.post('/api/customers').set('X-CSRF-Token', csrf).send({ name: 'Report Customer', mobileNumber: '9876543216' });
  const bill = await agent.post('/api/bills').set('X-CSRF-Token', csrf).set('Idempotency-Key', 'report-bill-key').send({ customerId: customer.body.customer.id, billDate: `${currentTestPeriod}-13T10:00:00+05:30`, eligibleProductAmount: 200000, excludedProductAmount: 50000 });
  assert.equal(bill.status, 201);
  const dashboard = await agent.get('/api/dashboard/summary');
  assert.equal(dashboard.status, 200);
  assert.equal(dashboard.body.currentMonth.validBills, 1);
  const sales = await agent.get(`/api/reports/monthly-sales?period=${currentTestPeriod}`);
  assert.equal(sales.status, 200);
  assert.equal(sales.body.grossSales, 250000);
  const customers = await agent.get(`/api/reports/customers?period=${currentTestPeriod}`);
  assert.equal(customers.status, 200);
  assert.equal(customers.body.items.length, 1);
  const discounts = await agent.get(`/api/reports/discounts?period=${currentTestPeriod}`);
  assert.equal(discounts.status, 200);
  assert.equal(discounts.body.bills.length, 1);
});

test('two authenticated devices share data and concurrent idempotent bills stay consistent', async () => {
  const deviceA = request.agent(app);
  const deviceB = request.agent(app);
  await Promise.all([
    deviceA.post('/api/auth/login').send({ email: 'owner@example.com', password: 'correct-horse-battery-staple' }),
    deviceB.post('/api/auth/login').send({ email: 'owner@example.com', password: 'correct-horse-battery-staple' })
  ]);
  const [csrfA, csrfB] = await Promise.all([deviceA.get('/api/auth/csrf'), deviceB.get('/api/auth/csrf')]);
  const created = await deviceA.post('/api/customers').set('X-CSRF-Token', csrfA.body.csrfToken).send({ name: 'Shared Device Customer', mobileNumber: '9876543217' });
  assert.equal(created.status, 201);
  const visibleOnDeviceB = await deviceB.get('/api/customers/search?q=9876543217');
  assert.equal(visibleOnDeviceB.status, 200);
  assert.equal(visibleOnDeviceB.body.total, 1);
  const billBody = { customerId: created.body.customer.id, eligibleProductAmount: 150000, excludedProductAmount: 25000 };
  const responses = await Promise.all([
    deviceA.post('/api/bills').set('X-CSRF-Token', csrfA.body.csrfToken).set('Idempotency-Key', 'concurrent-device-bill').send(billBody),
    deviceB.post('/api/bills').set('X-CSRF-Token', csrfB.body.csrfToken).set('Idempotency-Key', 'concurrent-device-bill').send(billBody)
  ]);
  assert.deepEqual(responses.map((response) => response.status).sort(), [200, 201]);
  assert.equal(await Bill.countDocuments({ idempotencyKey: 'concurrent-device-bill' }), 1);
});
