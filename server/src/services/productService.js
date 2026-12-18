import mongoose from 'mongoose';
import { Product } from '../models/Product.js';
import { Counter } from '../models/Counter.js';
import { InventoryMovement } from '../models/InventoryMovement.js';
import { AppError } from '../utils/http.js';

const objectId = (value) => {
  if (!mongoose.isValidObjectId(value)) throw new AppError(400, 'Invalid product ID', 'INVALID_PRODUCT_ID');
  return new mongoose.Types.ObjectId(value);
};

const positiveInteger = (value, field) => {
  if (!Number.isInteger(value) || value < 0) throw new AppError(400, `${field} must be a non-negative integer`, 'INVALID_PRODUCT');
  return value;
};

const validateInput = ({ name, sku, barcode, category, price, specialPrice, purchaseCost = 0, stockQuantity = 0, lowStockThreshold = 5 }) => {
  if (typeof name !== 'string' || name.trim().length < 2) throw new AppError(400, 'Product name must be at least 2 characters', 'INVALID_PRODUCT');
  if (typeof sku !== 'string' || !sku.trim()) throw new AppError(400, 'SKU is required', 'INVALID_PRODUCT');
  if (typeof barcode !== 'string' || !barcode.trim()) throw new AppError(400, 'Barcode is required', 'INVALID_PRODUCT');
  if (!['eligible', 'excluded'].includes(category)) throw new AppError(400, 'Category must be eligible or excluded', 'INVALID_PRODUCT');
  for (const [value, field] of [[price, 'price'], [specialPrice, 'specialPrice'], [purchaseCost, 'purchaseCost'], [stockQuantity, 'stockQuantity'], [lowStockThreshold, 'lowStockThreshold']]) positiveInteger(value, field);
  if (specialPrice > price) throw new AppError(400, 'Special price cannot exceed regular price', 'INVALID_PRODUCT');
};

const nextProductIdentifiers = async () => {
  const counter = await Counter.findOneAndUpdate(
    { _id: 'product-identifiers' },
    { $inc: { sequence: 1 } },
    { new: true, upsert: true, setDefaultsOnInsert: true }
  ).lean();
  const sequence = String(counter.sequence).padStart(6, '0');
  return { sku: `CM-${sequence}`, barcode: `CM${sequence}` };
};

const duplicateProductError = (error) => {
  const field = Object.keys(error.keyPattern ?? {})[0];
  if (field === 'sku') return new AppError(409, 'SKU already exists', 'DUPLICATE_SKU');
  if (field === 'barcode') return new AppError(409, 'Barcode already exists', 'DUPLICATE_BARCODE');
  return error;
};

export const listProducts = async ({ q, active, page: rawPage, limit: rawLimit } = {}) => {
  const filter = {};
  if (active !== undefined) filter.active = active !== 'false';
  if (q?.trim()) {
    const escaped = q.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    filter.$or = [{ name: { $regex: escaped, $options: 'i' } }, { sku: { $regex: escaped, $options: 'i' } }, { barcode: { $regex: escaped } }];
  }
  if (rawPage === undefined && rawLimit === undefined) {
    const items = await Product.find(filter).sort({ name: 1 }).lean();
    return { items, page: 1, limit: items.length, total: items.length, pages: items.length ? 1 : 0 };
  }
  const limit = Math.min(Math.max(Number.parseInt(rawLimit, 10) || 20, 1), 100);
  const page = Math.max(Number.parseInt(rawPage, 10) || 1, 1);
  const [items, total] = await Promise.all([
    Product.find(filter).sort({ name: 1 }).skip((page - 1) * limit).limit(limit).lean(),
    Product.countDocuments(filter)
  ]);
  return { items, page, limit, total, pages: Math.ceil(total / limit) };
};

export const getProductByBarcode = async (barcode) => {
  const product = await Product.findOne({ barcode: String(barcode).trim(), active: true }).lean();
  if (!product) throw new AppError(404, 'Product not found for this barcode', 'PRODUCT_NOT_FOUND');
  return product;
};

export const createProduct = async (input) => {
  const suppliedSku = typeof input.sku === 'string' && input.sku.trim() ? input.sku.trim().toUpperCase() : null;
  const suppliedBarcode = typeof input.barcode === 'string' && input.barcode.trim() ? input.barcode.trim() : null;

  for (let attempt = 0; attempt < 10; attempt += 1) {
    const generated = suppliedSku && suppliedBarcode ? {} : await nextProductIdentifiers();
    const values = {
      ...input,
      name: input.name?.trim(),
      sku: suppliedSku ?? generated.sku,
      barcode: suppliedBarcode ?? generated.barcode
    };
    validateInput(values);

    let product;
    try {
      product = await Product.create(values);
    } catch (error) {
      if (error?.code !== 11000) throw error;
      const duplicateField = Object.keys(error.keyPattern ?? {})[0];
      const generatedCollision = (duplicateField === 'sku' && !suppliedSku) || (duplicateField === 'barcode' && !suppliedBarcode);
      if (generatedCollision) continue;
      throw duplicateProductError(error);
    }

    try {
      await InventoryMovement.create({ productId: product._id, type: 'opening', quantity: product.stockQuantity, stockAfter: product.stockQuantity, reason: 'Opening stock' });
    } catch (error) {
      await Product.deleteOne({ _id: product._id });
      throw error;
    }
    return product.toObject();
  }

  throw new AppError(409, 'Unable to generate unique product identifiers', 'PRODUCT_IDENTIFIER_CONFLICT');
};

export const updateProduct = async (id, input) => {
  const productId = objectId(id);
  validateInput(input);
  const current = await Product.findById(productId);
  if (!current) throw new AppError(404, 'Product not found', 'PRODUCT_NOT_FOUND');
  const stockChanged = input.stockQuantity !== current.stockQuantity;
  let updated;
  try {
    updated = await Product.findOneAndUpdate({ _id: productId }, { $set: { ...input, name: input.name.trim(), sku: input.sku.trim().toUpperCase(), barcode: input.barcode.trim() } }, { new: true, runValidators: true }).lean();
  } catch (error) {
    if (error?.code === 11000) throw duplicateProductError(error);
    throw error;
  }
  if (stockChanged) await InventoryMovement.create({ productId, type: 'adjustment', quantity: input.stockQuantity - current.stockQuantity, stockAfter: input.stockQuantity, reason: 'Product stock edited' });
  return updated;
};

export const adjustStock = async (id, quantity, reason) => {
  const productId = objectId(id);
  positiveInteger(quantity, 'quantity');
  const product = await Product.findOneAndUpdate({ _id: productId }, { $inc: { stockQuantity: quantity } }, { new: true }).lean();
  if (!product) throw new AppError(404, 'Product not found', 'PRODUCT_NOT_FOUND');
  await InventoryMovement.create({ productId, type: 'adjustment', quantity, stockAfter: product.stockQuantity, reason: reason?.trim() || 'Stock adjustment' });
  return product;
};
