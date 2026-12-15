import crypto from 'node:crypto';
import mongoose from 'mongoose';
import { Bill } from '../models/Bill.js';
import { AuditRecord } from '../models/AuditRecord.js';
import { Counter } from '../models/Counter.js';
import { Customer } from '../models/Customer.js';
import { Product } from '../models/Product.js';
import { InventoryMovement } from '../models/InventoryMovement.js';
import { AppError } from '../utils/http.js';
import { monthKey, previousMonthKey } from '../utils/dates.js';
import { calculateBillAmounts, discountPercentageForEligiblePaise } from './discountService.js';

const pageSize = (value) => Math.min(Math.max(Number.parseInt(value ?? '20', 10) || 20, 1), 100);
const objectId = (value, label) => {
  if (!mongoose.isValidObjectId(value)) throw new AppError(400, `Invalid ${label}`, `INVALID_${label.toUpperCase()}_ID`);
  return new mongoose.Types.ObjectId(value);
};

const amount = (value, field) => {
  if (!Number.isInteger(value) || value < 0 || value > Number.MAX_SAFE_INTEGER) throw new AppError(400, `${field} must be a non-negative integer number of paise`, 'INVALID_AMOUNT');
  return value;
};

const billDate = (value) => {
  const parsed = value === undefined ? new Date() : new Date(value);
  if (Number.isNaN(parsed.getTime())) throw new AppError(400, 'billDate must be a valid date', 'INVALID_BILL_DATE');
  return parsed;
};

const validateIdempotencyKey = (value) => {
  if (typeof value !== 'string' || value.length < 8 || value.length > 128) throw new AppError(400, 'Idempotency-Key must be 8 to 128 characters', 'INVALID_IDEMPOTENCY_KEY');
  return value;
};

const requestHash = ({ customerId, billDate: date, eligibleProductAmount, excludedProductAmount, manualAmount, lineItems, manualItems, discountMode, customDiscountType, customDiscountValue }) => crypto.createHash('sha256').update(JSON.stringify({ customerId: String(customerId), billDate: date ? date.toISOString() : null, eligibleProductAmount, excludedProductAmount, manualAmount, lineItems: lineItems ?? null, manualItems: manualItems ?? null, discountMode, customDiscountType, customDiscountValue })).digest('hex');

const lineItemQuantity = (value) => {
  if (!Number.isInteger(value) || value < 1) throw new AppError(400, 'Line item quantity must be a positive integer', 'INVALID_LINE_ITEM');
  return value;
};

const lineItemAmount = (value, field) => {
  if (!Number.isInteger(value) || value < 0) throw new AppError(400, `${field} must be a non-negative integer number of paise`, 'INVALID_LINE_ITEM');
  return value;
};

const discountMode = (value, legacy = false) => {
  const mode = value === undefined ? (legacy ? 'tier' : 'none') : value;
  if (!['tier', 'custom', 'none'].includes(mode)) throw new AppError(400, 'discountMode must be tier, custom, or none', 'INVALID_DISCOUNT_MODE');
  return mode;
};

const customDiscount = (value) => {
  const percentage = value === undefined ? 0 : Number(value);
  if (!Number.isFinite(percentage) || percentage < 0 || percentage > 100) throw new AppError(400, 'customDiscountPercentage must be between 0 and 100', 'INVALID_DISCOUNT_PERCENTAGE');
  return percentage;
};

const customDiscountType = (value) => {
  const type = value === undefined ? 'percentage' : value;
  if (!['percentage', 'fixed'].includes(type)) throw new AppError(400, 'customDiscountType must be percentage or fixed', 'INVALID_DISCOUNT_TYPE');
  return type;
};

const customDiscountValue = (value, type) => type === 'fixed'
  ? amount(value === undefined ? 0 : Number(value), 'customDiscountValue')
  : customDiscount(value);

const resolveLineItems = async (rawItems) => {
  if (!Array.isArray(rawItems) || rawItems.length === 0) throw new AppError(400, 'At least one product line is required', 'INVALID_LINE_ITEMS');
  const requested = new Map();
  for (const raw of rawItems) {
    const productId = objectId(raw.productId, 'product');
    const quantity = lineItemQuantity(raw.quantity);
    const key = String(productId);
    requested.set(key, { productId, quantity: (requested.get(key)?.quantity ?? 0) + quantity, unitPrice: raw.unitPrice });
  }
  const products = await Product.find({ _id: { $in: [...requested.values()].map(({ productId }) => productId) }, active: true }).lean();
  const byId = new Map(products.map((product) => [String(product._id), product]));
  if (products.length !== requested.size) throw new AppError(404, 'One or more products are unavailable', 'PRODUCT_NOT_FOUND');
  const lineItems = [];
  for (const { productId, quantity, unitPrice: override } of requested.values()) {
    const product = byId.get(String(productId));
    const specialUnitPrice = product.specialPrice;
    const unitPrice = override === undefined ? specialUnitPrice : lineItemAmount(override, 'unitPrice');
    const lineTotal = unitPrice * quantity;
    lineItems.push({ type: 'product', productId, name: product.name, barcode: product.barcode, category: product.category, quantity, regularUnitPrice: product.price, specialUnitPrice, unitPrice, specialSaving: Math.max(product.price - unitPrice, 0) * quantity, lineTotal });
  }
  return lineItems;
};

const resolveManualItems = (rawItems) => {
  if (rawItems === undefined) return [];
  if (!Array.isArray(rawItems)) throw new AppError(400, 'manualItems must be an array', 'INVALID_MANUAL_ITEMS');
  return rawItems.map((raw) => {
    if (typeof raw?.name !== 'string' || raw.name.trim().length < 1 || raw.name.trim().length > 120) throw new AppError(400, 'Manual item name must be between 1 and 120 characters', 'INVALID_MANUAL_ITEM');
    const quantity = lineItemQuantity(Number(raw.quantity));
    const unitPrice = lineItemAmount(Number(raw.unitPrice), 'Manual unitPrice');
    const category = raw.includeInEligibleItems === true ? 'eligible' : 'excluded';
    return { type: 'manual', name: raw.name.trim(), barcode: '', category, quantity, regularUnitPrice: unitPrice, specialUnitPrice: unitPrice, unitPrice, specialSaving: 0, lineTotal: unitPrice * quantity };
  });
};

const discountFor = (mode, type, value, eligibility, eligibleProductAmount) => {
  if (mode === 'tier') return { percentage: eligibility.discountPercentage };
  if (mode === 'custom' && type === 'fixed') {
    if (value > eligibleProductAmount) throw new AppError(400, 'Fixed discount cannot exceed the eligible product amount', 'INVALID_FIXED_DISCOUNT');
    return { percentage: 0, fixedAmount: value };
  }
  if (mode === 'custom') return { percentage: value };
  return { percentage: 0 };
};

const reserveStock = async (lineItems) => {
  const reserved = [];
  try {
    for (const item of lineItems) {
      const product = await Product.findOneAndUpdate({ _id: item.productId, active: true, stockQuantity: { $gte: item.quantity } }, { $inc: { stockQuantity: -item.quantity } }, { new: true }).lean();
      if (!product) throw new AppError(409, `Insufficient stock for ${item.name}`, 'INSUFFICIENT_STOCK');
      await InventoryMovement.create({ productId: product._id, type: 'sale', quantity: -item.quantity, stockAfter: product.stockQuantity });
      reserved.push({ ...item, stockAfter: product.stockQuantity });
    }
    return reserved;
  } catch (error) {
    await restoreStock(reserved, null, 'Sale reservation rollback');
    throw error;
  }
};

const restoreStock = async (lineItems, billId, reason = 'Sale reversal') => {
  for (const item of lineItems ?? []) {
    if (!item.productId) continue;
    const product = await Product.findByIdAndUpdate(item.productId, { $inc: { stockQuantity: item.quantity } }, { new: true }).lean();
    if (product) await InventoryMovement.create({ productId: product._id, type: 'sale_reversal', quantity: item.quantity, stockAfter: product.stockQuantity, billId, reason });
  }
};

const adjustStockForCorrection = async (oldItems, newItems, billId) => {
  const quantities = new Map();
  for (const item of oldItems ?? []) if (item.productId) quantities.set(String(item.productId), (quantities.get(String(item.productId)) ?? 0) - item.quantity);
  for (const item of newItems ?? []) if (item.productId) quantities.set(String(item.productId), (quantities.get(String(item.productId)) ?? 0) + item.quantity);
  const applied = [];
  try {
    for (const [productId, delta] of quantities) {
      if (!delta) continue;
      const product = delta > 0
        ? await Product.findOneAndUpdate({ _id: productId, stockQuantity: { $gte: delta } }, { $inc: { stockQuantity: -delta } }, { new: true }).lean()
        : await Product.findByIdAndUpdate(productId, { $inc: { stockQuantity: -delta } }, { new: true }).lean();
      if (!product) throw new AppError(409, `Insufficient stock for ${newItems.find((item) => String(item.productId) === productId)?.name ?? 'product'}`, 'INSUFFICIENT_STOCK');
      applied.push({ productId, delta });
      await InventoryMovement.create({ productId, type: delta > 0 ? 'sale' : 'sale_reversal', quantity: -delta, stockAfter: product.stockQuantity, billId, reason: 'Bill correction' });
    }
  } catch (error) {
    for (const { productId, delta } of applied) await Product.findByIdAndUpdate(productId, { $inc: { stockQuantity: delta } });
    throw error;
  }
};

const eligibilityFor = async (customerId, date, timeZone, excludeBillId) => {
  const previousMonth = previousMonthKey(date, timeZone);
  const match = { customerId, status: 'valid', reportingMonth: previousMonth };
  if (excludeBillId) match._id = { $ne: excludeBillId };
  const [result] = await Bill.aggregate([{ $match: match }, { $group: { _id: null, eligibleProductAmount: { $sum: '$eligibleProductAmount' } } }]);
  return { previousMonth, eligibleProductAmount: result?.eligibleProductAmount ?? 0, discountPercentage: discountPercentageForEligiblePaise(result?.eligibleProductAmount ?? 0) };
};

const nextBillNumber = async () => {
  const counter = await Counter.findOneAndUpdate({ _id: 'bill' }, { $inc: { sequence: 1 } }, { new: true, upsert: true, setDefaultsOnInsert: true });
  return `BILL-${String(counter.sequence).padStart(8, '0')}`;
};

const getCustomerOrFail = async (id) => {
  const customer = await Customer.findById(id);
  if (!customer) throw new AppError(404, 'Customer not found', 'CUSTOMER_NOT_FOUND');
  return customer;
};

export const createBill = async ({ customerId, billDate: rawDate, eligibleProductAmount: rawEligible, excludedProductAmount: rawExcluded, lineItems: rawLineItems, manualItems: rawManualItems, discountMode: rawDiscountMode, customDiscountPercentage: rawCustomPercentage, customDiscountType: rawCustomType, customDiscountValue: rawCustomValue, idempotencyKey }, timeZone) => {
  const customerObjectId = objectId(customerId, 'customer');
  const key = validateIdempotencyKey(idempotencyKey);
  const date = billDate(rawDate);
  const productItems = rawLineItems === undefined ? [] : (rawLineItems.length ? await resolveLineItems(rawLineItems) : []);
  const manualItems = resolveManualItems(rawManualItems);
  if (!productItems.length && !manualItems.length && rawLineItems) throw new AppError(400, 'At least one product or manual line is required', 'INVALID_LINE_ITEMS');
  const lineItems = productItems.length || manualItems.length ? [...productItems, ...manualItems] : null;
  const eligibleProductAmount = lineItems ? lineItems.filter((item) => item.category === 'eligible').reduce((sum, item) => sum + item.lineTotal, 0) : amount(rawEligible, 'eligibleProductAmount');
  const excludedProductAmount = lineItems ? lineItems.filter((item) => item.category === 'excluded').reduce((sum, item) => sum + item.lineTotal, 0) : amount(rawExcluded, 'excludedProductAmount');
  const manualAmount = lineItems ? manualItems.reduce((sum, item) => sum + item.lineTotal, 0) : 0;
  const mode = discountMode(rawDiscountMode, !lineItems);
  const type = customDiscountType(rawCustomType);
  const value = rawCustomValue === undefined && rawCustomType === undefined ? customDiscount(rawCustomPercentage) : customDiscountValue(rawCustomValue, type);
  const hash = requestHash({ customerId: customerObjectId, billDate: rawDate === undefined ? null : date, eligibleProductAmount, excludedProductAmount, manualAmount, lineItems: productItems, manualItems, discountMode: mode, customDiscountType: type, customDiscountValue: value });
  const existing = await Bill.findOne({ idempotencyKey: key });
  if (existing) {
    if (existing.requestHash !== hash) throw new AppError(409, 'Idempotency-Key was already used for a different bill', 'IDEMPOTENCY_KEY_REUSED');
    return { bill: existing, idempotent: true };
  }
  await getCustomerOrFail(customerObjectId);
  const eligibility = await eligibilityFor(customerObjectId, date, timeZone);
  const discount = discountFor(mode, type, value, eligibility, eligibleProductAmount);
  const calculated = calculateBillAmounts({ eligibleProductAmount, excludedProductAmount, manualAmount, discountPercentage: discount.percentage, fixedDiscountAmount: discount.fixedAmount });
  const reserved = productItems.length ? await reserveStock(productItems) : null;
  const document = {
    billNumber: await nextBillNumber(), customerId: customerObjectId, billDate: date, reportingMonth: monthKey(date, timeZone),
    eligibleProductAmount, excludedProductAmount, manualAmount, lineItems: reserved ? [...reserved, ...manualItems] : manualItems, ...calculated, discountMode: mode, customDiscountType: type, customDiscountValue: value, discountPercentage: discount.percentage, status: 'valid', idempotencyKey: key, requestHash: hash
  };
  try {
    const bill = await Bill.create(document);
    return { bill, idempotent: false, eligibility };
  } catch (error) {
    if (error?.code === 11000) {
      const concurrent = await Bill.findOne({ idempotencyKey: key });
      if (concurrent?.requestHash === hash) { if (reserved) await restoreStock(reserved, concurrent._id, 'Duplicate sale reservation rollback'); return { bill: concurrent, idempotent: true }; }
    }
    if (reserved) await restoreStock(reserved, null, 'Sale creation rollback');
    throw error;
  }
};

const dateFilter = (query, timeZone) => {
  const filter = {};
  if (query.month !== undefined || query.year !== undefined) {
    const month = Number(query.month); const year = Number(query.year);
    if (!Number.isInteger(month) || month < 1 || month > 12 || !Number.isInteger(year) || year < 1970 || year > 9999) throw new AppError(400, 'month and year must be valid', 'INVALID_DATE_FILTER');
    filter.reportingMonth = `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}`;
  }
  if (query.from || query.to) {
    filter.billDate = {};
    if (query.from) { const from = billDate(query.from); filter.billDate.$gte = from; }
    if (query.to) { const to = billDate(query.to); filter.billDate.$lte = to; }
  }
  return filter;
};

export const listBills = async (query, timeZone) => {
  const filter = dateFilter(query, timeZone);
  if (query.status) {
    if (!['valid', 'cancelled'].includes(query.status)) throw new AppError(400, 'Invalid bill status', 'INVALID_STATUS');
    filter.status = query.status;
  }
  if (query.billNumber) filter.billNumber = { $regex: `^${String(query.billNumber).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`, $options: 'i' };
  if (query.customer) {
    const escaped = String(query.customer).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const customers = await Customer.find({ $or: [{ name: { $regex: escaped, $options: 'i' } }, { normalizedMobileNumber: { $regex: escaped.replace(/\D/g, ''), $options: 'i' } }] }).select('_id');
    filter.customerId = { $in: customers.map(({ _id }) => _id) };
  }
  const limit = pageSize(query.limit); const page = Math.max(Number.parseInt(query.page ?? '1', 10) || 1, 1);
  const [items, total] = await Promise.all([Bill.find(filter).populate('customerId', 'customerId name mobileNumber').sort({ billDate: -1, _id: -1 }).skip((page - 1) * limit).limit(limit).lean(), Bill.countDocuments(filter)]);
  return { items, page, limit, total };
};

export const getBill = async (id) => {
  const bill = await Bill.findById(objectId(id, 'bill')).populate('customerId', 'customerId name mobileNumber').lean();
  if (!bill) throw new AppError(404, 'Bill not found', 'BILL_NOT_FOUND');
  const audits = await AuditRecord.find({ billId: bill._id }).sort({ timestamp: -1 }).lean();
  return { ...bill, audits };
};

export const correctBill = async (id, changes, timeZone) => {
  const billId = objectId(id, 'bill');
  const current = await Bill.findById(billId);
  if (!current) throw new AppError(404, 'Bill not found', 'BILL_NOT_FOUND');
  if (current.status !== 'valid') throw new AppError(409, 'Cancelled bills cannot be corrected', 'BILL_NOT_ACTIVE');
  if (current.lineItems?.length && !Array.isArray(changes?.lineItems) && !Array.isArray(changes?.manualItems)) throw new AppError(400, 'Product bills must be edited with line items', 'LINE_ITEM_CORRECTION_REQUIRED');
  if (typeof changes?.reason !== 'string' || changes.reason.trim().length < 3) throw new AppError(400, 'A correction reason is required', 'REASON_REQUIRED');
  const date = billDate(changes.billDate ?? current.billDate);
  const productBill = current.lineItems?.length || Array.isArray(changes?.lineItems) || Array.isArray(changes?.manualItems);
  const requestedProducts = changes.lineItems ?? (current.lineItems ?? []).filter((item) => item.productId).map((item) => ({ productId: item.productId, quantity: item.quantity, unitPrice: item.unitPrice }));
  const productItems = productBill
    ? (requestedProducts.length ? await resolveLineItems(requestedProducts) : [])
    : [];
  const manualItems = productBill
    ? (changes.manualItems === undefined ? (current.lineItems ?? []).filter((item) => !item.productId).map((item) => ({ ...item, type: 'manual', category: item.category === 'eligible' ? 'eligible' : 'excluded' })) : resolveManualItems(changes.manualItems))
    : [];
  const lineItems = productBill ? [...productItems, ...manualItems] : null;
  const manualAmount = productBill ? manualItems.reduce((sum, item) => sum + item.lineTotal, 0) : 0;
  const eligibleProductAmount = lineItems ? lineItems.filter((item) => item.category === 'eligible').reduce((sum, item) => sum + item.lineTotal, 0) : amount(changes.eligibleProductAmount ?? current.eligibleProductAmount, 'eligibleProductAmount');
  const excludedProductAmount = lineItems ? lineItems.filter((item) => item.category === 'excluded').reduce((sum, item) => sum + item.lineTotal, 0) : amount(changes.excludedProductAmount ?? current.excludedProductAmount, 'excludedProductAmount');
  const eligibility = await eligibilityFor(current.customerId, date, timeZone, current._id);
  const mode = discountMode(changes.discountMode ?? current.discountMode, false);
  const type = customDiscountType(changes.customDiscountType ?? current.customDiscountType);
  const inheritedValue = mode === 'custom' && current.customDiscountType === 'fixed' ? current.customDiscountValue : current.discountPercentage;
  const value = changes.customDiscountValue === undefined && changes.customDiscountType === undefined ? (mode === 'custom' && type === 'fixed' ? customDiscountValue(inheritedValue, type) : customDiscount(changes.customDiscountPercentage ?? (mode === 'custom' ? inheritedValue : 0))) : customDiscountValue(changes.customDiscountValue, type);
  const discount = discountFor(mode, type, value, eligibility, eligibleProductAmount);
  const calculated = calculateBillAmounts({ eligibleProductAmount, excludedProductAmount, manualAmount, discountPercentage: discount.percentage, fixedDiscountAmount: discount.fixedAmount });
  const updatedValues = { billDate: date, reportingMonth: monthKey(date, timeZone), eligibleProductAmount, excludedProductAmount, manualAmount, ...(lineItems ? { lineItems } : {}), ...calculated, discountMode: mode, customDiscountType: type, customDiscountValue: value, discountPercentage: discount.percentage };
  const previousValues = { billDate: current.billDate, reportingMonth: current.reportingMonth, eligibleProductAmount: current.eligibleProductAmount, excludedProductAmount: current.excludedProductAmount, lineItems: current.lineItems, grossTotal: current.grossTotal, discountPercentage: current.discountPercentage, discountAmount: current.discountAmount, finalPayableAmount: current.finalPayableAmount };
  if (lineItems) await adjustStockForCorrection(current.lineItems, lineItems, billId);
  const updated = await Bill.findOneAndUpdate({ _id: billId, status: 'valid', updatedAt: current.updatedAt }, { $set: { ...updatedValues, updatedAt: new Date() } }, { new: true, runValidators: true });
  if (!updated) {
    if (lineItems) await adjustStockForCorrection(lineItems, current.lineItems, billId);
    throw new AppError(409, 'Bill changed concurrently; reload and try again', 'CONCURRENT_BILL_UPDATE');
  }
  await AuditRecord.create({ billId, actionType: 'correction', previousValues, updatedValues, reason: changes.reason.trim() });
  return getBill(id);
};

export const cancelBill = async (id, reason) => {
  const billId = objectId(id, 'bill');
  if (typeof reason !== 'string' || reason.trim().length < 3) throw new AppError(400, 'A cancellation reason is required', 'REASON_REQUIRED');
  const current = await Bill.findById(billId);
  if (!current) throw new AppError(404, 'Bill not found', 'BILL_NOT_FOUND');
  if (current.status === 'cancelled') throw new AppError(409, 'Bill is already cancelled', 'BILL_ALREADY_CANCELLED');
  const updated = await Bill.findOneAndUpdate({ _id: billId, status: 'valid', updatedAt: current.updatedAt }, { $set: { status: 'cancelled', updatedAt: new Date() } }, { new: true });
  if (!updated) throw new AppError(409, 'Bill changed concurrently; reload and try again', 'CONCURRENT_BILL_UPDATE');
  await restoreStock(current.lineItems, billId);
  await AuditRecord.create({ billId, actionType: 'cancellation', previousValues: { status: 'valid' }, updatedValues: { status: 'cancelled' }, reason: reason.trim() });
  return getBill(id);
};

export const customerTotals = async (customerId, timeZone, now = new Date()) => {
  const currentMonth = monthKey(now, timeZone); const previousMonth = previousMonthKey(now, timeZone);
  const [result] = await Bill.aggregate([{ $match: { customerId, status: 'valid' } }, { $group: { _id: null, lifetimePurchases: { $sum: '$grossTotal' }, lifetimeDiscounts: { $sum: '$discountAmount' }, validBills: { $sum: 1 }, currentEligible: { $sum: { $cond: [{ $eq: ['$reportingMonth', currentMonth] }, '$eligibleProductAmount', 0] } }, previousEligible: { $sum: { $cond: [{ $eq: ['$reportingMonth', previousMonth] }, '$eligibleProductAmount', 0] } }, currentGross: { $sum: { $cond: [{ $eq: ['$reportingMonth', currentMonth] }, '$grossTotal', 0] } } } }]);
  return { currentMonth, previousMonth, previousMonthEligiblePurchases: result?.previousEligible ?? 0, currentMonthEligiblePurchases: result?.currentEligible ?? 0, currentMonthGrossPurchases: result?.currentGross ?? 0, lifetimePurchases: result?.lifetimePurchases ?? 0, lifetimeDiscounts: result?.lifetimeDiscounts ?? 0, validBills: result?.validBills ?? 0 };
};
