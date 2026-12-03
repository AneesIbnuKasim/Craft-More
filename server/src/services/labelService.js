import crypto from 'node:crypto';
import mongoose from 'mongoose';
import { Product } from '../models/Product.js';
import { LabelBatch } from '../models/LabelBatch.js';
import { Owner } from '../models/Owner.js';
import { AppError } from '../utils/http.js';

const MAX_PRODUCTS = 200;
const MAX_LABELS = 1000;
const MAX_QUANTITY = 100;
const TEMPLATE_VERSION = '50x25-v1';
export const defaultLabelTemplate = { shopName: 'CRAFT & MORE', showSku: true, showRegularPrice: true, showSellingPrice: true, nameFontSize: 9, priceFontSize: 11, barcodeHeight: 8, barcodeWidth: 44, alignment: 'center', margin: 2 };

const template = (input = {}) => {
  const value = { ...defaultLabelTemplate, ...input };
  if (typeof value.shopName !== 'string' || value.shopName.trim().length < 1 || value.shopName.trim().length > 80) throw new AppError(400, 'Shop name must be between 1 and 80 characters', 'INVALID_LABEL_TEMPLATE');
  for (const field of ['nameFontSize', 'priceFontSize', 'barcodeHeight', 'barcodeWidth', 'margin']) if (!Number.isFinite(value[field])) throw new AppError(400, 'Label template dimensions are invalid', 'INVALID_LABEL_TEMPLATE');
  if (value.nameFontSize < 6 || value.nameFontSize > 18 || value.priceFontSize < 8 || value.priceFontSize > 20 || value.barcodeHeight < 5 || value.barcodeHeight > 14 || value.barcodeWidth < 30 || value.barcodeWidth > 48 || value.margin < 0 || value.margin > 5) throw new AppError(400, 'Label template dimensions are outside the supported range', 'INVALID_LABEL_TEMPLATE');
  if (!['left', 'center', 'right'].includes(value.alignment)) throw new AppError(400, 'Label alignment is invalid', 'INVALID_LABEL_TEMPLATE');
  return { ...value, shopName: value.shopName.trim(), nameFontSize: Number(value.nameFontSize), priceFontSize: Number(value.priceFontSize), barcodeHeight: Number(value.barcodeHeight), barcodeWidth: Number(value.barcodeWidth), margin: Number(value.margin), showSku: Boolean(value.showSku), showRegularPrice: Boolean(value.showRegularPrice), showSellingPrice: Boolean(value.showSellingPrice) };
};

const productId = (value) => {
  if (!mongoose.isValidObjectId(value)) throw new AppError(400, 'Invalid product ID', 'INVALID_PRODUCT_ID');
  return new mongoose.Types.ObjectId(value);
};

const requestedItems = (input) => {
  if (!Array.isArray(input) || input.length === 0) throw new AppError(400, 'Select at least one product', 'EMPTY_LABEL_SELECTION');
  if (input.length > MAX_PRODUCTS) throw new AppError(400, `A batch cannot contain more than ${MAX_PRODUCTS} products`, 'LABEL_BATCH_TOO_LARGE');
  const seen = new Set();
  return input.map((item) => {
    const id = productId(item?.productId);
    const key = String(id);
    if (seen.has(key)) throw new AppError(400, 'A product may appear only once in a label batch', 'DUPLICATE_LABEL_PRODUCT');
    seen.add(key);
    const quantity = Number(item?.quantity);
    if (!Number.isInteger(quantity) || quantity < 1 || quantity > MAX_QUANTITY) throw new AppError(400, `Label quantity must be between 1 and ${MAX_QUANTITY}`, 'INVALID_LABEL_QUANTITY');
    return { id, quantity, regularPrice: item?.regularPrice, sellingPrice: item?.sellingPrice };
  });
};

const authoritativeItems = async (input) => {
  const requested = requestedItems(input);
  const products = await Product.find({ _id: { $in: requested.map(({ id }) => id) }, active: true }).lean();
  const byId = new Map(products.map((product) => [String(product._id), product]));
  const missing = requested.find(({ id }) => !byId.has(String(id)));
  if (missing) throw new AppError(404, 'One or more selected products are unavailable', 'PRODUCT_NOT_FOUND');
  const items = requested.map(({ id, quantity, regularPrice: requestedRegularPrice, sellingPrice: requestedSellingPrice }) => {
    const product = byId.get(String(id));
    if (typeof product.barcode !== 'string' || product.barcode.trim().length < 3) throw new AppError(400, `${product.name} does not have a valid barcode`, 'INVALID_PRODUCT_BARCODE');
    const regularPrice = requestedRegularPrice === undefined ? product.price : Number(requestedRegularPrice);
    const sellingPrice = requestedSellingPrice === undefined ? product.specialPrice : Number(requestedSellingPrice);
    if (!Number.isInteger(regularPrice) || regularPrice < 0 || !Number.isInteger(sellingPrice) || sellingPrice < 0) throw new AppError(400, 'Label prices must be non-negative whole paise amounts', 'INVALID_LABEL_PRICE');
    return { productId: product._id, name: product.name, sku: product.sku, barcode: product.barcode, regularPrice, sellingPrice, quantity, sourceUpdatedAt: product.updatedAt, stockQuantity: product.stockQuantity, lowStockThreshold: product.lowStockThreshold, category: product.category };
  });
  const totalLabels = items.reduce((sum, item) => sum + item.quantity, 0);
  if (totalLabels > MAX_LABELS) throw new AppError(400, `A batch cannot contain more than ${MAX_LABELS} labels`, 'LABEL_BATCH_TOO_LARGE');
  return { items, totalLabels };
};

const expandLabels = (items) => items.flatMap((item) => Array.from({ length: item.quantity }, (_, index) => ({ ...item, copyNumber: index + 1 })));

export const getProductLabel = async (id) => {
  const [item] = (await authoritativeItems([{ productId: id, quantity: 1 }])).items;
  return { templateVersion: TEMPLATE_VERSION, item };
};

export const getLabelTemplate = async (ownerId) => {
  const owner = await Owner.findById(ownerId).select('labelTemplate').lean();
  return template(owner?.labelTemplate);
};

export const updateLabelTemplate = async (ownerId, input) => {
  const value = template(input);
  await Owner.findByIdAndUpdate(ownerId, { $set: { labelTemplate: value } }, { runValidators: true });
  return value;
};

export const previewLabels = async (input, templateInput) => {
  const result = await authoritativeItems(input);
  return { templateVersion: TEMPLATE_VERSION, template: template(templateInput), ...result, labels: expandLabels(result.items) };
};

export const createLabelBatch = async (input, ownerId, templateInput) => {
  const result = await previewLabels(input, templateInput ?? await getLabelTemplate(ownerId));
  const batch = await LabelBatch.create({ batchId: `LBL-${crypto.randomBytes(5).toString('hex').toUpperCase()}`, ownerId, templateVersion: result.templateVersion, template: result.template, totalLabels: result.totalLabels, items: result.items, status: 'generated' });
  return { batch: batch.toObject(), labels: result.labels };
};

export const listLabelBatches = async (ownerId, query = {}) => {
  const limit = Math.min(Math.max(Number.parseInt(query.limit, 10) || 20, 1), 100);
  const page = Math.max(Number.parseInt(query.page, 10) || 1, 1);
  const [items, total] = await Promise.all([
    LabelBatch.find({ ownerId }).sort({ createdAt: -1 }).skip((page - 1) * limit).limit(limit).lean(),
    LabelBatch.countDocuments({ ownerId })
  ]);
  return { items, page, limit, total };
};

export const getLabelBatch = async (id, ownerId) => {
  const batch = await LabelBatch.findOne({ _id: id, ownerId }).lean();
  if (!batch) throw new AppError(404, 'Label batch not found', 'LABEL_BATCH_NOT_FOUND');
  return { batch, labels: expandLabels(batch.items) };
};

export const markLabelBatchSubmitted = async (id, ownerId) => {
  const batch = await LabelBatch.findOneAndUpdate(
    { _id: id, ownerId, status: { $in: ['generated', 'submitted'] } },
    { $set: { status: 'submitted' } },
    { new: true }
  ).lean();
  if (!batch) throw new AppError(404, 'Label batch not found', 'LABEL_BATCH_NOT_FOUND');
  return { batch };
};
