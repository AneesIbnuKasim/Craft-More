import mongoose from 'mongoose';

const productSchema = new mongoose.Schema({
  name: { type: String, required: true, trim: true, minlength: 2, maxlength: 160 },
  sku: { type: String, required: true, trim: true, uppercase: true, unique: true, index: true },
  barcode: { type: String, required: true, trim: true, unique: true, index: true },
  category: { type: String, enum: ['eligible', 'excluded'], required: true, index: true },
  price: { type: Number, required: true, min: 0 },
  specialPrice: { type: Number, required: true, min: 0 },
  purchaseCost: { type: Number, required: true, min: 0, default: 0 },
  stockQuantity: { type: Number, required: true, min: 0, default: 0 },
  lowStockThreshold: { type: Number, required: true, min: 0, default: 5 },
  active: { type: Boolean, default: true, index: true }
}, { timestamps: true, versionKey: false });

export const Product = mongoose.model('Product', productSchema);
